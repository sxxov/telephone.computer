import { type } from "arktype";
import { fileURLToPath } from "node:url";
import { createLogger } from "@server/common/platform/logger";
import { createManualClock } from "../../tests/support/clock";
import { openTursoControlDb } from "./turso-client";
import { describeError, SpikeError } from "./report";
import {
  MVCC_BATCHES_PER_PROCESS,
  MVCC_BUSY_TIMEOUT_MS,
  MVCC_CLOCK_START_MS,
  MVCC_PROCESS_COUNT,
  MVCC_PROBE_TIMEOUT_MS,
} from "./limits";

export const ProbeEvent = type({
  "+": "reject",
  event: "'ready'",
  writer: "number.integer >= 0",
  pid: "number.integer > 0",
})
  .or({
    "+": "reject",
    event: "'complete'",
    writer: "number.integer >= 0",
    count: "number.integer >= 0",
  })
  .or({
    "+": "reject",
    event: "'failure'",
    writer: "number.integer >= 0",
    count: "number.integer >= 0",
    error: SpikeError,
  });
export type ProbeEvent = typeof ProbeEvent.infer;
export type ProbeInput = { url: string; tenantId: string; groupId: string };

function launch(input: r<ProbeInput>, writer: number) {
  const ready = Promise.withResolvers<void>();
  let result:
    Extract<ProbeEvent, { event: "complete" | "failure" }> | undefined;
  const child = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      fileURLToPath(new URL("./process-worker.ts", import.meta.url)),
      input.url,
      input.tenantId,
      input.groupId,
      String(writer),
    ],
    {
      env: {},
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      ipc: (message: unknown) => {
        const event = ProbeEvent.assert(message);
        if (event.writer !== writer)
          throw new Error("Native probe returned another writer's metadata");
        if (event.event === "ready") ready.resolve();
        else {
          result = event;
          if (event.event === "failure")
            ready.reject(new Error("Native probe connection failed"));
        }
      },
    },
  );
  const stdout = new Response(child.stdout).text();
  const stderr = new Response(child.stderr).text();
  const drained = Promise.allSettled([stdout, stderr]);
  void child.exited.then((code) =>
    ready.reject(new Error(`Native probe exited before readiness (${code})`)),
  );
  return {
    child,
    ready: ready.promise,
    finish: async () => {
      const code = await child.exited;
      const readers = await drained;
      for (const reader of readers)
        if (reader.status === "rejected")
          throw new Error("Native probe reader failed", {
            cause: reader.reason,
          });
      const out = readers[0];
      const err = readers[1];
      if (out.status !== "fulfilled" || err.status !== "fulfilled")
        throw new Error("Native probe output was not drained");
      return {
        writer,
        pid: child.pid,
        code,
        signalCode: child.signalCode,
        stdout: out.value,
        stderr: err.value,
        result: result ?? null,
      };
    },
  };
}

async function readState(input: r<ProbeInput>) {
  const logger = createLogger({
    service: "test",
    strict: true,
    sink: () => {},
  });
  const control = await openTursoControlDb(
    {
      path: fileURLToPath(input.url),
      transactionMode: "concurrent",
      busyTimeoutMs: MVCC_BUSY_TIMEOUT_MS,
      logger,
    },
    createManualClock(MVCC_CLOCK_START_MS),
  );
  try {
    const group = await control.db
      .selectFrom("groups")
      .select("access_epoch")
      .where("id", "=", input.groupId)
      .executeTakeFirstOrThrow();
    const grants = await control.db
      .selectFrom("pilot_grants")
      .select("id")
      .where("tenant_id", "=", input.tenantId)
      .where("id", "like", "native-probe-%")
      .execute();
    return { counter: group.access_epoch, rows: grants.length };
  } finally {
    await control.close();
  }
}

async function verifyProbeState(
  input: r<ProbeInput>,
  initial: r<{ counter: number; rows: number }>,
  committed: number,
) {
  try {
    const final = await readState(input);
    const verified =
      final.counter - initial.counter === committed &&
      final.rows - initial.rows === committed;
    return { final, verified, error: null };
  } catch (error) {
    return { final: null, verified: false, error: describeError(error) };
  }
}

export async function probeMvccProcesses(
  input: r<ProbeInput>,
  parentSignal: AbortSignal,
) {
  const initial = await readState(input);
  const signal = AbortSignal.any([
    parentSignal,
    AbortSignal.timeout(MVCC_PROBE_TIMEOUT_MS),
  ]);
  const workers: ReturnType<typeof launch>[] = [];
  const failures: ReturnType<typeof describeError>[] = [];
  const started = performance.now();
  const kill = () => {
    for (const worker of workers)
      if (worker.child.exitCode === null) worker.child.kill("SIGKILL");
  };
  signal.addEventListener("abort", kill, { once: true });
  try {
    signal.throwIfAborted();
    for (let writer = 0; writer < MVCC_PROCESS_COUNT; writer++)
      workers.push(launch(input, writer));
    const ready = await Promise.allSettled(
      workers.map((worker) => worker.ready),
    );
    for (const [index, state] of ready.entries()) {
      if (
        state.status === "fulfilled" &&
        workers[index]!.child.exitCode === null
      )
        workers[index]!.child.send({ kind: "start" });
    }
    const finished = await Promise.allSettled(
      workers.map((worker) => worker.finish()),
    );
    const exits = finished.flatMap((item) => {
      if (item.status === "fulfilled") return [item.value];
      failures.push(describeError(item.reason));
      return [];
    });
    const committed = exits.reduce(
      (total, exit) => total + (exit.result?.count ?? 0),
      0,
    );
    for (const exit of exits)
      if (exit.result?.event === "failure") failures.push(exit.result.error);
    const verification = await verifyProbeState(input, initial, committed);
    if (verification.error !== null) failures.push(verification.error);
    const completed = [
      !signal.aborted,
      verification.verified,
      failures.length === 0,
      exits.length === MVCC_PROCESS_COUNT,
      committed === MVCC_PROCESS_COUNT * MVCC_BATCHES_PER_PROCESS,
      exits.every(
        (exit) =>
          exit.code === 0 &&
          exit.stderr === "" &&
          exit.result?.event === "complete",
      ),
    ].every(Boolean);
    return {
      status: signal.aborted ? "timed_out" : completed ? "completed" : "failed",
      processes: workers.length,
      committed,
      initial,
      final: verification.final,
      verified: verification.verified,
      durationMs: performance.now() - started,
      failures,
      exits,
    };
  } finally {
    signal.removeEventListener("abort", kill);
    kill();
    await Promise.allSettled(workers.map((worker) => worker.finish()));
  }
}
