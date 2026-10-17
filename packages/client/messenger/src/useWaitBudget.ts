import { useEffect, useMemo, useState } from "react";
import { systemTimers } from "./timers";
import { WaitBudget } from "./wait-budget";

type Overdue<Phase extends string> = { phase: Phase; epoch: number };

/**
 * Whether the wait the screen is in (`phase`, null for none) has gone past its
 * budget. `epoch` starts the same wait over (a retry). `onOverdue` is told once
 * per wait, as the budget passes. The answer is for this phase and epoch only,
 * so a wait that moved on is never shown as late.
 */
export function useWaitBudget<Phase extends string>(
  budgets: Readonly<Record<Phase, number>>,
  phase: Phase | null,
  epoch: number,
  onOverdue: (phase: Phase, waitedMs: number) => void,
): boolean {
  const [late, setLate] = useState<Overdue<Phase> | null>(null);
  const budget = useMemo(
    () =>
      new WaitBudget<Phase>(
        systemTimers,
        budgets,
        (at: Phase, atEpoch: number, waitedMs: number) => {
          setLate({ phase: at, epoch: atEpoch });
          onOverdue(at, waitedMs);
        },
      ),
    [],
  );
  useEffect(() => {
    budget.track(phase, epoch);
  }, [phase, epoch]);
  useEffect(() => () => budget.stop(), []);
  return late !== null && late.phase === phase && late.epoch === epoch;
}
