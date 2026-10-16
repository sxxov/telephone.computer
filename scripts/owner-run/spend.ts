import type { Database } from "bun:sqlite";

// The owner-run spend cap (plan064 UI-10 part 2): the owner approved up to US$10 of OpenAI spend for the
// real-WhatsApp run (ledger, 2026-10-17). The guard (scripts/spend-guard.ts) sums the API's recorded cost every
// poll, warns before the cap and stops the stack's paid processes at it.

const MICROS_PER_USD = 1_000_000;
/** The owner's cap, and the level that warns before it. */
export const DEFAULT_WARN_USD = 8;
export const DEFAULT_STOP_USD = 10;
/** How often the ledger is read: a window's usage is recorded when it commits, so a finer poll sees nothing new. */
export const SPEND_POLL_MS = 30_000;
/** How often a cost line is written to the spend log. */
export const SPEND_LOG_MS = 60_000;
/** Reads that fail in a row before the guard stops the paid processes rather than run without a cap. */
export const MAX_FAILED_READS = 10;

type SpendLimits = { warnMicros: number; stopMicros: number };
export type SpendState = "ok" | "warned" | "stopped";
type SpendStep = {
  state: SpendState;
  /** True on the poll that first reaches the warning level. */
  warn: boolean;
  /** True on the poll that first reaches the cap: stop the paid processes. */
  stop: boolean;
};

/** US dollars to whole micro-dollars (the ledger's unit); null when the text is not a positive number. */
function usdToMicros(text: string): number | null {
  if (!/^\d+(\.\d{1,6})?$/.test(text)) return null;
  const micros = Math.round(Number(text) * MICROS_PER_USD);
  return Number.isSafeInteger(micros) && micros > 0 ? micros : null;
}

export function formatUsd(micros: number): string {
  return (micros / MICROS_PER_USD).toFixed(4);
}

/** The warning and stop levels in micro-dollars, or the reason the flags are wrong. */
export function spendLimits(
  warnUsd: string,
  stopUsd: string,
): { kind: "ok"; limits: SpendLimits } | { kind: "invalid"; message: string } {
  const warnMicros = usdToMicros(warnUsd);
  const stopMicros = usdToMicros(stopUsd);
  if (warnMicros === null || stopMicros === null)
    return {
      kind: "invalid",
      message: "--warn-usd and --stop-usd are positive dollar amounts",
    };
  if (warnMicros >= stopMicros)
    return {
      kind: "invalid",
      message: "--warn-usd must be lower than --stop-usd",
    };
  return { kind: "ok", limits: { warnMicros, stopMicros } };
}

/**
 * The API's recorded OpenAI cost, in micro-dollars: every `usage_ledger` row's cost, plus the reserved cost of
 * a row whose usage is unknown, because that call may have been billed (the history status counts it the same
 * way, queries/history-status.ts). Reads one snapshot and writes nothing.
 */
export function spentMicros(control: Database): number {
  const row = control
    .query(
      `SELECT COALESCE(SUM(COALESCE(cost_micros, 0)
        + CASE WHEN usage_known = 0 THEN reserved_cost_micros ELSE 0 END), 0) AS micros
      FROM usage_ledger`,
    )
    .get() as { micros: number } | null;
  return row?.micros ?? 0;
}

/**
 * What one poll does, given what it read and where the guard stood. A level is acted on once: the guard keeps
 * logging after it stops the stack, and never stops it twice.
 */
export function spendStep(
  spent: number,
  state: SpendState,
  limits: r<SpendLimits>,
): SpendStep {
  if (state === "stopped") return { state, warn: false, stop: false };
  if (spent >= limits.stopMicros)
    return { state: "stopped", warn: false, stop: true };
  if (state === "ok" && spent >= limits.warnMicros)
    return { state: "warned", warn: true, stop: false };
  return { state, warn: false, stop: false };
}

/** One line of the spend log: the cost so far against both levels. */
export function costLine(
  at: Date,
  spent: number,
  state: SpendState,
  limits: r<SpendLimits>,
): string {
  return JSON.stringify({
    event: "spend.cost",
    at: at.toISOString(),
    spentUsd: formatUsd(spent),
    warnUsd: formatUsd(limits.warnMicros),
    stopUsd: formatUsd(limits.stopMicros),
    state,
  });
}
