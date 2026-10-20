import { StepProgress as Steps } from "../components/StepProgress";
import { useLayout } from "../primitives/layout";
import type { Layout } from "../primitives/vocabulary";

export type StepProgressProps = {
  /** The step the person is on, from 1. */
  step: number;
  count: number;
  layout?: Layout;
};

/** "Step 2 of 4" and its bar, one look in every flow. Stub: today's step progress; UL-15 owns it. */
export function StepProgress(props: r<StepProgressProps>) {
  const layout = useLayout(props.layout);
  return <Steps step={props.step} total={props.count} layout={layout} />;
}
