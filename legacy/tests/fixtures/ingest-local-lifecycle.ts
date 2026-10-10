import { createHash, randomUUID, X509Certificate } from "node:crypto";
import { makeTempDir } from "../../../tests/support/tmp.js";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { get as httpsGet } from "node:https";
import { execFileSync } from "node:child_process";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import {
  IngestResource,
  ingestResourceKey,
} from "@telephone/contracts/control";
import {
  type IngestLifecycleOperation,
  type IngestReplacementCandidate,
} from "@telephone/contracts/ingest-lifecycle";
import {
  deriveIngestWorkerCredential,
  ingestWorkerCredentialDigest,
} from "../../packages/control/src/ingest-worker-credentials.js";
import type { IngestWorkerLifecycle } from "../../packages/control/src/recycle.js";

const workerScript = fileURLToPath(
  new URL("./ingest-local-worker.ts", import.meta.url),
);

export interface LocalWorkerConfig {
  controlOrigin: string;
  credentialSecret: string;
  authorityId: string;
  rootDirectory?: string;
  oldWorkerOrigin?: string;
  wssPath?: string;
  tlsCertPath?: string;
  tlsKeyPath?: string;
  controlCa?: string;
  controlTlsLeafDerSha256?: string;
  modelCallsPath?: string;
  realWorker?: {
    entrypointPath: string;
    openAIKey: string;
    providerJournalPath: string;
    providerModePath: string;
  };
}

interface OwnedWorker {
  resource: IngestResource;
  directory: string;
  scratchDirectory: string;
  child: ReturnType<typeof Bun.spawn>;
  ready: Promise<void>;
  candidate: IngestReplacementCandidate;
  ca: string;
  workerCertificate: string;
  destroyed: boolean;
  destroyReceipt: string | null;
  destruction: Promise<boolean> | null;
  plannedCandidate: PlannedLocalWorkerCreatedCandidate | null;
}

export interface PlannedLocalWorkerCreatedCandidate {
  resource: IngestResource;
  resourcePayload: string;
  workerOrigin: string;
  wssPath: string;
  controlOrigin: string;
  tlsCaDerSha256: string;
  controlTlsLeafDerSha256: string;
  workerTlsLeafDerSha256: string;
  credentialDigest: string;
  lifecycleAuthorityId: string;
  creationReceiptId: string;
}

export interface PlannedLocalWorkerVerifiedCandidate extends PlannedLocalWorkerCreatedCandidate {
  cleanReceiptId: string;
  verificationDigest: string;
  verifiedAt: string;
}

function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function certificateDerSha256(pem: r<string>): string {
  return createHash("sha256")
    .update(new X509Certificate(pem).raw)
    .digest("hex");
}

function requireDigest(value: r<string>, label: string): void {
  if (!/^[a-f0-9]{64}$/u.test(value))
    throw new Error(`${label} must be a SHA-256 digest`);
}

function exactOperation(
  operation: r<IngestLifecycleOperation>,
  authorityId: string,
): void {
  if (operation.lifecycleAuthorityId !== authorityId)
    throw new Error("Lifecycle authority mismatch");
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>(
    (resolveListen: r<() => void>, reject: r<(reason?: unknown) => void>) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolveListen());
    },
  );
  const address = server.address();
  if (address === null || typeof address === "string")
    throw new Error("No local port");
  const port = address.port;
  await new Promise<void>(
    (resolveClose: r<() => void>, reject: r<(reason?: unknown) => void>) =>
      server.close((error: re<Error | undefined> = undefined) =>
        error ? reject(error) : resolveClose(),
      ),
  );
  return port;
}

function statusCode(origin: string, ca: string): Promise<number> {
  return new Promise(
    (
      resolveStatus: r<(status: number) => void>,
      reject: r<(reason?: unknown) => void>,
    ) => {
      const request = httpsGet(
        origin,
        { ca },
        (response: r<import("node:http").IncomingMessage>) => {
          response.resume();
          response.once("end", () => resolveStatus(response.statusCode ?? 0));
        },
      );
      request.setTimeout(1500, () =>
        request.destroy(new Error("Local worker probe timeout")),
      );
      request.once("error", reject);
    },
  );
}

