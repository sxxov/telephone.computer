import { type } from "arktype";
import { fileURLToPath } from "node:url";
import { readLines } from "./api-process";

const Claimed = type({
  event: "'job.process_claimed'",
  jobId: "string",
  owner: "string",
  leaseGeneration: "number.integer",
  startedAt: "number.integer",
  expiresAt: "number.integer",
});
const ProcessEvent = type({ event: "'job.process_ready'" })
  .or(Claimed)
  .or({
    event: "'job.process_completed'",
    jobId: "string",
    owner: "string",
    leaseGeneration: "number.integer",
  })
  .or({ event: "'job.process_failed'" })
  .or({ event: "'job.process_finished'", count: "number.integer" });
const EventHeader = type({ event: "string" });

function observeClaimerOutput(stream: ReadableStream<Uint8Array>) {
  const ready = Promise.withResolvers<void>();
  const events: (typeof ProcessEvent.infer)[] = [];
  const lines: string[] = [];
  let firstClaim: typeof Claimed.infer | undefined;
  let pendingClaim:
    ReturnType<typeof Promise.withResolvers<typeof Claimed.infer>> | undefined;
  let exitError: Error | undefined;
  const output = readLines(stream, (line) => {
    lines.push(line);
    const decoded: unknown = JSON.parse(line);
    const header = EventHeader.assert(decoded);
    if (!header.event.startsWith("job.process_")) return;
    const event = ProcessEvent.assert(decoded);
    events.push(event);
    if (event.event === "job.process_ready") ready.resolve();
    if (event.event === "job.process_claimed" && firstClaim === undefined) {
      firstClaim = event;
      pendingClaim?.resolve(event);
    }
  });
  return {
    events,
    lines,
    output,
    ready: ready.promise,
    failed: (error: unknown) => {
      exitError =
        error instanceof Error
          ? error
          : new Error("Claimer output failed", { cause: error });
      ready.reject(exitError);
      pendingClaim?.reject(exitError);
    },
    waitForClaim: () => {
      if (firstClaim !== undefined) return Promise.resolve(firstClaim);
      if (exitError !== undefined) return Promise.reject(exitError);
      pendingClaim ??= Promise.withResolvers<typeof Claimed.infer>();
      return pendingClaim.promise;
    },
  };
}

export function spawnJobClaimer(
  url: string,
  owner: string,
  mode: "drain" | "hold",
  now: number,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const child = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      fileURLToPath(new URL("./job-claimer.ts", import.meta.url)),
      url,
      owner,
      mode,
      String(now),
    ],
    {
      cwd: fileURLToPath(new URL("../../", import.meta.url)),
      env: {},
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const stop = () => {
    if (child.exitCode === null) child.kill("SIGKILL");
  };
  signal.addEventListener("abort", stop, { once: true });
  if (signal.aborted) stop();
  const observed = observeClaimerOutput(child.stdout);
  const exited = Promise.all([
    child.exited,
    observed.output,
    new Response(child.stderr).text(),
  ]).then(([code, , stderr]) => ({
    code,
    stderr,
    stdout: observed.lines.join("\n"),
  }));
  void exited.then(
    (result) => {
      signal.removeEventListener("abort", stop);
      observed.failed(
        new Error(
          `Claimer exited (${result.code}): ${result.stderr}${result.stdout}`,
        ),
      );
    },
    (error: unknown) => {
      signal.removeEventListener("abort", stop);
      observed.failed(error);
    },
  );
  return {
    child,
    events: observed.events,
    ready: observed.ready,
    exited,
    waitForClaim: observed.waitForClaim,
  };
}
