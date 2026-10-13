import { type } from "arktype";
import { fileURLToPath } from "node:url";
import { readLines } from "./api-process";
import { AUTH_TEST_ENV } from "./auth-harness-env";
import type { CommitApiOptions } from "./commit-api-harness";

// Replica and worker lines share the pipe (local machines inherit stdout).
const Line = type({
  event: "string",
  "service?": "string",
  "level?": "string",
  "kind?": "string",
  "state?": "string",
  "port?": "number",
  "count?": "number",
});
export type ReplicaLine = typeof Line.infer;

/** Parses one output line; a line that is not JSON is kept raw. */
function parseLine(text: string, raw: wr<string[]>): ReplicaLine | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    raw.push(text);
    return undefined;
  }
  return Line.assert(parsed);
}

function spawnReplica(
  options: r<CommitApiOptions & { controlDbUrl: string; tenantRoot: string }>,
) {
  const { controlDbUrl, tenantRoot, ...input } = options;
  return Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      fileURLToPath(new URL("./api-harness.ts", import.meta.url)),
      "commits",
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
        CONTROL_DB_URL: controlDbUrl,
        TENANT_DB_FILE_ROOT: tenantRoot,
      },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    },
  );
}

/** One API replica process of the commit harness; `onPaused` fires when its seeded commit paused. */
export function spawnCommitApi(
  options: r<CommitApiOptions & { controlDbUrl: string; tenantRoot: string }>,
  onPaused: () => void,
) {
  const child = spawnReplica(options);
  const lines: ReplicaLine[] = [];
  const raw: string[] = [];
  const changed = new EventTarget();
  const ready = Promise.withResolvers<number>();
  let privatePort: number | undefined;
  const output = readLines(child.stdout, (text) => {
    const line = parseLine(text, raw);
    if (line === undefined) return;
    lines.push(line);
    if (line.service === "api" || line.service === undefined) {
      if (line.event === "api.listening" && line.kind === "private")
        privatePort = line.port;
      if (line.event === "commits.ready" && privatePort !== undefined)
        ready.resolve(privatePort);
      if (line.event === "commits.paused") onPaused();
    }
    changed.dispatchEvent(new Event("changed"));
  }).then(
    () => undefined,
    (error: unknown) => {
      raw.push(String(error));
    },
  );
  // Workers inherit the replica's pipes, so they stay open after it dies: read stderr as it comes.
  const stderr: string[] = [];
  void readLines(child.stderr, (line) => stderr.push(line)).then(
    () => undefined,
    (error: unknown) => stderr.push(String(error)),
  );
  const exited = child.exited.then((code) => ({
    code,
    stderr: stderr.slice(-20).join("\n"),
  }));
  void exited.then((exit) =>
    ready.reject(new Error(`Commit API exited (${exit.code}): ${exit.stderr}`)),
  );
  return {
    child,
    lines,
    /** Output lines that were not JSON, kept for a failure's diagnosis. */
    raw,
    changed,
    ready: ready.promise,
    exited,
    output,
    get alive() {
      return child.exitCode === null && child.signalCode === null;
    },
  };
}
export type CommitReplica = ReturnType<typeof spawnCommitApi>;
