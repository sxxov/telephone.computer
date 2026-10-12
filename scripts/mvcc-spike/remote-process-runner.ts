import { type } from "arktype";
import { fileURLToPath } from "node:url";
import { JobToken } from "@server/common/jobs/kinds";
import { SafeNonnegativeRevision } from "@common/contracts/source";
import { ChatKey } from "@common/contracts/primitives";
import { RegisterDeviceResult } from "@common/contracts/http/devices";
import {
  AcquireUploadLockResult,
  RenewUploadLockResult,
  ReleaseUploadLockResult,
} from "@common/contracts/http/upload-locks";
import { MVCC_REMOTE_STAGE_TIMEOUT_MS } from "./limits";

const Count = SafeNonnegativeRevision;
const Lease = type({
  "+": "reject",
  id: JobToken,
  owner: JobToken,
  generation: Count,
  attempt: Count,
  expiresAt: Count,
  tenantId: JobToken.or("null"),
});
export type RemoteLease = typeof Lease.infer;
export type RemoteConnection = {
  engine: "libsql_remote" | "turso_mvcc_remote";
  url: string;
  authToken: string;
  queryTimeoutMs: number;
};

export const RemoteOperation = type({
  "+": "reject",
  kind: "'batch'",
  writer: Count,
  tenantId: JobToken,
  groupId: JobToken,
})
  .or({
    "+": "reject",
    kind: "'register'",
    userId: JobToken,
    sessionId: JobToken,
    installationId: JobToken,
  })
  .or({ "+": "reject", kind: "'benchmark'", writer: Count })
  .or({
    "+": "reject",
    kind: "'drain'",
    writer: Count,
  })
  .or({ "+": "reject", kind: "'claim'", owner: JobToken, migration: "boolean" })
  .or({
    "+": "reject",
    kind: "'complete'",
    lease: Lease,
    groupId: JobToken,
    usage: "boolean",
  })
  .or({
    "+": "reject",
    kind: "'lock'",
    method: "'acquire' | 'renew' | 'release'",
    userId: JobToken,
    sessionId: JobToken,
    deviceId: JobToken,
    chatKey: ChatKey,
    "generation?": Count,
  });
export type RemoteOperation = typeof RemoteOperation.infer;

export const RemoteResult = type({
  "+": "reject",
  kind: "'batch'",
  writes: Count,
})
  .or({
    "+": "reject",
    kind: "'benchmark'",
    leases: Lease.array(),
  })
  .or({
    "+": "reject",
    kind: "'drain'",
    leases: Lease.array(),
    maxLeased: Count,
  })
  .or({ "+": "reject", kind: "'claim'", lease: Lease.or("null") })
  .or({
    "+": "reject",
    kind: "'complete'",
    outcome: "'ok' | 'lost'",
  })
  .or(RegisterDeviceResult)
  .or(AcquireUploadLockResult)
  .or(RenewUploadLockResult)
  .or(ReleaseUploadLockResult);
export type RemoteResult = typeof RemoteResult.infer;

const Failure = type({
  "+": "reject",
  errorClass: "string",
  code: "string | number | null",
});
export const RemoteCommand = type({
  "+": "reject",
  kind: "'init'",
  id: Count,
  writer: Count,
  now: Count,
  engine: "'libsql_remote' | 'turso_mvcc_remote'",
  url: "string",
  authToken: "string",
  queryTimeoutMs: "number.integer > 0",
})
  .or({
    "+": "reject",
    kind: "'work'",
    id: Count,
    now: Count,
    operation: RemoteOperation,
  })
  .or({
    "+": "reject",
    kind: "'shutdown'",
    id: Count,
  });
export type RemoteCommand = typeof RemoteCommand.infer;
export const RemoteEvent = type({
  "+": "reject",
  event: "'ready'",
  id: Count,
  pid: Count,
})
  .or({
    "+": "reject",
    event: "'reply'",
    id: Count,
    result: RemoteResult,
    durationMs: "number >= 0",
    attempts: Count,
    conflicts: Count,
    requestedBackoffMs: "number >= 0",
  })
  .or({ "+": "reject", event: "'closed'", id: Count })
  .or({
    "+": "reject",
    event: "'failure'",
    id: Count,
    failures: Failure.array(),
  });
export type RemoteEvent = typeof RemoteEvent.infer;

async function drain(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader();
  let bytes = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      bytes += next.value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  return bytes;
}

class RemotePeer {
  readonly #child;
  readonly #pending = new Map<
    number,
    ReturnType<typeof Promise.withResolvers<RemoteEvent>>
  >();
  readonly #drained;
  #sequence = 0;
  #abandoned = false;
  #closed = false;
  #failure: Error | undefined;

