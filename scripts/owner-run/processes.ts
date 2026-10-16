import { Database } from "bun:sqlite";
import { type } from "arktype";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// What the owner-run stack (scripts/owner-run-stack.ts) tells the spend guard and the operator about the
// processes it started, in `<root>/stack.json`, and the one way paid processes are stopped.

export const StackInfo = type({
  stackPid: "number.integer > 0",
  apiPid: "number.integer > 0",
  relayPid: "number.integer > 0",
  tunnelPid: "number.integer > 0",
  "guardPid?": "number.integer > 0",
  /** The worker machines' root: its registry lists the worker processes the API booted. */
  machinesRoot: "string > 0",
  /** The worker entrypoint's absolute path, which every worker process's command line contains. */
  workerEntrypoint: "string > 0",
  controlUrl: "string > 0",
  relayUrl: "string > 0",
  relayOrigin: "string > 0",
  startedAt: "string > 0",
});
export type StackInfo = typeof StackInfo.infer;

/** The API's entrypoint as its command line names it (the stack runs it from the repository root). */
const API_COMMAND_MARKER = "packages/server/api/src/main.ts";
const API_STOP_GRACE_MS = 8_000;
const EXIT_POLL_MS = 100;
const WORKER_PASSES = 3;
const WORKER_PASS_GAP_MS = 300;

const stackInfoPath = (root: string) => join(root, "stack.json");

export function writeStackInfo(root: string, info: r<StackInfo>) {
  writeFileSync(stackInfoPath(root), `${JSON.stringify(info, null, 2)}\n`);
}

/** The stack's recorded processes, or undefined when the stack has not written them yet. */
export function readStackInfo(root: string): StackInfo | undefined {
  const path = stackInfoPath(root);
  if (!existsSync(path)) return undefined;
  return StackInfo.assert(JSON.parse(readFileSync(path, "utf8")));
}

/** A process's command line, or undefined when no such process exists. */
function commandOf(pid: number): string | undefined {
  const ps = Bun.spawnSync(["ps", "-p", String(pid), "-o", "command="]);
  if (ps.exitCode !== 0) return undefined;
  const command = ps.stdout.toString().trim();
  return command === "" ? undefined : command;
}

function errno(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === code
  );
}

/** Signals a process only while its command line still names what it was started as: a recycled pid is left alone. */
function signalIfRunning(
  pid: number,
  marker: string,
  signal: "SIGTERM" | "SIGKILL",
): boolean {
  if (!commandOf(pid)?.includes(marker)) return false;
  try {
    process.kill(pid, signal);
  } catch (error) {
    if (errno(error, "ESRCH")) return false;
    throw error;
  }
  return true;
}

/** The worker processes the API's local machines have started and not stopped. */
function workerPids(machinesRoot: string): number[] {
  const path = join(machinesRoot, "registry", "registry.sqlite");
  if (!existsSync(path)) return [];
  const registry = new Database(path, { readonly: true });
  try {
    registry.run("PRAGMA busy_timeout = 5000");
    const rows = registry
      .query(
        "SELECT pid FROM machines WHERE state = 'started' AND pid IS NOT NULL",
      )
      .all() as { pid: number }[];
    return rows.map((row) => row.pid);
  } finally {
    registry.close();
  }
}

type StopSummary = { apiStopped: boolean; workersKilled: number };

/**
 * Stops everything that can call a paid service: the API (it embeds memories and searches) and the worker
 * machines (they extract, rank and suggest). The relay and the tunnel make no paid calls and stay up.
 */
export async function stopPaidProcesses(
  info: r<Pick<StackInfo, "apiPid" | "machinesRoot" | "workerEntrypoint">>,
): Promise<StopSummary> {
  const apiStopped = signalIfRunning(
    info.apiPid,
    API_COMMAND_MARKER,
    "SIGTERM",
  );
  for (
    let waited = 0;
    waited < API_STOP_GRACE_MS &&
    commandOf(info.apiPid)?.includes(API_COMMAND_MARKER);
    waited += EXIT_POLL_MS
  )
    await Bun.sleep(EXIT_POLL_MS);
  signalIfRunning(info.apiPid, API_COMMAND_MARKER, "SIGKILL");
  // A worker the API booted while it was shutting down shows in the registry on the next pass.
  let workersKilled = 0;
  for (let pass = 0; pass < WORKER_PASSES; pass++) {
    const killed = workerPids(info.machinesRoot).filter((pid) =>
      signalIfRunning(pid, info.workerEntrypoint, "SIGKILL"),
    ).length;
    workersKilled += killed;
    if (killed === 0) break;
    await Bun.sleep(WORKER_PASS_GAP_MS);
  }
  return { apiStopped, workersKilled };
}
