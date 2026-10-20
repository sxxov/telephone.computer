import { ActivityLabel } from "../components/ActivityLabel";
import { Loading } from "../components/Loading";
import { useLayout } from "../primitives/layout";
import type { Layout } from "../primitives/vocabulary";

export type SpinnerProps = {
  /** `small` (the default) beside words, `large` alone on a page. */
  size?: "small" | "large";
  /** The words beside it, and what a screen reader says: "Reading…". */
  label: string;
  layout?: Layout;
};

/** Waiting for something that cannot be measured. Stub: today's loading views; UL-15 merges them. */
export function Spinner(props: r<SpinnerProps>) {
  const layout = useLayout(props.layout);
  return props.size === "large" ? (
    <Loading label={props.label} layout={layout} />
  ) : (
    <ActivityLabel label={props.label} layout={layout} />
  );
}
