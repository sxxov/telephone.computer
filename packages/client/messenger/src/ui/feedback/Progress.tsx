import { ProgressBar } from "../components/ProgressBar";
import { useLayout } from "../primitives/layout";
import type { Layout } from "../primitives/vocabulary";

export type ProgressProps = {
  /** How much is done, from 0 to 1; null while it cannot be told. */
  value: number | null;
  /** What is in progress, for a screen reader: "Reading your chats". */
  accessibilityLabel: string;
  layout?: Layout;
};

/** A linear progress bar. Stub: today's bar; UL-15 owns it. */
export function Progress(props: r<ProgressProps>) {
  const layout = useLayout(props.layout);
  return (
    <ProgressBar
      value={props.value}
      label={props.accessibilityLabel}
      layout={layout}
    />
  );
}
