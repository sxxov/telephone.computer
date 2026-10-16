import { Database } from "bun:sqlite";
import { appendFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { readStackInfo, stopPaidProcesses } from "./owner-run/processes";
import {
  costLine,
  DEFAULT_STOP_USD,
  DEFAULT_WARN_USD,
  formatUsd,
  MAX_FAILED_READS,
  SPEND_LOG_MS,
  SPEND_POLL_MS,
  spendLimits,
  spendStep,
  spentMicros,
  type SpendState,
} from "./owner-run/spend";

// The spend guard for the owner's real-WhatsApp run (plan064 UI-10 part 2): the owner approved up to US$10 of
// OpenAI spend. Started by scripts/owner-run-stack.ts (or by hand):
//   bun --no-env-file scripts/spend-guard.ts --root <stack root> [--warn-usd 8] [--stop-usd 10] [--poll-s 30]
// Every poll it sums the control DB's usage_ledger (read-only; the API records a window's usage when it commits),
// writes a cost line to <root>/spend.log once a minute, warns at the warning level, and at the cap stops the API
// and the worker machines, so nothing makes a paid call again; the relay and the tunnel stay up. If the ledger
// cannot be read ten polls in a row it stops them too, rather than run without a cap.

const usage =
  "Usage: bun scripts/spend-guard.ts --root <stack root> [--warn-usd <usd>] [--stop-usd <usd>] [--poll-s <seconds>]";

function options() {
  const { values } = parseArgs({
    options: {
      root: { type: "string" },
      "warn-usd": { type: "string", default: String(DEFAULT_WARN_USD) },
      "stop-usd": { type: "string", default: String(DEFAULT_STOP_USD) },
      "poll-s": { type: "string", default: String(SPEND_POLL_MS / 1000) },
    },
  });
  const limits = spendLimits(values["warn-usd"], values["stop-usd"]);
  const pollMs = Number(values["poll-s"]) * 1000;
  if (values.root === undefined || !(pollMs > 0)) throw new Error(usage);
  if (limits.kind === "invalid") throw new Error(`${limits.message}. ${usage}`);
  return { root: resolve(values.root), limits: limits.limits, pollMs };
}

function isSqliteError(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    typeof error.code === "string" &&
    error.code.startsWith("SQLITE_")
  );
}

const settings = options();
const logPath = join(settings.root, "spend.log");
function emit(line: string) {
  appendFileSync(logPath, `${line}\n`);
  console.log(line);
}

const controlPath = join(settings.root, "control.db");
while (!existsSync(controlPath)) await Bun.sleep(1000);
const control = new Database(controlPath, { readonly: true });
control.run("PRAGMA busy_timeout = 5000");

const stopped = Promise.withResolvers<void>();
process.once("SIGINT", () => stopped.resolve());
process.once("SIGTERM", () => stopped.resolve());

/** Stops the paid processes; false when the stack has not recorded them, so the next poll tries again. */
async function stopPaid(reason: string, spent: number): Promise<boolean> {
  const info = readStackInfo(settings.root);
  if (info === undefined) {
    emit(
      JSON.stringify({ event: "spend.stop_failed", reason: "no stack.json" }),
    );
    return false;
  }
  const summary = await stopPaidProcesses(info);
  emit(
    JSON.stringify({
      event: "spend.stopped",
      reason,
      spentUsd: formatUsd(spent),
      ...summary,
    }),
  );
  return true;
}

const guard = {
  state: "ok" as SpendState,
  failedReads: 0,
  spent: 0,
  costLoggedAt: 0,
};

/** Reads the ledger; false when it could not be read this time. */
function read(): boolean {
  try {
    guard.spent = spentMicros(control);
    guard.failedReads = 0;
    return true;
  } catch (error) {
    if (!isSqliteError(error)) throw error;
    guard.failedReads++;
    emit(
      JSON.stringify({
        event: "spend.read_failed",
        failedReads: guard.failedReads,
      }),
    );
    return false;
  }
}

async function poll() {
  if (!read()) {
    if (
      guard.failedReads >= MAX_FAILED_READS &&
      guard.state !== "stopped" &&
      (await stopPaid("the ledger cannot be read", guard.spent))
    )
      guard.state = "stopped";
    return;
  }
  const step = spendStep(guard.spent, guard.state, settings.limits);
  if (step.warn)
    emit(
      JSON.stringify({
        event: "spend.warn",
        spentUsd: formatUsd(guard.spent),
        stopUsd: formatUsd(settings.limits.stopMicros),
      }),
    );
  if (!step.stop) guard.state = step.state;
  else {
    emit(
      JSON.stringify({
        event: "spend.cap_reached",
        spentUsd: formatUsd(guard.spent),
      }),
    );
    if (await stopPaid("the cap was reached", guard.spent))
      guard.state = "stopped";
  }
  const now = Date.now();
  if (now - guard.costLoggedAt >= SPEND_LOG_MS) {
    emit(costLine(new Date(now), guard.spent, guard.state, settings.limits));
    guard.costLoggedAt = now;
  }
}

emit(
  JSON.stringify({
    event: "spend.guard_started",
    warnUsd: formatUsd(settings.limits.warnMicros),
    stopUsd: formatUsd(settings.limits.stopMicros),
    pollSeconds: settings.pollMs / 1000,
  }),
);
let running = true;
while (running) {
  await poll();
  running = await Promise.race([
    Bun.sleep(settings.pollMs).then(() => true),
    stopped.promise.then(() => false),
  ]);
}
control.close();
emit(JSON.stringify({ event: "spend.guard_stopped" }));
