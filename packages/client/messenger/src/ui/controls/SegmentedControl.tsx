import { SegmentedControl as Segments } from "../components/SegmentedControl";
import { useLayout } from "../primitives/layout";
import type { Layout } from "../primitives/vocabulary";

type SegmentedControlItem = { key: string; label: string };

export type SegmentedControlProps = {
  items: readonly SegmentedControlItem[];
  selected: string;
  onChange: (key: string) => void;
  /** Names the group for a screen reader: "Billing period". */
  accessibilityLabel: string;
  layout?: Layout;
};

/** Two or three exclusive choices that are not filters (Monthly or Yearly, §0 R-7). Stub: today's control. */
export function SegmentedControl(props: r<SegmentedControlProps>) {
  const layout = useLayout(props.layout);
  return (
    <Segments
      label={props.accessibilityLabel}
      options={props.items}
      selected={props.selected}
      onSelect={props.onChange}
      layout={layout}
    />
  );
}