  constructor() {
    this.#child = Bun.spawn(
      [
        process.execPath,
        "--no-env-file",
        fileURLToPath(new URL("./remote-process-worker.ts", import.meta.url)),
      ],
      {
        env: {},
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        ipc: (message: unknown) => this.#receive(message),
      },
    );
    this.#drained = Promise.allSettled([
      drain(this.#child.stdout),
      drain(this.#child.stderr),
    ]);
    void this.#child.exited.then((code) => {
      this.#failure = new Error(`Remote client process exited (${code})`);
      for (const pending of this.#pending.values())
        pending.reject(this.#failure);
      this.#pending.clear();
    });
  }

  #receive(message: unknown) {
    const event = RemoteEvent(message);
    if (event instanceof type.errors) {
      this.#rejectPending(new Error("Invalid remote client event"));
      this.kill();
      return;
    }
    const pending = this.#pending.get(event.id);
    if (pending === undefined) {
      this.#rejectPending(new Error("Unexpected remote client event"));
      this.kill();
      return;
    }
    this.#pending.delete(event.id);
    if (event.event === "failure") {
      const errors = event.failures.map((failure) =>
        Object.assign(new Error("Remote client operation failed"), {
          name: failure.errorClass,
          code: failure.code,
        }),
      );
      pending.reject(
        new AggregateError(errors, "Remote client operation failed", {
          cause: errors[0],
        }),
      );
    } else pending.resolve(event);
  }

  #rejectPending(error: r<Error>) {
    this.#failure = error;
    for (const pending of this.#pending.values()) pending.reject(error);
    this.#pending.clear();
  }

  async #send(
    command: r<
      | Omit<Extract<RemoteCommand, { kind: "init" }>, "id">
      | Omit<Extract<RemoteCommand, { kind: "work" }>, "id">
      | { kind: "shutdown" }
    >,
  ) {
    if (this.#failure !== undefined) throw this.#failure;
    const id = this.#sequence++;
    const waiting = Promise.withResolvers<RemoteEvent>();
    this.#pending.set(id, waiting);
    try {
      this.#child.send({ ...command, id });
    } catch (error) {
      this.#pending.delete(id);
      waiting.reject(error);
    }
    return waiting.promise;
  }

  async initialize(
    connection: r<RemoteConnection>,
    writer: number,
    now: number,
  ) {
    const event = await this.#send({
      kind: "init",
      writer,
      now,
      ...connection,
    });
    if (event.event !== "ready")
      throw new Error("Remote client did not initialize");
    return event.pid;
  }

  async request(operation: r<RemoteOperation>, now: number) {
    const event = await this.#send({ kind: "work", operation, now });
    if (event.event !== "reply")
      throw new Error("Remote client did not return a result");
    return event;
  }

  kill() {
    if (this.#child.exitCode === null) this.#child.kill("SIGKILL");
  }

  async abandon() {
    this.#abandoned = true;
    this.kill();
    return this.#finish();
  }

  async #finish() {
    const code = await this.#child.exited;
    const drained = await this.#drained;
    for (const reader of drained)
      if (reader.status === "rejected")
        throw new Error("Remote client output reader failed", {
          cause: reader.reason,
        });
    const stdout = drained[0];
    const stderr = drained[1];
    if (stdout.status !== "fulfilled" || stderr.status !== "fulfilled")
      throw new Error("Remote client readers did not finish");
    if (stdout.value !== 0 || stderr.value !== 0)
      throw new Error("Remote client produced unexpected output");
    if (this.#abandoned ? this.#child.signalCode !== "SIGKILL" : code !== 0)
      throw new Error(`Remote client exited unexpectedly (${code})`);
    return {
      pid: this.#child.pid,
      code,
      signal: this.#child.signalCode,
      stdoutBytes: stdout.value,
      stderrBytes: stderr.value,
    };
  }

  async close() {
    if (this.#closed) return this.#finish();
    this.#closed = true;
    try {
      if (!this.#abandoned && this.#child.exitCode === null)
        await this.#send({ kind: "shutdown" });
    } catch (error) {
      this.kill();
      await Promise.allSettled([this.#child.exited, this.#drained]);
      throw error;
    }
    return this.#finish();
  }
}

export type RemotePeers = readonly RemotePeer[];

export async function withRemoteProcesses<T>(
  connection: r<RemoteConnection>,
  writers: number,
  now: number,
  parentSignal: AbortSignal,
  work: r<(peers: RemotePeers, signal: AbortSignal) => Promise<T>>,
) {
  const peers: RemotePeer[] = [];
  const signal = AbortSignal.any([
    parentSignal,
    AbortSignal.timeout(MVCC_REMOTE_STAGE_TIMEOUT_MS),
  ]);
  const abort = () => {
    for (const peer of peers) peer.kill();
  };
  signal.addEventListener("abort", abort, { once: true });
  let workError: unknown;
  try {
    signal.throwIfAborted();
    for (let index = 0; index < writers; index++) peers.push(new RemotePeer());
    const initialized = await Promise.allSettled(
      peers.map((peer, writer) => peer.initialize(connection, writer, now)),
    );
    const failed = initialized.filter((item) => item.status === "rejected");
    if (failed.length !== 0)
      throw new AggregateError(
        failed.map((item) => item.reason),
        "Hosted client initialization failed",
        { cause: failed[0]!.reason },
      );
    const pids = initialized.flatMap((item) =>
      item.status === "fulfilled" ? [item.value] : [],
    );
    if (new Set(pids).size !== writers)
      throw new Error("Hosted clients are not distinct native processes");
    const observations = await work(peers, signal);
    const exits = await Promise.allSettled(peers.map((peer) => peer.close()));
    const failedExits = exits.filter((item) => item.status === "rejected");
    if (failedExits.length !== 0)
      throw new AggregateError(
        failedExits.map((item) => item.reason),
        "Hosted client cleanup failed",
        { cause: failedExits[0]!.reason },
      );
    return {
      observations,
      pids,
      exits: exits.flatMap((item) =>
        item.status === "fulfilled" ? [item.value] : [],
      ),
      topology: "independent_processes_hosted_database",
    };
  } catch (error) {
    workError = error;
    throw error;
  } finally {
    const closed = await Promise.allSettled(peers.map((peer) => peer.close()));
    signal.removeEventListener("abort", abort);
    const failed = closed.filter((item) => item.status === "rejected");
    if (failed.length !== 0)
      throw new AggregateError(
        [
          ...(workError === undefined ? [] : [workError]),
          ...failed.map((item) => item.reason),
        ],
        "Hosted client cleanup failed",
        { cause: workError ?? failed[0]!.reason },
      );
  }
}
