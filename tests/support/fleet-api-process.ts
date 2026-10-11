import { type } from "arktype";
import { fileURLToPath } from "node:url";
import { readLines } from "./api-process";
import { AUTH_TEST_ENV } from "./auth-harness-env";

const FleetEvent = type({
  event: "string",
  "tenantId?": "string",
  "phase?": "string",
  "state?": "string",
  "kind?": "string",
  "port?": "number",
  "count?": "number",
  "jobId?": "string",
});
export type FleetEvent = typeof FleetEvent.infer;

function observeFleetApi(stream: ReadableStream<Uint8Array>) {
  const events: FleetEvent[] = [];
  const changed = new EventTarget();
  const ready = Promise.withResolvers<{
    publicPort: number;
    privatePort: number;
  }>();
  const lines: string[] = [];
  let publicPort: number | undefined;
  let privatePort: number | undefined;
  let running = false;
  const output = readLines(stream, (line) => {
    lines.push(line);
    const event = FleetEvent.assert(JSON.parse(line));
    events.push(event);
    if (event.event === "api.listening" && event.kind === "public")
      publicPort = event.port;
    if (event.event === "api.listening" && event.kind === "private")
      privatePort = event.port;
    if (event.event === "fleet.test_ready") running = true;
    if (running && publicPort !== undefined && privatePort !== undefined)
      ready.resolve({ publicPort, privatePort });
    changed.dispatchEvent(new Event("changed"));
  });
  return {
    events,
    changed,
    ready: ready.promise,
    output,
    lines,
    finish: (exit: r<{ code: number; stderr: string; stdout: string }>) =>
      ready.reject(
        new Error(
          `Fleet API exited (${exit.code}): ${exit.stderr}${exit.stdout}`,
        ),
      ),
    fail: (error: unknown) => ready.reject(error),
  };
}

export function spawnFleetApi(
  options: r<{
    url: string;
    root: string;
    count: number;
    now: number;
    hold: boolean;
    seed: number;
  }>,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const child = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      fileURLToPath(new URL("./api-harness.ts", import.meta.url)),
      "fleet",
      JSON.stringify({
        count: options.count,
        now: options.now,
        hold: options.hold,
        seed: options.seed,
      }),
    ],
    {
      cwd: fileURLToPath(new URL("../../", import.meta.url)),
      env: {
        ...AUTH_TEST_ENV,
        PORT: "0",
        PRIVATE_PORT: "0",
        MIN_APP_VERSION: "1.2.3",
        SHUTDOWN_GRACE_MS: "2000",
        CONTROL_DB_URL: options.url,
        TENANT_DB_FILE_ROOT: options.root,
      },
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const observed = observeFleetApi(child.stdout);
  const abort = () => {
    if (child.exitCode === null) child.kill("SIGKILL");
  };
  signal.addEventListener("abort", abort, { once: true });
  const exited = Promise.all([
    child.exited,
    observed.output,
    new Response(child.stderr).text(),
  ])
    .then(([code, , stderr]) => ({
      code,
      stderr,
      stdout: observed.lines.join("\n"),
    }))
    .finally(() => {
      signal.removeEventListener("abort", abort);
    });
  void exited.then(observed.finish, observed.fail);
  return {
    child,
    get events(): readonly FleetEvent[] {
      return observed.events;
    },
    changed: observed.changed,
    ready: observed.ready,
    exited,
    command: (
      command: "release_canary" | "release_remainder" | "tick",
      now?: number,
    ) =>
      child.stdin.write(
        `${JSON.stringify({ command, ...(now === undefined ? {} : { now }) })}\n`,
      ),
  };
}

export function waitForFleetEvents(
  processes: readonly ReturnType<typeof spawnFleetApi>[],
  matches: r<(events: readonly FleetEvent[]) => boolean>,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const result = Promise.withResolvers<void>();
  let settled = false;
  const check = () => {
    if (!matches(processes.flatMap((process) => process.events))) return;
    settled = true;
    result.resolve();
  };
  const abort = () => result.reject(signal.reason);
  for (const process of processes) {
    process.changed.addEventListener("changed", check);
    void process.exited.then(
      (exit) => {
        if (!settled)
          result.reject(
            new Error(
              `Fleet API exited (${exit.code}): ${exit.stderr}${exit.stdout}`,
            ),
          );
      },
      (error: unknown) => {
        if (!settled) result.reject(error);
      },
    );
  }
  signal.addEventListener("abort", abort, { once: true });
  check();
  return result.promise.finally(() => {
    settled = true;
    signal.removeEventListener("abort", abort);
    for (const process of processes)
      process.changed.removeEventListener("changed", check);
  });
}