async function launch(
  config: r<LocalWorkerConfig>,
  priorResource: r<IngestResource> | null,
  slotId: string,
  resourceGeneration: number,
  registerDirectory: r<(path: string) => void>,
  journalIdentity: r<{ device: number; inode: number }> | null,
): Promise<OwnedWorker> {
  let directory: string;
  if (config.rootDirectory === undefined) {
    directory = await makeTempDir("tc-ingest-local-");
  } else {
    mkdirSync(config.rootDirectory, { recursive: true, mode: 0o700 });
    directory = realpathSync(
      mkdtempSync(join(config.rootDirectory, "worker-")),
    );
  }
  registerDirectory(directory);
  const scratchDirectory = join(directory, "scratch");
  mkdirSync(scratchDirectory, { mode: 0o700 });
  const cert = join(directory, "worker-cert.pem");
  const key = join(directory, "worker-key.pem");
  if (config.tlsCertPath === undefined || config.tlsKeyPath === undefined) {
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "1",
        "-subj",
        "/CN=127.0.0.1",
        "-addext",
        "subjectAltName=IP:127.0.0.1",
        "-keyout",
        key,
        "-out",
        cert,
      ],
      { stdio: "ignore" },
    );
  }
  const configuredOrigin =
    priorResource === null ? undefined : config.oldWorkerOrigin;
  const port =
    configuredOrigin === undefined
      ? await freePort()
      : Number(new URL(configuredOrigin).port);
  const resource = IngestResource.assert(
    priorResource ?? {
      slotId,
      workerId: `local-worker-${randomUUID()}`,
      machineId: `local-machine-${randomUUID()}`,
      volumeId: `local-volume-${randomUUID()}`,
      resourceGeneration,
    },
  );
  const workerOrigin = configuredOrigin ?? `https://127.0.0.1:${port}`;
  const wssPath = config.wssPath ?? "/ingest";
  const credential = deriveIngestWorkerCredential(
    config.credentialSecret,
    resource,
  );
  const workerCertificate = readFileSync(config.tlsCertPath ?? cert, "utf8");
  const ca = config.controlCa ?? workerCertificate;
  const real = config.realWorker;
  if (real !== undefined) {
    for (const path of [real.entrypointPath, real.providerJournalPath]) {
      const file = lstatSync(path);
      if (
        !file.isFile() ||
        file.isSymbolicLink() ||
        realpathSync(path) !== path
      )
        throw new Error("Local real worker file identity changed");
      readFileSync(path);
    }
    const journal = lstatSync(real.providerJournalPath);
    if (
      journalIdentity === null ||
      journal.dev !== journalIdentity.device ||
      journal.ino !== journalIdentity.inode
    )
      throw new Error("Local provider journal was replaced");
    if (existsSync(real.providerModePath)) {
      const marker = lstatSync(real.providerModePath);
      if (!marker.isFile() || marker.isSymbolicLink())
        throw new Error("Local provider mode file changed");
      readFileSync(real.providerModePath);
    }
  }
  const child = Bun.spawn(
    [process.execPath, "--no-env-file", real?.entrypointPath ?? workerScript],
    {
      cwd: resolve("."),
      env: {
        PATH: process.env.PATH ?? "/usr/bin:/bin",
        INGEST_SLOT_ID: resource.slotId,
        INGEST_WORKER_ID: resource.workerId,
        FLY_MACHINE_ID: resource.machineId,
        INGEST_VOLUME_ID: resource.volumeId,
        INGEST_RESOURCE_GENERATION: String(resource.resourceGeneration),
        INGEST_WORKER_CREDENTIAL: credential,
        INGEST_CONTROL_ORIGIN: config.controlOrigin,
        INGEST_ORIGIN: workerOrigin,
        INGEST_WSS_PATH: wssPath,
        INGEST_SCRATCH_DIRECTORY: scratchDirectory,
        INGEST_BIND_HOST: "127.0.0.1",
        INGEST_TLS_CERT_PATH: config.tlsCertPath ?? cert,
        INGEST_TLS_KEY_PATH: config.tlsKeyPath ?? key,
        ...(config.controlCa === undefined
          ? {}
          : { LOCAL_CONTROL_CA: config.controlCa }),
        ...(config.modelCallsPath === undefined
          ? {}
          : { LOCAL_MODEL_CALLS_PATH: config.modelCallsPath }),
        ...(real === undefined || journalIdentity === null
          ? {}
          : {
              LOCAL_PROVIDER_JOURNAL_PATH: real.providerJournalPath,
              LOCAL_PROVIDER_MODE_PATH: real.providerModePath,
              LOCAL_PROVIDER_JOURNAL_DEVICE: String(journalIdentity.device),
              LOCAL_PROVIDER_JOURNAL_INODE: String(journalIdentity.inode),
            }),
        OPENAI_API_KEY: real?.openAIKey ?? "synthetic-local-lifecycle-key",
        PORT: String(port),
      },
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    },
  );
  const candidate: IngestReplacementCandidate = {
    resource,
    workerOrigin,
    wssPath,
    credentialDigest: ingestWorkerCredentialDigest(credential),
    creationReceiptId: randomUUID().replaceAll("-", ""),
  };
  return {
    resource,
    directory,
    scratchDirectory,
    child,
    ca,
    workerCertificate,
    ready: (async () => {
      for (let attempt = 0; attempt < 60; attempt++) {
        if (child.exitCode !== null)
          throw new Error("Worker exited before listener ready");
        try {
          const status = await statusCode(workerOrigin, ca);
          if (status > 0) return;
        } catch {
          await Bun.sleep(100);
        }
      }
      throw new Error("Worker listener did not become ready");
    })(),
    candidate,
    destroyed: false,
    destroyReceipt: null,
    destruction: null,
    plannedCandidate: null,
  };
}

