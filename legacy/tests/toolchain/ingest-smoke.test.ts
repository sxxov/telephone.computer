import { makeTempDir } from "../../../tests/support/tmp.js";
import { afterEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const root = resolve(import.meta.dirname, "../../..");
const workerCredential = "a".repeat(64);
const reservationId = "synthetic-reservation";
const workerFence = 7;
const tenantId = "synthetic-tenant";

async function freePorts(): Promise<readonly [number, number, number]> {
  const listeners = [createServer(), createServer(), createServer()];
  try {
    const ports = await Promise.all(
      listeners.map(
        async (listener: r<(typeof listeners)[number]>): Promise<number> => {
          await new Promise<void>(
            (resolve: r<() => void>, reject: r<(reason: unknown) => void>) => {
              listener.once("error", reject);
              listener.listen(0, "127.0.0.1", resolve);
            },
          );
          const address = listener.address();
          if (address === null || typeof address === "string")
            throw new Error("Loopback port was not assigned");
          return address.port;
        },
      ),
    );
    const first = ports[0];
    const second = ports[1];
    const third = ports[2];
    if (
      first === undefined ||
      second === undefined ||
      third === undefined ||
      new Set(ports).size !== 3
    )
      throw new Error("Distinct loopback ports were not assigned");
    return [first, second, third];
  } finally {
    await Promise.all(
      listeners.map(
        (listener: r<(typeof listeners)[number]>) =>
          new Promise<void>((resolve: r<() => void>) => {
            if (!listener.listening) return resolve();
            listener.close(() => resolve());
          }),
      ),
    );
  }
}

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories)
    rmSync(directory, { recursive: true, force: true });
  directories.length = 0;
});

