import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  rmdirSync,
} from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { IngestResource } from "@telephone/contracts/control";
import {
  CandidateCreation,
  CandidateInspection,
  CandidateVerification,
  IngestLifecycleOperation,
  IngestReplacementCandidate,
  OldResourceDestruction,
  OldResourceInspection,
} from "@telephone/contracts/ingest-lifecycle";
import {
  CorrelatedReplyLedger,
  JsonLineFrameDecoder,
  encodeJsonLineFrame,
  writeJsonLineFrame,
} from "./planned-local-upgrade-transport.js";
import type { IngestWorkerLifecycle } from "../../packages/control/src/recycle.js";
import {
  createLocalIngestWorkerLifecycle,
  type LocalWorkerConfig,
} from "./ingest-local-lifecycle.js";

type Command =
  | {
      kind: "initialize";
      requestId: string;
      sessionId: string;
      config: LocalWorkerConfig;
    }
  | { kind: "start_old"; requestId: string; resource: IngestResource }
  | {
      kind: "inspect_old";
      requestId: string;
      operation: IngestLifecycleOperation;
    }
  | {
      kind: "destroy_old";
      requestId: string;
      operation: IngestLifecycleOperation;
    }
  | {
      kind: "inspect_candidate";
      requestId: string;
      operation: IngestLifecycleOperation;
    }
  | {
      kind: "create_candidate";
      requestId: string;
      operation: IngestLifecycleOperation;
    }
  | {
      kind: "verify_candidate";
      requestId: string;
      operation: IngestLifecycleOperation;
      candidate: IngestReplacementCandidate;
    }
  | { kind: "stop"; requestId: string; sessionId: string };

type ResultByKind = {
  initialize: { sessionId: string };
  start_old: undefined;
  inspect_old: OldResourceInspection;
  destroy_old: OldResourceDestruction;
  inspect_candidate: CandidateInspection;
  create_candidate: CandidateCreation;
  verify_candidate: CandidateVerification;
  stop: { workerRootAbsent: true };
};

type Reply = {
  [K in keyof ResultByKind]:
    | (K extends "start_old"
        ? { kind: K; requestId: string; ok: true }
        : { kind: K; requestId: string; ok: true; result: ResultByKind[K] })
    | { kind: K; requestId: string; ok: false; error: string };
}[keyof ResultByKind];
type SuccessfulResult<K extends Command["kind"]> = K extends "start_old"
  ? undefined
  : Extract<Reply, { kind: K; ok: true }> extends { result: infer T }
    ? T
    : never;
type CommandInput = Command extends infer C
  ? C extends Command
    ? Omit<C, "requestId">
    : never
  : never;

interface ParentOptions {
  sessionId: string;
  workerResourcesRoot: string;
  config: LocalWorkerConfig;
}

function requireWorkerRoot(path: r<string>): string {
  if (
    !isAbsolute(path) ||
    resolve(path) !== path ||
    /[\0\r\n]/u.test(path) ||
    path.split("/").at(-1) !== "worker-resources"
  )
    throw new Error(
      "Worker resources root must be a normalized worker-resources path",
    );
  mkdirSync(path, { recursive: true, mode: 0o700 });
  if (
    lstatSync(path).isSymbolicLink() ||
    realpathSync(path) !== path ||
    lstatSync(path).isDirectory() !== true
  )
    throw new Error("Worker resources root identity is invalid");
  return path;
}

function assertOutsideWorkerRoot(
  path: r<string | undefined>,
  root: r<string>,
): void {
  if (path === undefined) return;
  const absolute = resolve(path);
  if (absolute === root || absolute.startsWith(`${root}/`))
    throw new Error(
      "Worker TLS, journal, and provider files must be outside worker resources",
    );
}