async function listenerIsLive(worker: r<OwnedWorker>): Promise<boolean> {
  if (worker.child.exitCode !== null) return false;
  try {
    const status = await statusCode(worker.candidate.workerOrigin, worker.ca);
    return worker.child.exitCode === null && status > 0;
  } catch {
    return false;
  }
}

function resultIdentity(operation: r<IngestLifecycleOperation>) {
  return {
    replacementId: operation.replacementId,
    candidateOperationId: operation.candidateOperationId,
    oldResource: operation.old.resource,
  };
}

function requireExactWorker(
  owned: wr<ReadonlyMap<string, OwnedWorker>>,
  resource: r<IngestResource>,
): OwnedWorker | undefined {
  return owned.get(ingestResourceKey(resource));
}

/**
 * Stable test owner for captured Bun child capabilities and their exact scratch
 * directories. Manager AbortSignals never own or dispose child processes.
 */
export function createLocalIngestWorkerLifecycle(
  proposed: r<LocalWorkerConfig>,
): {
  lifecycle: IngestWorkerLifecycle;
  startOldWorker(resource: r<IngestResource>): Promise<void>;
  startUnreservedSuccessor(
    resource: r<IngestResource>,
  ): Promise<PlannedLocalWorkerCreatedCandidate>;
  verifyUnreservedSuccessor(
    resource: r<IngestResource>,
    candidate: r<PlannedLocalWorkerCreatedCandidate>,
  ): Promise<PlannedLocalWorkerVerifiedCandidate>;
  close(): Promise<void>;
  ownedDirectories(): string[];
} {
  const config: LocalWorkerConfig = {
    ...proposed,
    ...(proposed.realWorker === undefined
      ? {}
      : { realWorker: { ...proposed.realWorker } }),
  };
  const real = config.realWorker;
  let journalIdentity: { device: number; inode: number } | null = null;
  let journalPrefix: Buffer | null = null;
  let journalFailed = false;
  if (real !== undefined) {
    if (
      real.openAIKey.trim() === "" ||
      real.openAIKey.trim() !== real.openAIKey ||
      /[\r\n]/u.test(real.openAIKey)
    )
      throw new Error("Local real worker key is invalid");
    for (const path of [
      real.entrypointPath,
      real.providerJournalPath,
      real.providerModePath,
    ]) {
      if (!isAbsolute(path) || resolve(path) !== path || /[\0\r\n]/u.test(path))
        throw new Error("Local real worker path is invalid");
    }
    const journal = lstatSync(real.providerJournalPath);
    if (
      !journal.isFile() ||
      journal.isSymbolicLink() ||
      realpathSync(real.providerJournalPath) !== real.providerJournalPath
    )
      throw new Error("Local provider journal is not an owned regular file");
    journalIdentity = { device: journal.dev, inode: journal.ino };
    journalPrefix = readFileSync(real.providerJournalPath);
  }
  const checkJournal = (): void => {
    if (real === undefined) return;
    if (journalFailed)
      throw new Error("Local provider journal continuity failed");
    try {
      const metadata = lstatSync(real.providerJournalPath);
      const bytes = readFileSync(real.providerJournalPath);
      if (
        journalIdentity === null ||
        journalPrefix === null ||
        !metadata.isFile() ||
        metadata.isSymbolicLink() ||
        metadata.dev !== journalIdentity.device ||
        metadata.ino !== journalIdentity.inode ||
        bytes.length < journalPrefix.length ||
        !bytes.subarray(0, journalPrefix.length).equals(journalPrefix)
      )
        throw new Error("Local provider journal continuity changed");
      journalPrefix = bytes;
    } catch {
      journalFailed = true;
      throw new Error("Local provider journal continuity failed");
    }
  };
  const authorityId = config.authorityId;
  const owned = new Map<string, OwnedWorker>();
  const correlations = new Map<
    string,
    { worker: OwnedWorker | null; promise: Promise<OwnedWorker> }
  >();
  const starts = new Set<Promise<OwnedWorker>>();
  const successorOperations = new Set<Promise<unknown>>();
  const directories = new Set<string>();
  let closed = false;
  let closing: Promise<void> | null = null;

  const start = async (resource: r<IngestResource>): Promise<OwnedWorker> => {
    if (closed) throw new Error("Local worker owner is closed");
    const key = ingestResourceKey(resource);
    const existing = owned.get(key);
    if (existing !== undefined) return existing;
    const starting = (async () => {
      checkJournal();
      const worker = await launch(
        config,
        resource,
        resource.slotId,
        resource.resourceGeneration,
        (path) => directories.add(path),
        journalIdentity,
      );
      owned.set(key, worker);
      directories.add(worker.directory);
      return worker;
    })();
    starts.add(starting);
    try {
      return await starting;
    } finally {
      starts.delete(starting);
    }
  };

  const destroy = (worker: wr<OwnedWorker>): Promise<boolean> => {
    if (worker.destroyed) return Promise.resolve(true);
    if (worker.destruction !== null) return worker.destruction;
    const destruction = (async (): Promise<boolean> => {
      worker.child.kill("SIGTERM");
      const graceful = await Promise.race([
        worker.child.exited.then(() => true),
        new Promise<boolean>((resolveGrace: r<(value: boolean) => void>) =>
          setTimeout(() => resolveGrace(false), 1500),
        ),
      ]);
      if (!graceful) worker.child.kill("SIGKILL");
      await worker.child.exited;
      try {
        checkJournal();
      } catch {
        // Unknown provider state blocks a new child, never exact old disposal.
      }
      if (
        existsSync(worker.directory) &&
        realpathSync(worker.directory) !== worker.directory
      )
        return false;
      rmSync(worker.directory, { recursive: true, force: false });
      if (existsSync(worker.directory)) return false;
      worker.destroyed = true;
      worker.destroyReceipt = randomUUID().replaceAll("-", "");
      return true;
    })();
    worker.destruction = destruction;
    return destruction;
  };

  const lifecycle: IngestWorkerLifecycle = {
    authorityId,
    async inspectOld(
      operation: r<IngestLifecycleOperation>,
      _signal: r<AbortSignal>,
    ) {
      exactOperation(operation, authorityId);
      if (closed) return { ...resultIdentity(operation), kind: "unknown" };
      const worker = requireExactWorker(owned, operation.old.resource);
      if (worker === undefined)
        return { ...resultIdentity(operation), kind: "unknown" };
      if (!worker.destroyed && existsSync(worker.directory))
        return { ...resultIdentity(operation), kind: "present" };
      if (
        !worker.destroyed ||
        worker.destroyReceipt === null ||
        existsSync(worker.directory)
      )
        return { ...resultIdentity(operation), kind: "unknown" };
      return {
        ...resultIdentity(operation),
        kind: "absent",
        destructionReceiptId: worker.destroyReceipt,
        verificationDigest: digest(
          `${worker.resource.workerId}:${worker.destroyReceipt}:absent`,
        ),
        verifiedAt: new Date().toISOString(),
      };
    },
    async destroyOld(
      operation: r<IngestLifecycleOperation>,
      _signal: r<AbortSignal>,
    ) {
      exactOperation(operation, authorityId);
      if (closed) return { ...resultIdentity(operation), kind: "unknown" };
      const worker = requireExactWorker(owned, operation.old.resource);
      if (worker === undefined)
        return { ...resultIdentity(operation), kind: "unknown" };
      try {
        return (await destroy(worker))
          ? { ...resultIdentity(operation), kind: "acknowledged" }
          : { ...resultIdentity(operation), kind: "unknown" };
      } catch {
        return { ...resultIdentity(operation), kind: "unknown" };
      }
    },
    async inspectCandidate(
      operation: r<IngestLifecycleOperation>,
      _signal: r<AbortSignal>,
    ) {
      exactOperation(operation, authorityId);
      if (closed) return { ...resultIdentity(operation), kind: "unknown" };
      const prior = correlations.get(operation.candidateOperationId);
      if (prior === undefined) {
        if (requireExactWorker(owned, operation.old.resource) === undefined)
          return { ...resultIdentity(operation), kind: "unknown" };
        return { ...resultIdentity(operation), kind: "not_dispatched" };
      }
      return prior.worker === null
        ? { ...resultIdentity(operation), kind: "in_progress" }
        : {
            ...resultIdentity(operation),
            kind: "candidate",
            candidate: prior.worker.candidate,
          };
    },
    async createCandidate(
      operation: r<IngestLifecycleOperation>,
      _signal: r<AbortSignal>,
    ) {
      exactOperation(operation, authorityId);
      if (closed) return { ...resultIdentity(operation), kind: "unknown" };
      if (requireExactWorker(owned, operation.old.resource) === undefined)
        return { ...resultIdentity(operation), kind: "unknown" };
      const existing = correlations.get(operation.candidateOperationId);
      if (existing !== undefined) {
        const worker = await existing.promise;
        return {
          ...resultIdentity(operation),
          kind: "candidate",
          candidate: worker.candidate,
        };
      }
      // Publish the correlation before the first asynchronous spawn/setup step.
      const completion = Promise.withResolvers<OwnedWorker>();
      const correlation: {
        worker: OwnedWorker | null;
        promise: Promise<OwnedWorker>;
      } = { worker: null, promise: completion.promise };
      correlations.set(operation.candidateOperationId, correlation);
      void (async () => {
        checkJournal();
        const worker = await launch(
          config,
          null,
          operation.old.resource.slotId,
          operation.nextResourceGeneration,
          (path) => directories.add(path),
          journalIdentity,
        );
        owned.set(ingestResourceKey(worker.resource), worker);
        correlation.worker = worker;
        completion.resolve(worker);
      })().catch(completion.reject);
      const worker = await completion.promise;
      await worker.ready;
      return {
        ...resultIdentity(operation),
        kind: "candidate",
        candidate: worker.candidate,
      };
    },
    async verifyCandidate(
      operation: r<IngestLifecycleOperation>,
      candidate: r<IngestReplacementCandidate>,
      _signal: r<AbortSignal>,
    ) {
      exactOperation(operation, authorityId);
      if (closed) return { ...resultIdentity(operation), kind: "unknown" };
      const worker = requireExactWorker(owned, candidate.resource);
      if (
        worker === undefined ||
        worker.destroyed ||
        !existsSync(worker.directory)
      )
        return { ...resultIdentity(operation), kind: "invalid" };
      try {
        checkJournal();
        await worker.ready;
        const root = lstatSync(worker.scratchDirectory);
        if (
          !root.isDirectory() ||
          root.isSymbolicLink() ||
          realpathSync(worker.scratchDirectory) !== worker.scratchDirectory ||
          readdirSync(worker.scratchDirectory).length !== 0 ||
          !(await listenerIsLive(worker))
        )
          return { ...resultIdentity(operation), kind: "invalid" };
        const cleanReceiptId = randomUUID().replaceAll("-", "");
        return {
          ...resultIdentity(operation),
          kind: "verified",
          candidate: worker.candidate,
          cleanReceiptId,
          verificationDigest: digest(
            `${ingestResourceKey(candidate.resource)}:${cleanReceiptId}:empty-listener`,
          ),
          verifiedAt: new Date().toISOString(),
        };
      } catch {
        return { ...resultIdentity(operation), kind: "unknown" };
      }
    },
  };

  return {
    lifecycle,
    async startOldWorker(resource: r<IngestResource>) {
      const worker = await start(resource);
      await worker.ready;
    },
    async startUnreservedSuccessor(resource: r<IngestResource>) {
      const operation =
        (async (): Promise<PlannedLocalWorkerCreatedCandidate> => {
          if (
            config.controlCa === undefined ||
            config.controlTlsLeafDerSha256 === undefined ||
            config.tlsCertPath === undefined ||
            config.tlsKeyPath === undefined
          )
            throw new Error("Successor TLS identities are not configured");
          requireDigest(config.controlTlsLeafDerSha256, "Control TLS leaf");
          const key = ingestResourceKey(IngestResource.assert(resource));
          const existing = owned.get(key);
          if (existing !== undefined) {
            if (existing.plannedCandidate === null)
              throw new Error("Successor resource is already owned");
            return structuredClone(existing.plannedCandidate);
          }
          const worker = await start(resource);
          await worker.ready;
          checkJournal();
          const candidate: PlannedLocalWorkerCreatedCandidate = {
            resource: worker.resource,
            resourcePayload: ingestResourceKey(worker.resource),
            workerOrigin: worker.candidate.workerOrigin,
            wssPath: worker.candidate.wssPath,
            controlOrigin: config.controlOrigin,
            tlsCaDerSha256: certificateDerSha256(config.controlCa),
            controlTlsLeafDerSha256: config.controlTlsLeafDerSha256,
            workerTlsLeafDerSha256: certificateDerSha256(
              worker.workerCertificate,
            ),
            credentialDigest: worker.candidate.credentialDigest,
            lifecycleAuthorityId: authorityId,
            creationReceiptId: worker.candidate.creationReceiptId,
          };
          worker.plannedCandidate = candidate;
          return structuredClone(candidate);
        })();
      successorOperations.add(operation);
      try {
        return await operation;
      } finally {
        successorOperations.delete(operation);
      }
    },
    async verifyUnreservedSuccessor(
      resource: r<IngestResource>,
      proposedCandidate: r<PlannedLocalWorkerCreatedCandidate>,
    ) {
      const operation =
        (async (): Promise<PlannedLocalWorkerVerifiedCandidate> => {
          if (closed) throw new Error("Local worker owner is closed");
          const worker = requireExactWorker(owned, resource);
          if (
            worker === undefined ||
            worker.destroyed ||
            !existsSync(worker.directory) ||
            worker.plannedCandidate === null ||
            !isDeepStrictEqual(proposedCandidate, worker.plannedCandidate)
          )
            throw new Error("Successor candidate identity mismatch");
          if (
            new URL(worker.plannedCandidate.workerOrigin).hostname !==
            "127.0.0.1"
          )
            throw new Error("Successor worker must use the local IP hostname");
          checkJournal();
          await worker.ready;
          const root = lstatSync(worker.scratchDirectory);
          if (
            !root.isDirectory() ||
            root.isSymbolicLink() ||
            realpathSync(worker.scratchDirectory) !== worker.scratchDirectory ||
            readdirSync(worker.scratchDirectory).length !== 0 ||
            !(await listenerIsLive(worker))
          )
            throw new Error("Successor worker is not clean and live");
          const cleanReceiptId = randomUUID().replaceAll("-", "");
          const verifiedAt = new Date().toISOString();
          return {
            ...structuredClone(worker.plannedCandidate),
            cleanReceiptId,
            verificationDigest: digest(
              `${worker.plannedCandidate.resourcePayload}:${worker.plannedCandidate.creationReceiptId}:${cleanReceiptId}:${worker.plannedCandidate.workerTlsLeafDerSha256}`,
            ),
            verifiedAt,
          };
        })();
      successorOperations.add(operation);
      try {
        return await operation;
      } finally {
        successorOperations.delete(operation);
      }
    },
    close() {
      if (closing !== null) return closing;
      closed = true;
      closing = (async () => {
        await Promise.allSettled([
          ...successorOperations,
          ...[...correlations.values()].map(
            (item: r<{ promise: Promise<OwnedWorker> }>) => item.promise,
          ),
          ...starts,
        ]);
        await Promise.all(
          [...owned.values()].map((worker: wr<OwnedWorker>) => destroy(worker)),
        );
        for (const directory of directories) {
          if (!existsSync(directory)) continue;
          if (
            realpathSync(directory) !== directory ||
            lstatSync(directory).isSymbolicLink()
          )
            throw new Error("Local lifecycle fixture path ownership changed");
          rmSync(directory, { recursive: true, force: false });
        }
      })();
      return closing;
    },
    ownedDirectories() {
      return [...directories];
    },
  };
}
