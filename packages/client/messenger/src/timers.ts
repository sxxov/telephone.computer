/**
 * The clock and the timers a wait runs on. The app passes the system's; tests
 * pass a clock they move by hand, so a deadline is checked without waiting for
 * it (C116).
 */
export interface Timers {
  now(): number;
  /** Runs `run` once after `ms`; the function it returns cancels it. */
  after(ms: number, run: () => void): () => void;
}

export const systemTimers: Timers = {
  now: Date.now,
  after: (ms, run) => {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  },
};

/** One timer at a time: arming replaces the one before it, and a timer that was replaced never fires. */
export class Watchdog {
  readonly #timers: r<Timers>;
  #cancel: (() => void) | null = null;

  constructor(timers: r<Timers>) {
    this.#timers = timers;
  }

  arm(ms: number, fire: () => void): void {
    this.disarm();
    this.#cancel = this.#timers.after(ms, () => {
      this.#cancel = null;
      fire();
    });
  }

  disarm(): void {
    this.#cancel?.();
    this.#cancel = null;
  }
}