function safeFailureText(): string {
  return "Lifecycle child operation failed";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function record(value: unknown): Record<string, unknown> {
  if (!isRecord(value))
    throw new Error("Lifecycle IPC message must be an object");
  return value;
}

function assertFields(
  source: r<Record<string, unknown>>,
  required: r<readonly string[]>,
  optional: r<readonly string[]> = [],
): void {
  for (const key of required)
    if (!Object.hasOwn(source, key))
      throw new Error("Lifecycle protocol field is missing");
  const allowed = new Set([...required, ...optional]);
  for (const key of Object.keys(source))
    if (!allowed.has(key))
      throw new Error("Lifecycle protocol field is unsupported");
}

function opaqueId(value: r<string>): boolean {
  return /^[0-9a-f]{32}$/u.test(value);
}

function textField(source: r<Record<string, unknown>>, key: r<string>): string {
  const value = source[key];
  if (typeof value !== "string")
    throw new Error(`Lifecycle IPC ${key} must be text`);
  return value;
}

function parseConfig(value: unknown): LocalWorkerConfig {
  const source = record(value);
  assertFields(
    source,
    ["controlOrigin", "credentialSecret", "authorityId", "rootDirectory"],
    [
      "realWorker",
      "oldWorkerOrigin",
      "wssPath",
      "tlsCertPath",
      "tlsKeyPath",
      "controlCa",
      "controlTlsLeafDerSha256",
      "modelCallsPath",
    ],
  );
  const optionalText = (key: string): string | undefined => {
    const entry = source[key];
    if (entry === undefined) return undefined;
    if (typeof entry !== "string")
      throw new Error(`Lifecycle IPC ${key} must be text`);
    return entry;
  };
  const proposedRealWorker = source.realWorker;
  let realWorker: LocalWorkerConfig["realWorker"];
  if (proposedRealWorker !== undefined) {
    const worker = record(proposedRealWorker);
    assertFields(worker, [
      "entrypointPath",
      "openAIKey",
      "providerJournalPath",
      "providerModePath",
    ]);
    realWorker = {
      entrypointPath: textField(worker, "entrypointPath"),
      openAIKey: textField(worker, "openAIKey"),
      providerJournalPath: textField(worker, "providerJournalPath"),
      providerModePath: textField(worker, "providerModePath"),
    };
  }
  const config: LocalWorkerConfig = {
    controlOrigin: textField(source, "controlOrigin"),
    credentialSecret: textField(source, "credentialSecret"),
    authorityId: textField(source, "authorityId"),
    rootDirectory: textField(source, "rootDirectory"),
    ...(realWorker === undefined ? {} : { realWorker }),
  };
  for (const key of [
    "oldWorkerOrigin",
    "wssPath",
    "tlsCertPath",
    "tlsKeyPath",
    "controlCa",
    "controlTlsLeafDerSha256",
    "modelCallsPath",
  ] as const) {
    const entry = optionalText(key);
    if (entry !== undefined) config[key] = entry;
  }
  return config;
}

function parseCommand(value: unknown): Command {
  const source = record(value);
  const requestId = textField(source, "requestId");
  if (!opaqueId(requestId)) throw new Error("Lifecycle request ID is invalid");
  switch (source.kind) {
    case "initialize":
      assertFields(source, ["kind", "requestId", "sessionId", "config"]);
      if (!opaqueId(textField(source, "sessionId")))
        throw new Error("Lifecycle session ID is invalid");
      return {
        kind: source.kind,
        requestId,
        sessionId: textField(source, "sessionId"),
        config: parseConfig(source.config),
      };
    case "start_old":
      assertFields(source, ["kind", "requestId", "resource"]);
      return {
        kind: source.kind,
        requestId,
        resource: IngestResource.assert(source.resource),
      };
    case "inspect_old":
    case "destroy_old":
    case "inspect_candidate":
    case "create_candidate":
      assertFields(source, ["kind", "requestId", "operation"]);
      return {
        kind: source.kind,
        requestId,
        operation: IngestLifecycleOperation.assert(source.operation),
      };
    case "verify_candidate":
      assertFields(source, ["kind", "requestId", "operation", "candidate"]);
      return {
        kind: source.kind,
        requestId,
        operation: IngestLifecycleOperation.assert(source.operation),
        candidate: IngestReplacementCandidate.assert(source.candidate),
      };
    case "stop":
      assertFields(source, ["kind", "requestId", "sessionId"]);
      if (!opaqueId(textField(source, "sessionId")))
        throw new Error("Lifecycle session ID is invalid");
      return {
        kind: source.kind,
        requestId,
        sessionId: textField(source, "sessionId"),
      };
    default:
      throw new Error("Lifecycle IPC command is unsupported");
  }
}

export function parseLifecycleReply(value: unknown): Reply {
  const source = record(value);
  const requestId = textField(source, "requestId");
  if (!opaqueId(requestId))
    throw new Error("Lifecycle reply request ID is invalid");
  const kind = source.kind;
  if (source.ok === false) {
    if (
      kind !== "initialize" &&
      kind !== "start_old" &&
      kind !== "inspect_old" &&
      kind !== "destroy_old" &&
      kind !== "inspect_candidate" &&
      kind !== "create_candidate" &&
      kind !== "verify_candidate" &&
      kind !== "stop"
    )
      throw new Error("Lifecycle IPC response kind is unsupported");
    assertFields(source, ["kind", "requestId", "ok", "error"]);
    return {
      kind,
      requestId,
      ok: false,
      error: textField(source, "error"),
    };
  }
  if (source.ok !== true)
    throw new Error("Lifecycle IPC response status is invalid");
  if (kind === "start_old")
    assertFields(source, ["kind", "requestId", "ok"], ["result"]);
  else assertFields(source, ["kind", "requestId", "ok", "result"]);
  const result = source.result;
  switch (kind) {
    case "initialize": {
      const initialized = record(result);
      assertFields(initialized, ["sessionId"]);
      if (!opaqueId(textField(initialized, "sessionId")))
        throw new Error("Lifecycle session ID is invalid");
      return {
        kind,
        requestId,
        ok: true,
        result: { sessionId: textField(initialized, "sessionId") },
      };
    }
    case "start_old":
      if (result !== undefined)
        throw new Error("Lifecycle start_old result is invalid");
      return { kind, requestId, ok: true };
    case "inspect_old":
      return {
        kind,
        requestId,
        ok: true,
        result: OldResourceInspection.assert(result),
      };
    case "destroy_old":
      return {
        kind,
        requestId,
        ok: true,
        result: OldResourceDestruction.assert(result),
      };
    case "inspect_candidate":
      return {
        kind,
        requestId,
        ok: true,
        result: CandidateInspection.assert(result),
      };
    case "create_candidate":
      return {
        kind,
        requestId,
        ok: true,
        result: CandidateCreation.assert(result),
      };
    case "verify_candidate":
      return {
        kind,
        requestId,
        ok: true,
        result: CandidateVerification.assert(result),
      };
    case "stop":
      assertFields(record(result), ["workerRootAbsent"]);
      if (record(result).workerRootAbsent !== true)
        throw new Error("Lifecycle stop result is invalid");
      return { kind, requestId, ok: true, result: { workerRootAbsent: true } };
    default:
      throw new Error("Lifecycle IPC response kind is unsupported");
  }
}

function failureReply(command: r<Command>, error: r<string>): Reply {
  return { kind: command.kind, requestId: command.requestId, ok: false, error };
}

async function closeOwnedResources(
  owner: r<{ close(): Promise<void> }> | null,
  workerRoot: r<string> | null,
): Promise<void> {
  if (owner !== null) await owner.close();
  if (workerRoot === null || !existsSync(workerRoot)) return;
  if (
    lstatSync(workerRoot).isSymbolicLink() ||
    realpathSync(workerRoot) !== workerRoot
  )
    throw new Error("Worker resources root identity changed");
  rmdirSync(workerRoot);
}

function makeRequestId(): string {
  return randomUUID().replaceAll("-", "");
}

function boundedLifecycleIpc<T>(
  pending: r<Promise<T>>,
  stage: r<string>,
  timeoutMs = 10_000,
): Promise<T> {
  let timeout: ReturnType<typeof setTimeout>;
  return Promise.race([
    pending,
    new Promise<never>(
      (
        _resolve: r<(value: never) => void>,
        reject: r<(reason: unknown) => void>,
      ) => {
        timeout = setTimeout(
          () => reject(new Error(`Lifecycle parent ${stage} IPC timed out`)),
          timeoutMs,
        );
      },
    ),
  ]).finally(() => clearTimeout(timeout!));
}

async function terminateLifecycleChild(
  child: r<{
    kill(signal?: number | NodeJS.Signals): void;
    exited: Promise<number>;
  }>,
): Promise<number> {
  try {
    child.kill("SIGTERM");
  } catch {
    // The child may already be exiting; wait on its process handle.
  }
  let exitTimer: ReturnType<typeof setTimeout>;
  const exited = await Promise.race([
    child.exited.then(() => true),
    new Promise<boolean>((resolveExit: r<(value: boolean) => void>) => {
      exitTimer = setTimeout(() => resolveExit(false), 2_000);
    }),
  ]);
  clearTimeout(exitTimer!);
  if (!exited) {
    try {
      child.kill("SIGKILL");
    } catch {
      // The exit promise below remains authoritative for teardown.
    }
  }
  return await boundedLifecycleIpc(child.exited, "child exit", 5_000);
}

function withRequestId(
  command: r<CommandInput>,
  requestId: r<string>,
): Command {
  switch (command.kind) {
    case "initialize":
      return { ...command, requestId };
    case "start_old":
      return { ...command, requestId };
    case "inspect_old":
      return { ...command, requestId };
    case "destroy_old":
      return { ...command, requestId };
    case "inspect_candidate":
      return { ...command, requestId };
    case "create_candidate":
      return { ...command, requestId };
    case "verify_candidate":
      return { ...command, requestId };
    case "stop":
      return { ...command, requestId };
  }
}

function runParent(sessionId: string): void {
  let owner: ReturnType<typeof createLocalIngestWorkerLifecycle> | null = null;
  let workerRoot: string | null = null;
  let stopped = false;
  const decoder = new JsonLineFrameDecoder();
  let inputEnded = false;
  let shutdown: Promise<void> | null = null;
  let commandTail = Promise.resolve();
  const send = async (frame: unknown): Promise<void> => {
    const bytes = encodeJsonLineFrame(frame);
    await new Promise<void>(
      (
        resolveWrite: r<() => void>,
        rejectWrite: r<(reason?: unknown) => void>,
      ) => {
        process.stdout.write(
          bytes,
          (error: re<Error | null | undefined> = undefined) => {
            if (error !== undefined && error !== null) rejectWrite(error);
            else resolveWrite();
          },
        );
      },
    );
  };
  const failChild = (): void => {
    if (shutdown !== null) return;
    shutdown = (async () => {
      if (owner !== null) {
        try {
          await closeOwnedResources(owner, workerRoot);
        } catch {
          // The parent verifies the exact owned root after child exit.
        }
      }
      process.exitCode = 1;
      process.stdin.pause();
    })();
  };
  const handle = async (value: unknown): Promise<void> => {
    if (stopped || inputEnded) {
      failChild();
      return;
    }
    let command: Command;
    try {
      command = parseCommand(value);
    } catch {
      failChild();
      return;
    }
    try {
      if (command.kind === "initialize") {
        if (owner !== null || command.sessionId !== sessionId)
          throw new Error("Lifecycle parent initialization identity mismatch");
        const initializedRoot = requireWorkerRoot(
          command.config.rootDirectory ?? "",
        );
        if (
          command.config.tlsCertPath === undefined ||
          command.config.tlsKeyPath === undefined
        )
          throw new Error(
            "Lifecycle parent requires TLS files outside worker resources",
          );
        workerRoot = initializedRoot;
        for (const path of [
          command.config.tlsCertPath,
          command.config.tlsKeyPath,
          command.config.realWorker?.entrypointPath,
          command.config.realWorker?.providerJournalPath,
          command.config.realWorker?.providerModePath,
        ]) {
          if (path !== undefined)
            assertOutsideWorkerRoot(path, initializedRoot);
        }
        owner = createLocalIngestWorkerLifecycle({
          ...command.config,
          rootDirectory: initializedRoot,
        });
        await send({
          kind: "initialize",
          requestId: command.requestId,
          ok: true,
          result: { sessionId },
        });
        return;
      }
      if (owner === null || workerRoot === null)
        throw new Error("Lifecycle parent is not initialized");
      if (command.kind === "stop") {
        if (command.sessionId !== sessionId)
          throw new Error("Lifecycle stop session identity mismatch");
        stopped = true;
        try {
          await closeOwnedResources(owner, workerRoot);
          await send({
            kind: "stop",
            requestId: command.requestId,
            ok: true,
            result: { workerRootAbsent: true },
          });
          process.exit(0);
        } catch {
          await send({
            kind: "stop",
            requestId: command.requestId,
            ok: false,
            error: "Lifecycle child operation failed",
          });
          process.exit(1);
        }
        return;
      }
      if (command.kind === "start_old") {
        await owner.startOldWorker(command.resource);
        await send({
          kind: command.kind,
          requestId: command.requestId,
          ok: true,
        });
        return;
      }
      const signal = new AbortController().signal;
      if (command.kind === "inspect_old") {
        const result = await owner.lifecycle.inspectOld(
          command.operation,
          signal,
        );
        await send({
          kind: command.kind,
          requestId: command.requestId,
          ok: true,
          result,
        });
      } else if (command.kind === "destroy_old") {
        const result = await owner.lifecycle.destroyOld(
          command.operation,
          signal,
        );
        await send({
          kind: command.kind,
          requestId: command.requestId,
          ok: true,
          result,
        });
      } else if (command.kind === "inspect_candidate") {
        const result = await owner.lifecycle.inspectCandidate(
          command.operation,
          signal,
        );
        await send({
          kind: command.kind,
          requestId: command.requestId,
          ok: true,
          result,
        });
      } else if (command.kind === "create_candidate") {
        const result = await owner.lifecycle.createCandidate(
          command.operation,
          signal,
        );
        await send({
          kind: command.kind,
          requestId: command.requestId,
          ok: true,
          result,
        });
      } else if (command.kind === "verify_candidate") {
        const result = await owner.lifecycle.verifyCandidate(
          command.operation,
          command.candidate,
          signal,
        );
        await send({
          kind: command.kind,
          requestId: command.requestId,
          ok: true,
          result,
        });
      }
    } catch (error) {
      try {
        await send(failureReply(command, "Lifecycle child operation failed"));
      } catch {
        failChild();
      }
      if (command.kind === "initialize") {
        process.exitCode = 1;
        process.stdin.pause();
      }
    } finally {
      if (shutdown !== null) await shutdown;
    }
  };
  process.stdin.on("data", (chunk: r<Uint8Array>) => {
    try {
      decoder.push(chunk, (frame) => {
        let value: unknown;
        try {
          value = JSON.parse(frame);
        } catch {
          failChild();
          return;
        }
        commandTail = commandTail
          .then(() => handle(value))
          .catch(() => {
            failChild();
          });
      });
    } catch {
      failChild();
    }
  });
  process.stdin.on("end", () => {
    inputEnded = true;
    commandTail = commandTail.then(() => {
      try {
        decoder.finish();
      } catch {
        failChild();
        return;
      }
      if (!stopped) failChild();
    });
  });
  process.on("SIGTERM", () => failChild());
  process.stdin.resume();
  void send({ kind: "ready", sessionId }).catch(() => failChild());
}

export async function startPlannedLocalUpgradeParent(
  options: r<ParentOptions>,
): Promise<{
  sessionId: string;
  workerResourcesRoot: string;
  lifecycle: IngestWorkerLifecycle;
  startOldWorker(resource: r<IngestResource>): Promise<void>;
  stopAndWait(): Promise<{
    exitCode: number;
    ownerRootAbsent: boolean;
    stopReplyValid: boolean;
  }>;
  close(): Promise<{
    exitCode: number;
    ownerRootAbsent: boolean;
    stopReplyValid: boolean;
  }>;
}> {
  if (
    options.config.rootDirectory !== undefined &&
    options.config.rootDirectory !== options.workerResourcesRoot
  )
    throw new Error("Lifecycle parent root must match worker resources root");
  if (
    options.config.tlsCertPath === undefined ||
    options.config.tlsKeyPath === undefined
  )
    throw new Error(
      "Lifecycle parent requires TLS files outside worker resources",
    );
  const workerRootExistedBeforeStart = existsSync(options.workerResourcesRoot);
  const workerResourcesRoot = requireWorkerRoot(options.workerResourcesRoot);
  const ledger = new CorrelatedReplyLedger<Reply>();
  let resolveChildReady: r<(sessionId: string | null) => void>;
  const childReady = new Promise<string | null>(
    (resolve: r<(sessionId: string | null) => void>) => {
      resolveChildReady = resolve;
    },
  );
  const child = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      fileURLToPath(import.meta.url),
      "--planned-local-upgrade-parent",
      options.sessionId,
    ],
    { stdin: "pipe", stdout: "pipe", stderr: "inherit" },
  );
  const childStdin = child.stdin;
  const inputWriter = new WritableStream<Uint8Array>({
    async write(frame: r<Uint8Array>) {
      const written = await childStdin.write(frame);
      if (written !== frame.byteLength)
        throw new Error("Lifecycle command pipe accepted a partial frame");
      await childStdin.flush();
    },
    close() {
      childStdin.end();
    },
  }).getWriter();
  let readySeen = false;
  let fatal: Error | null = null;
  let fatalMessage: string | null = null;
  const fail = (error: r<Error>): void => {
    if (fatal !== null) return;
    fatal = error;
    fatalMessage = error.message;
    ledger.fail(error);
    resolveChildReady(null);
    try {
      child.kill("SIGTERM");
    } catch {
      // The exit promise remains authoritative for teardown.
    }
  };
  const reader = child.stdout.getReader();
  const outputClosed = (async () => {
    const decoder = new JsonLineFrameDecoder();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          decoder.finish();
          if (!readySeen)
            fail(
              new Error(
                `Lifecycle child exited before ready (${await child.exited})`,
              ),
            );
          else if (ledger.pendingCount !== 0)
            fail(
              new Error("Lifecycle child output ended with a pending reply"),
            );
          return;
        }
        decoder.push(value, (frame: r<string>) => {
          let value: unknown;
          try {
            value = JSON.parse(frame);
          } catch {
            fail(new Error("Lifecycle child returned malformed JSON"));
            return;
          }
          if (!readySeen) {
            try {
              const ready = record(value);
              assertFields(ready, ["kind", "sessionId"]);
              if (
                ready.kind !== "ready" ||
                !opaqueId(textField(ready, "sessionId"))
              )
                throw new Error("Lifecycle ready frame is invalid");
              readySeen = true;
              resolveChildReady(textField(ready, "sessionId"));
            } catch {
              fail(new Error("Lifecycle child ready frame is invalid"));
            }
            return;
          }
          try {
            ledger.accept(parseLifecycleReply(value));
            if (ledger.failed)
              fail(new Error("Lifecycle child reply correlation failed"));
          } catch {
            fail(new Error("Lifecycle child reply is invalid"));
          }
        });
      }
    } catch {
      fail(new Error("Lifecycle child output stream failed"));
    } finally {
      reader.releaseLock();
    }
  })();
  void child.exited.then((exitCode: r<number>) => {
    if (exitCode !== 0 || !readySeen || ledger.pendingCount !== 0)
      fail(new Error(`Lifecycle child exited unexpectedly (${exitCode})`));
  });
  const request = async (
    command: r<CommandInput>,
    timeoutMs = 10_000,
  ): Promise<Reply> => {
    const requestId = makeRequestId();
    const fullCommand = withRequestId(command, requestId);
    const response = ledger.register(requestId, command.kind);
    const completion = Promise.all([
      writeJsonLineFrame(inputWriter, fullCommand),
      response,
    ]).then((result: r<[void, r<Reply>]>): r<Reply> => result[1]);
    try {
      return await boundedLifecycleIpc(completion, command.kind, timeoutMs);
    } catch (error) {
      fail(error instanceof Error ? error : new Error("Lifecycle IPC failed"));
      throw error;
    }
  };
  const expect = async <K extends Command["kind"]>(
    kind: K,
    command: r<Extract<CommandInput, { kind: K }>>,
  ): Promise<SuccessfulResult<K>> => {
    const reply = await request(
      command,
      kind === "start_old" ? 110_000 : 10_000,
    );
    if (reply.kind !== kind)
      throw new Error("Lifecycle IPC reply is mismatched");
    if (!reply.ok) throw new Error(reply.error);
    return (
      "result" in reply ? reply.result : undefined
    ) as SuccessfulResult<K>;
  };
  let initialized: { sessionId: string };
  try {
    const readySessionId = await boundedLifecycleIpc(childReady, "ready");
    if (readySessionId === null)
      throw new Error(
        fatalMessage ?? "Lifecycle parent exited before ready frame",
      );
    if (readySessionId !== options.sessionId)
      throw new Error("Lifecycle parent ready session identity mismatch");
    const initialize = expect("initialize", {
      kind: "initialize",
      sessionId: options.sessionId,
      config: { ...options.config, rootDirectory: workerResourcesRoot },
    });
    initialized = await boundedLifecycleIpc(initialize, "initialize");
  } catch (error) {
    try {
      await terminateLifecycleChild(child);
    } catch {
      // Keep the initialization failure as the caller-visible error.
    }
    try {
      if (
        !workerRootExistedBeforeStart &&
        existsSync(workerResourcesRoot) &&
        lstatSync(workerResourcesRoot).isDirectory() &&
        !lstatSync(workerResourcesRoot).isSymbolicLink() &&
        realpathSync(workerResourcesRoot) === workerResourcesRoot &&
        readdirSync(workerResourcesRoot).length === 0
      ) {
        rmdirSync(workerResourcesRoot);
      }
    } catch {
      // Cleanup must not replace the original initialization failure.
    }
    throw error;
  }
  if (initialized.sessionId !== options.sessionId)
    throw new Error("Lifecycle parent session identity changed");
  const checkSignal = (signal: r<AbortSignal>): void => {
    if (signal.aborted)
      throw new Error("Lifecycle operation was aborted before dispatch");
  };
  const lifecycle: IngestWorkerLifecycle = {
    authorityId: options.config.authorityId,
    inspectOld(input: r<IngestLifecycleOperation>, signal: r<AbortSignal>) {
      checkSignal(signal);
      return expect("inspect_old", { kind: "inspect_old", operation: input });
    },
    destroyOld(input: r<IngestLifecycleOperation>, signal: r<AbortSignal>) {
      checkSignal(signal);
      return expect("destroy_old", { kind: "destroy_old", operation: input });
    },
    inspectCandidate(
      input: r<IngestLifecycleOperation>,
      signal: r<AbortSignal>,
    ) {
      checkSignal(signal);
      return expect("inspect_candidate", {
        kind: "inspect_candidate",
        operation: input,
      });
    },
    createCandidate(
      input: r<IngestLifecycleOperation>,
      signal: r<AbortSignal>,
    ) {
      checkSignal(signal);
      return expect("create_candidate", {
        kind: "create_candidate",
        operation: input,
      });
    },
    verifyCandidate(
      input: r<IngestLifecycleOperation>,
      candidate: r<IngestReplacementCandidate>,
      signal: r<AbortSignal>,
    ) {
      checkSignal(signal);
      return expect("verify_candidate", {
        kind: "verify_candidate",
        operation: input,
        candidate,
      });
    },
  };
  let stopped: Promise<{
    exitCode: number;
    ownerRootAbsent: boolean;
    stopReplyValid: boolean;
  }> | null = null;
  const stopAndWait = (): Promise<{
    exitCode: number;
    ownerRootAbsent: boolean;
    stopReplyValid: boolean;
  }> => {
    if (stopped !== null) return stopped;
    stopped = (async () => {
      try {
        const result = await expect("stop", {
          kind: "stop",
          sessionId: options.sessionId,
        });
        await inputWriter.close();
        const exitCode = await boundedLifecycleIpc(
          child.exited,
          "stop child exit",
          10_000,
        );
        await boundedLifecycleIpc(outputClosed, "stop output close", 5_000);
        const ownerRootAbsent =
          result.workerRootAbsent && !existsSync(workerResourcesRoot);
        return {
          exitCode,
          ownerRootAbsent,
          stopReplyValid: exitCode === 0 && ownerRootAbsent && fatal === null,
        };
      } catch {
        try {
          await inputWriter.abort();
        } catch {
          // Child termination below owns failed protocol cleanup.
        }
        const exitCode = await terminateLifecycleChild(child);
        try {
          await boundedLifecycleIpc(outputClosed, "stop output close", 5_000);
        } catch {
          // The failed protocol result below preserves shutdown uncertainty.
        }
        const ownerRootAbsent = !existsSync(workerResourcesRoot);
        return { exitCode, ownerRootAbsent, stopReplyValid: false };
      }
    })();
    return stopped;
  };
  return {
    sessionId: options.sessionId,
    workerResourcesRoot,
    lifecycle,
    startOldWorker(resource: r<IngestResource>) {
      return expect("start_old", { kind: "start_old", resource });
    },
    stopAndWait,
    close: stopAndWait,
  };
}

if (import.meta.main && process.argv[2] === "--planned-local-upgrade-parent")
  runParent(process.argv[3] ?? "");