test("built ingest worker starts from its packaged migrations and denies unauthenticated requests", async () => {
  const entrypoint = resolve(root, ".build/ingest/src/index.js");
  const migrationNames = [
    "001-chat-leases.sql",
    "002-staged-batches.sql",
    "003-source-observations.sql",
    "004-authenticated-staging.sql",
  ];
  for (const name of migrationNames) {
    const path = resolve(root, ".build/ingest/migrations", name);
    expect(existsSync(path)).toBe(true);
    expect(readFileSync(path, "utf8").length).toBeGreaterThan(0);
  }

  const directory = await makeTempDir("telephone-ingest-smoke-");
  directories.push(directory);
  const tlsDirectory = join(directory, "tls");
  const signalScratchDirectory = join(directory, "signal-scratch");
  const expiryScratchDirectory = join(directory, "expiry-scratch");
  mkdirSync(tlsDirectory);
  mkdirSync(signalScratchDirectory);
  mkdirSync(expiryScratchDirectory);
  const tlsCertPath = join(tlsDirectory, "server.pem");
  const tlsKeyPath = join(tlsDirectory, "server-key.pem");
  execFileSync("openssl", [
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-days",
    "1",
    "-keyout",
    tlsKeyPath,
    "-out",
    tlsCertPath,
    "-subj",
    "/CN=localhost",
    "-addext",
    "subjectAltName=DNS:localhost,IP:127.0.0.1",
  ]);
  const ca = readFileSync(tlsCertPath, "utf8");
  const [signalPort, expiryPort, controlPort] = await freePorts();
  const signalOrigin = `https://localhost:${signalPort}`;
  const expiryOrigin = `https://localhost:${expiryPort}`;
  const controlOrigin = `https://127.0.0.1:${controlPort}`;
  let controlRpcCount = 0;
  let observedControlRequest:
    | {
        authorization: string | null;
        body: unknown;
        hasCookie: boolean;
        method: string;
        path: string;
      }
    | undefined;
  const resource = {
    slotId: "synthetic-slot",
    workerId: "synthetic-worker",
    machineId: "synthetic-machine",
    volumeId: "synthetic-volume",
    resourceGeneration: 1,
  };
  const reservationUntil = new Date(Date.now() + 10_000).toISOString();
  const control = Bun.serve({
    hostname: "127.0.0.1",
    port: controlPort,
    tls: { cert: Bun.file(tlsCertPath), key: Bun.file(tlsKeyPath) },
    async fetch(request: r<Request>): Promise<Response> {
      controlRpcCount += 1;
      observedControlRequest = {
        authorization: request.headers.get("authorization"),
        body: await request.json(),
        hasCookie: request.headers.has("cookie"),
        method: request.method,
        path: new URL(request.url).pathname,
      };
      return Response.json({
        kind: "activation",
        resource,
        reservationId,
        tenantId,
        workerFence,
        reservationUntil,
        remainingMs: 1500,
      });
    },
  });
  const spawnWorker = (
    port: r<number>,
    workerOrigin: r<string>,
    scratchDirectory: r<string>,
  ): ReturnType<typeof Bun.spawn> =>
    Bun.spawn([process.execPath, "--no-env-file", entrypoint], {
      cwd: root,
      env: {
        PATH: process.env.PATH ?? "",
        INGEST_SLOT_ID: "synthetic-slot",
        INGEST_WORKER_ID: "synthetic-worker",
        FLY_MACHINE_ID: "synthetic-machine",
        INGEST_VOLUME_ID: "synthetic-volume",
        INGEST_RESOURCE_GENERATION: "1",
        INGEST_WORKER_CREDENTIAL: workerCredential,
        NODE_EXTRA_CA_CERTS: tlsCertPath,
        INGEST_CONTROL_ORIGIN: controlOrigin,
        INGEST_BIND_HOST: "127.0.0.1",
        INGEST_ORIGIN: workerOrigin,
        INGEST_WSS_PATH: "/internal/ingest/socket",
        INGEST_SCRATCH_DIRECTORY: scratchDirectory,
        INGEST_TLS_CERT_PATH: tlsCertPath,
        INGEST_TLS_KEY_PATH: tlsKeyPath,
        PORT: String(port),
      },
      stdout: "ignore",
      stderr: "ignore",
    });
  const signalWorker = spawnWorker(
    signalPort,
    signalOrigin,
    signalScratchDirectory,
  );
  let expiryWorker: ReturnType<typeof Bun.spawn> | undefined;
  let signalShutdownVerified = false;
  let expiryShutdownVerified = false;

  try {
    const tls = { ca };
    const activationURL = new URL("/internal/activate", signalOrigin);
    let unauthenticated: Response | undefined;
    const startupDeadline = Date.now() + 3000;
    while (unauthenticated === undefined && Date.now() < startupDeadline) {
      try {
        unauthenticated = await fetch(activationURL, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ reservationId, workerFence }),
          signal: AbortSignal.timeout(500),
          tls,
        } as RequestInit & { tls: { ca: string } });
      } catch {
        await delay(50);
      }
    }
    if (unauthenticated === undefined)
      throw new Error("Built ingest worker failed its bounded startup check");
    expect(unauthenticated.status).toBe(401);

    const cookieRequest = await fetch(activationURL, {
      method: "POST",
      headers: {
        authorization: `Bearer ${workerCredential}`,
        cookie: "session=synthetic",
        "content-type": "application/json",
      },
      body: JSON.stringify({ reservationId, workerFence }),
      tls,
    } as RequestInit & { tls: { ca: string } });
    expect(cookieRequest.status).toBe(401);

    const wrongOrigin = new URL(activationURL);
    wrongOrigin.hostname = "127.0.0.1";
    const wrongOriginResponse = await fetch(wrongOrigin, {
      method: "POST",
      headers: {
        authorization: `Bearer ${workerCredential}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ reservationId, workerFence }),
      tls,
    } as RequestInit & { tls: { ca: string } });
    expect(wrongOriginResponse.status).toBe(401);
    expect(controlRpcCount).toBe(0);

    signalWorker.kill("SIGTERM");
    const signalExitCode = await Promise.race([
      signalWorker.exited,
      delay(2000).then(() => null),
    ]);
    signalShutdownVerified = signalExitCode !== null;
    expect(signalExitCode).toBe(0);

    expiryWorker = spawnWorker(
      expiryPort,
      expiryOrigin,
      expiryScratchDirectory,
    );
    const expiryURL = new URL("/internal/activate", expiryOrigin);
    let expiryStartup: Response | undefined;
    const expiryStartupDeadline = Date.now() + 2000;
    while (expiryStartup === undefined && Date.now() < expiryStartupDeadline) {
      try {
        expiryStartup = await fetch(expiryURL, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ reservationId, workerFence }),
          signal: AbortSignal.timeout(500),
          tls,
        } as RequestInit & { tls: { ca: string } });
      } catch {
        await delay(50);
      }
    }
    if (expiryStartup === undefined)
      throw new Error("Built expiry worker failed its bounded startup check");
    expect(expiryStartup.status).toBe(401);

    const activationResponse = await fetch(expiryURL, {
      method: "POST",
      headers: {
        authorization: `Bearer ${workerCredential}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ reservationId, workerFence }),
      tls,
    } as RequestInit & { tls: { ca: string } });
    expect(activationResponse.status).toBe(200);
    const activationReceipt = await activationResponse.json();
    expect(activationReceipt).toMatchObject({
      kind: "activated",
      resource,
      reservationId,
      tenantId,
      workerFence,
      reservationUntil,
    });
    expect(typeof activationReceipt.receiptId).toBe("string");
    expect(controlRpcCount).toBe(1);
    expect(observedControlRequest).toEqual({
      authorization: `Bearer ${workerCredential}`,
      body: { reservationId, workerFence },
      hasCookie: false,
      method: "POST",
      path: "/internal/ingest/activation",
    });

    const expiryExitCode = await Promise.race([
      expiryWorker.exited,
      delay(4000).then(() => null),
    ]);
    expiryShutdownVerified = expiryExitCode !== null;
    expect(expiryExitCode).toBe(0);

    const scratchPath = join(expiryScratchDirectory, "scratch.sqlite");
    const scratchDb = new Database(scratchPath, { readonly: true });
    try {
      expect(
        scratchDb
          .query<{ user_version: number }, []>("PRAGMA user_version")
          .get()?.user_version,
      ).toBe(4);
      expect(
        scratchDb
          .query<{ state: string }, []>(
            "SELECT state FROM scratch_reservation WHERE id=1",
          )
          .get()?.state,
      ).toBe("terminal");
    } finally {
      scratchDb.close();
    }

    await expect(
      fetch(expiryURL, {
        method: "POST",
        headers: {
          authorization: `Bearer ${workerCredential}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ reservationId, workerFence }),
        signal: AbortSignal.timeout(1000),
        tls,
      } as RequestInit & { tls: { ca: string } }),
    ).rejects.toThrow();
  } finally {
    if (!signalShutdownVerified) {
      signalWorker.kill("SIGTERM");
      const stopped = await Promise.race([
        signalWorker.exited.then(() => true),
        delay(3000).then(() => false),
      ]);
      if (!stopped) {
        signalWorker.kill("SIGKILL");
        await signalWorker.exited;
      }
    }
    if (expiryWorker !== undefined && !expiryShutdownVerified) {
      expiryWorker.kill("SIGTERM");
      const stopped = await Promise.race([
        expiryWorker.exited.then(() => true),
        delay(3000).then(() => false),
      ]);
      if (!stopped) {
        expiryWorker.kill("SIGKILL");
        await expiryWorker.exited;
      }
    }
    control.stop(true);
  }
});
