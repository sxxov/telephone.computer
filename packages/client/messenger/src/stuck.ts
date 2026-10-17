/** The waits that can be stuck, as `setup.stuck` names them. */
export type StuckStep =
  | "sign_in"
  | "whatsapp_start"
  | "whatsapp_prepare"
  | "whatsapp_code_request"
  | "whatsapp_link"
  | "suggestions_read"
  | "suggestions_prepare"
  | "chats_read";

/**
 * A wait that went past its budget (C131). Content-free: the step, a reason
 * code and how long it waited, nothing the person typed, read or was sent.
 */
export type StuckReport = {
  readonly step: StuckStep;
  readonly code: "no_answer" | "timeout" | "code_expired";
  readonly durationMs: number;
};

/** What Sentry receives as the error: its type is the name, and there is no message. */
export class SetupStuckError extends Error {
  constructor() {
    super("");
    this.name = "setup.stuck";
  }
}

/** The context `setup` that carries the report (the scrub in sentry.ts keeps exactly these three fields). */
export function stuckContext(report: r<StuckReport>) {
  return {
    step: report.step,
    code: report.code,
    duration_ms: Math.max(0, Math.round(report.durationMs)),
  };
}

/**
 * Sends each stuck report on, but the same step and reason at most once per
 * `gapMs`: a screen of suggestion slots, or a button tapped again, reports a
 * stall once.
 */
export class StuckReporter {
  readonly #now: () => number;
  readonly #gapMs: number;
  readonly #send: (report: r<StuckReport>) => void;
  readonly #last = new Map<string, number>();

  constructor(
    now: () => number,
    gapMs: number,
    send: (report: r<StuckReport>) => void,
  ) {
    this.#now = now;
    this.#gapMs = gapMs;
    this.#send = send;
  }

  report(report: r<StuckReport>): void {
    const key = `${report.step}:${report.code}`;
    const now = this.#now();
    const last = this.#last.get(key);
    if (last !== undefined && now - last < this.#gapMs) return;
    this.#last.set(key, now);
    this.#send(report);
  }
}
