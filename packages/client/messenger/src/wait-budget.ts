import type { Timers } from "./timers";

/**
 * Times one wait at a time against that wait's budget. `track` names what is
 * being waited for (null when nothing is) and an epoch that changes when the
 * same wait starts over, such as a retry; the same phase and epoch keep the
 * clock running. When the budget passes, `onOverdue` is told once.
 */
export class WaitBudget<Phase extends string> {
  readonly #timers: r<Timers>;
  readonly #budgets: Readonly<Record<Phase, number>>;
  readonly #onOverdue: (phase: Phase, epoch: number, waitedMs: number) => void;
  #phase: Phase | null = null;
  #epoch = 0;
  #cancel: (() => void) | null = null;

  constructor(
    timers: r<Timers>,
    budgets: Readonly<Record<Phase, number>>,
    onOverdue: (phase: Phase, epoch: number, waitedMs: number) => void,
  ) {
    this.#timers = timers;
    this.#budgets = budgets;
    this.#onOverdue = onOverdue;
  }

  track(phase: Phase | null, epoch = 0): void {
    if (phase === this.#phase && epoch === this.#epoch) return;
    this.stop();
    this.#phase = phase;
    this.#epoch = epoch;
    if (phase === null) return;
    const started = this.#timers.now();
    this.#cancel = this.#timers.after(this.#budgets[phase], () => {
      this.#cancel = null;
      this.#onOverdue(phase, epoch, this.#timers.now() - started);
    });
  }

  stop(): void {
    this.#cancel?.();
    this.#cancel = null;
    this.#phase = null;
  }
}
