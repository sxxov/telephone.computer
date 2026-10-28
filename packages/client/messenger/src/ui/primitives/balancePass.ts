import { SETTLED_TEXTS_MAX } from "../../limits";
import {
  BALANCE_RETRY,
  balanceNeed,
  balanceWidth,
  evener,
  orphaned,
  tieVerdict,
  type SetLine,
} from "../../lib/tie";

/**
 * What a prose text's tie came to for one window width, text size and words:
 * dropped, being tried without, or kept after all. `seen` is the lines the
 * tied text was set in, so a report of those same lines, which a platform may
 * send again after the text is drawn without the tie, is not taken for the
 * lines of the text without it.
 */
export type TieState = {
  key: string;
  mode: "plain" | "tryPlain" | "tied";
  seen: string;
};

/**
 * The balance pass (AD5-3), on both platforms: a text whose lines are uneven,
 * or that ends on a stub, is laid out again at the narrowest measure that keeps
 * its lines (`balanceWidth`) and keeps it if that is the better set (`evener`),
 * as `text-wrap: balance` does. A guess that came out with another line is
 * tried again a little wider, up to `BALANCE_TRIES` times. `base` and `seen` are
 * the lines it was uneven in and the last set it judged; `last` is whether the
 * last line counts in the judgement; `width` is null once the narrower measure
 * was not kept.
 */
export type BalanceState = {
  key: string;
  phase: "trying" | "done";
  width: number | null;
  base: readonly SetLine[];
  seen: string;
  last: boolean;
  tries: number;
};

/** How often the balance pass sets a text again at a measure that came out with another line. */
const BALANCE_TRIES = 3;

type Lines = readonly SetLine[];

/** The tie's mode for these words and this window: "ask" until its lines have been read. */
export function tieModeOf(
  state: r<TieState> | null,
  key: string,
): TieState["mode"] | "ask" {
  return state?.key === key ? state.mode : "ask";
}

/** The balance pass's state for these words and this window. */
export function balanceFor(
  state: r<BalanceState> | null,
  key: string,
): r<BalanceState> | null {
  return state?.key === key ? state : null;
}

/** Whether the balance pass is over for these words and this window. */
export function balanceDone(
  state: r<BalanceState> | null,
  key: string,
): boolean {
  return balanceFor(state, key)?.phase === "done";
}

/** The tie's next state from the lines just set, or null when it stays (the tie holds, or is settled). */
export function nextTie(
  state: r<TieState> | null,
  key: string,
  lines: r<Lines>,
  pair: string,
): TieState | null {
  const sig = lines.map((line) => line.text).join("|");
  const mode = tieModeOf(state, key);
  if (mode === "tryPlain") {
    if (sig === state?.seen) return null;
    return { key, mode: orphaned(lines) ? "tied" : "plain", seen: sig };
  }
  const verdict = tieVerdict(lines, pair);
  if (verdict === "kept") return null;
  return { key, mode: verdict === "broken" ? "plain" : "tryPlain", seen: sig };
}

/**
 * A balance attempt that came out with another line than the text had: the
 * model weighed a word too light, so it is set again a little wider, up to
 * `BALANCE_TRIES` times; null when it should not be tried again.
 */
function retried(
  state: r<BalanceState>,
  lines: r<Lines>,
  sig: string,
): BalanceState | null {
  const wider = Math.ceil((state.width ?? 0) * BALANCE_RETRY);
  const widest = Math.max(...state.base.map((line) => line.width));
  const again =
    lines.length > state.base.length &&
    state.tries < BALANCE_TRIES &&
    wider < widest;
  return again
    ? { ...state, width: wider, tries: state.tries + 1, seen: sig }
    : null;
}

/** The balance pass's next state from the lines just set, or null when it stays. */
export function nextBalance(
  state: r<BalanceState> | null,
  key: string,
  lines: r<Lines>,
  lastToo = false,
): BalanceState | null {
  const sig = lines.map((line) => line.text).join("|");
  if (state?.key === key && state.phase === "trying") {
    if (sig === state.seen) return null;
    if (evener(state.base, lines, state.last))
      return { ...state, phase: "done", seen: sig };
    return (
      retried(state, lines, sig) ?? {
        ...state,
        phase: "done",
        width: null,
        seen: sig,
      }
    );
  }
  if (state?.key === key) return null;
  const width = balanceWidth(lines, lastToo);
  const last = balanceNeed(lines, lastToo)?.lastCounts ?? lastToo;
  return width === null
    ? {
        key,
        phase: "done",
        width: null,
        base: lines,
        seen: sig,
        last,
        tries: 0,
      }
    : { key, phase: "trying", width, base: lines, seen: sig, last, tries: 1 };
}

/**
 * What a text's passes came to, as the last lines read left them: the tie's
 * state (null while the tie holds) and the balance pass's, which is over.
 */
export type Settled = {
  tie: r<TieState> | null;
  balance: r<BalanceState>;
};

/** The texts whose passes are over, by what sets their lines (`settledKeyOf`), oldest first. */
const SETTLED = new Map<string, Settled>();

/**
 * What a text with these words, at this window width and text size, in this
 * style on this platform, came to the last time it was laid out, if its passes
 * were over: a text drawn again (a recycled row, a sheet shown again, a
 * message scrolled back) is drawn at its settled width in its first frame,
 * not first as the platform sets it and then narrower. The memo is a cache
 * only: a text it does not hold is laid out and balanced as ever.
 */
export function recall(settledKey: string): Settled | undefined {
  return SETTLED.get(settledKey);
}

/** Keeps what a text's passes came to, once both are over: the tie is not still being tried without, and the balance has ended. */
export function remember(
  settledKey: string,
  tie: r<TieState> | null,
  balance: r<BalanceState> | null,
): void {
  if (balance === null || balance.phase !== "done") return;
  if (tie?.mode === "tryPlain") return;
  SETTLED.delete(settledKey);
  SETTLED.set(settledKey, { tie, balance });
  if (SETTLED.size <= SETTLED_TEXTS_MAX) return;
  const oldest = SETTLED.keys().next();
  if (oldest.done !== true) SETTLED.delete(oldest.value);
}
