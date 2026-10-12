import { type } from "arktype";
import { fileURLToPath } from "node:url";
import { readLines } from "./api-process";
import { AUTH_TEST_ENV } from "./auth-harness-env";
import type { MachineApiOptions } from "./machine-api-harness";

const ApiEvent = type({
  event: "string",
  "machineId?": "string",
  "jobId?": "string",
  "kind?": "string",
  "count?": "number",
  "code?": "string",
  "level?": "string",
});
export type ApiEvent = typeof ApiEvent.infer;

/** Spawns one API replica running the machine manager over local machines. */
export function spawnMachineApi(
  options: r<MachineApiOptions & { url: string; tenantRoot: string }>,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const { url, tenantRoot, ...input } = options;
  const child = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      fileURLToPath(new URL("./api-harness.ts", import.meta.url)),
      "machines",
      JSON.stringify(input),
    ],
    {
      cwd: fileURLToPath(new URL("../../", import.meta.url)),
      env: {
        ...AUTH_TEST_ENV,
        PORT: "0",
        PRIVATE_PORT: "0",
        MIN_APP_VERSION: "1.2.3",
        SHUTDOWN_GRACE_MS: "2000",
        CONTROL_DB_URL: url,
        TENANT_DB_FILE_ROOT: tenantRoot,
      },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const events: ApiEvent[] = [];
  const lines: string[] = [];
  const changed = new EventTarget();
  const ready = Promise.withResolvers<void>();
  const output = readLines(child.stdout, (line) => {
    lines.push(line);
    const event = ApiEvent.assert(JSON.parse(line));
    events.push(event);
    if (event.event === "machines.test_ready") ready.resolve();
    changed.dispatchEvent(new Event("changed"));
  });
  const abort = () => {
    if (child.exitCode === null) child.kill("SIGKILL");
  };
  signal.addEventListener("abort", abort, { once: true });
  const exited = Promise.all([
    child.exited,
    output,
    new Response(child.stderr).text(),
  ])
    .then(([code, , stderr]) => ({ code, stderr, stdout: lines.join("\n") }))
    .finally(() => signal.removeEventListener("abort", abort));
  void exited.then(
    (exit) =>
      ready.reject(
        new Error(
          `Machine API exited (${exit.code}): ${exit.stderr}${exit.stdout}`,
        ),
      ),
    (error: unknown) => ready.reject(error),
  );
  return { child, events, lines, changed, ready: ready.promise, exited };
}
