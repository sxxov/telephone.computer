import type {
  LocalConnection,
  WhatsAppLoginStatus,
} from "@common/contracts/connector";
import type {
  OpenWhatsAppResponse,
  PairingGuideChange,
  ShowPairingCodeResponse,
} from "@common/contracts/native/pairing";
import {
  WhatsAppLogin,
  type PairingCodeDisplay,
  type WhatsAppLoginRuntime,
} from "../../../packages/client/messenger/src/features/connections/whatsapp-login";
import type { StuckReport } from "../../../packages/client/messenger/src/stuck";
import type { Timers } from "../../../packages/client/messenger/src/timers";
import { fakeTimers } from "./timers.support";

export const connection: LocalConnection = {
  version: 1,
  network: "whatsapp",
  connectionId: "connection-a",
  generation: "generation-a",
};

// A runtime whose login steps are answered one by one by the test; a
// `refusal` makes the native phone submission fail with it. `hold` leaves the
// step after the last scripted one waiting, as a login still open does, and
// `beforeNext` runs as each step is asked for.
export function scriptedRuntime(
  steps: readonly (WhatsAppLoginStatus | Error)[],
  refusal: Error | null = null,
  options: r<{ hold?: boolean; beforeNext?: () => void }> = {},
) {
  const calls: string[] = [];
  let next = 0;
  const runtime: WhatsAppLoginRuntime = {
    open: async () => connection,
    start: async () => {
      calls.push("start");
      return { attemptId: "attempt-a" };
    },
    next: async () => {
      calls.push("next");
      options.beforeNext?.();
      const step = steps[next++];
      if (step === undefined) {
        if (options.hold === true) return new Promise<never>(() => undefined);
        throw new Error("No scripted step");
      }
      if (step instanceof Error) throw step;
      return step;
    },
    submitPhone: async (
      _connection: r<LocalConnection>,
      _attemptId: string,
      phoneNumber: string,
    ) => {
      calls.push(`phone ${phoneNumber}`);
      if (refusal !== null) throw refusal;
    },
    cancel: async () => {
      calls.push("cancel");
    },
  };
  return { runtime, calls };
}

export const base = { version: 1, attemptId: "attempt-a" } as const;

/** One call the login made to the platform display, in the order it made it. */
export type DisplayCall = r<
  | { call: "start" }
  | { call: "show"; code: string; expiresAt: number }
  | { call: "end"; reason: string }
  | { call: "open" }
>;

/**
 * A platform display that records its calls. `failing` makes every call
 * fail; `opened` is what the open call answers; `presentation` is where the
 * start and show calls say the code can be seen (a Live Activity by default);
 * `delay` holds each call for that many microtask turns, so the login's
 * ordering can be checked. `emit` is the guide window reporting its state, and
 * `listening` how many listeners the login still holds on it.
 */
export function fakeDisplay(
  options: r<{
    opened?: boolean;
    delay?: number;
    presentation?: ShowPairingCodeResponse["presentation"];
  }> = {},
  failing: Error | null = null,
) {
  const calls: DisplayCall[] = [];
  const answer = async <T>(value: T): Promise<T> => {
    for (let turn = 0; turn < (options.delay ?? 0); turn++)
      await Promise.resolve();
    if (failing !== null) throw failing;
    return value;
  };
  const listeners = new Set<(change: r<PairingGuideChange>) => void>();
  const display: PairingCodeDisplay = {
    start: () => {
      calls.push({ call: "start" });
      return answer({ presentation: options.presentation ?? "live_activity" });
    },
    watch: (listener) => {
      listeners.add(listener);
      return { remove: () => void listeners.delete(listener) };
    },
    show: (request) => {
      calls.push({ call: "show", ...request });
      return answer({ presentation: options.presentation ?? "live_activity" });
    },
    end: (request) => {
      calls.push({ call: "end", reason: request.reason });
      return answer({ ended: true });
    },
    openWhatsApp: (): Promise<OpenWhatsAppResponse> => {
      calls.push({ call: "open" });
      return answer({ opened: options.opened ?? true });
    },
  };
  return {
    display,
    calls,
    emit: (change: r<PairingGuideChange>) => {
      for (const listener of listeners) listener(change);
    },
    listening: () => listeners.size,
  };
}

/** The guide half of a hand-written display: it opens where Live Activities would, and has no window to hear from. */
export const withoutWindow: Pick<PairingCodeDisplay, "start" | "watch"> = {
  start: async () => ({ presentation: "live_activity" }),
  watch: () => ({ remove: () => undefined }),
};

/** The clock and timers the login runs on: it starts at an hour and the test moves it. */
export const fakeClock = fakeTimers;

/** A login whose unexpected errors and stuck waits the test collects. */
export function loginWith(
  runtime: r<WhatsAppLoginRuntime>,
  onLinked = () => {},
  display: r<PairingCodeDisplay> = fakeDisplay().display,
  timers: r<Timers> = fakeTimers(),
) {
  const reported: unknown[] = [];
  const stuck: StuckReport[] = [];
  const login = new WhatsAppLogin(
    runtime,
    onLinked,
    (error: unknown) => reported.push(error),
    display,
    timers,
    (report: r<StuckReport>) => stuck.push({ ...report }),
  );
  return { login, reported, stuck };
}
