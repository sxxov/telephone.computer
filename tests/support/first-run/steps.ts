// The first-run scenario's steps. Each step has a budget and ends within it, judged on a clock the scenario
// injects: the real one for a run, a manual one where the harness itself is tested. A step waits only through
// the `wait` it is given, which asks again every `every` milliseconds on that clock until the budget is spent.
// The run keeps the time each step took, and the times the scenario marks (to chats, to Space active, to
// first suggestion), as metrics to record, never to gate on. Faults run once at the start or the end of a
// named step, so a later card adds a case with one line: `run.at("history_received", "after", kill)`.

/** The clock a run reads and waits on. */
export type StepClock = {
  now(): number;
  sleep(ms: number): Promise<void>;
};

export const realClock: StepClock = {
  now: () => performance.now(),
  sleep: (ms: number) => Bun.sleep(ms),
};

/** A step that did not finish in its budget: the step, what it waited for, and the numbers. */
export class StepBudgetExceeded extends Error {
  constructor(
    readonly step: string,
    readonly waitingFor: string,
    readonly budgetMs: number,
    readonly elapsedMs: number,
  ) {
    super(
      `step ${step} did not finish in ${String(budgetMs)} ms (${String(Math.round(elapsedMs))} ms): waiting for ${waitingFor}`,
    );
    this.name = "StepBudgetExceeded";
  }
}

/**
 * Asks `check` until it answers something but `undefined`, and returns that;
 * throws StepBudgetExceeded once the step's budget is gone.
 */
export type Wait = <T>(
  waitingFor: string,
  check: () => Promise<T | undefined>,
  everyMs?: number,
) => Promise<T>;

type Fault = {
  readonly step: string;
  readonly when: "before" | "after";
  readonly run: () => Promise<void>;
};

/** How often a wait asks again by default. */
const POLL_MS = 100;

export type StepRecord = {
  readonly name: string;
  readonly ms: number;
  readonly budgetMs: number;
};

export function createRun(clock: StepClock = realClock) {
  const started = clock.now();
  const records: StepRecord[] = [];
  const metrics: Record<string, number> = {};
  const faults: Fault[] = [];

  async function runFaults(step: string, when: Fault["when"]): Promise<void> {
    const due = faults.filter(
      (fault) => fault.step === step && fault.when === when,
    );
    for (const fault of due) {
      faults.splice(faults.indexOf(fault), 1);
      await fault.run();
    }
  }

  return {
    clock,
    /** Each step that finished, in order. */
    records,
    /** The numbers to record: milliseconds from a mark on the clock, by name. */
    metrics,
    /** Runs `run` once, before or after the step called `step`. */
    at(step: string, when: Fault["when"], run: () => Promise<void>): void {
      faults.push({ step, when, run });
    },
    /** Records the time from the run's start, or from `since` (a `clock.now()` reading), to now. */
    mark(name: string, since: number = started): number {
      metrics[name] = clock.now() - since;
      return metrics[name];
    },
    async step<T>(
      name: string,
      budgetMs: number,
      act: (wait: Wait) => Promise<T>,
    ): Promise<T> {
      await runFaults(name, "before");
      const begun = clock.now();
      const wait: Wait = async (waitingFor, check, everyMs = POLL_MS) => {
        for (;;) {
          const value = await check();
          if (value !== undefined) return value;
          const elapsed = clock.now() - begun;
          if (elapsed > budgetMs)
            throw new StepBudgetExceeded(name, waitingFor, budgetMs, elapsed);
          await clock.sleep(everyMs);
        }
      };
      const result = await act(wait);
      const ms = clock.now() - begun;
      if (ms > budgetMs)
        throw new StepBudgetExceeded(name, "its own work", budgetMs, ms);
      records.push({ name, ms, budgetMs });
      await runFaults(name, "after");
      return result;
    },
    /** The evidence as one content-free JSON line: step times, marks, and what the scenario adds. */
    report(extra: r<Record<string, unknown>> = {}): string {
      return JSON.stringify({
        event: "first_run.report",
        steps: records,
        metrics: Object.fromEntries(
          Object.entries(metrics).map(([key, value]) => [
            key,
            Math.round(value),
          ]),
        ),
        ...extra,
      });
    },
  };
}
export type Run = ReturnType<typeof createRun>;
