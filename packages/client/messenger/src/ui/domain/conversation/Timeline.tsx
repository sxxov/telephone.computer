import { Fragment, type ReactElement } from "react";
import { ScrollView } from "react-native";

export type TimelineProps<Item> = {
  /** Newest last. */
  items: readonly Item[];
  keyOf: (item: r<Item>) => string;
  /** An item's view: a Bubble, a day heading or a notice. */
  renderItem: (item: r<Item>) => ReactElement;
  /** The person scrolled near the oldest item: read older ones. */
  onOlder?: () => void;
};

/**
 * The conversation's scrolling shell: the list, the keyboard area and the
 * lift. Its shape is UL-21's to settle; stub: a scroll view of the items.
 */
export function Timeline<Item>(props: r<TimelineProps<Item>>) {
  // `r<>` of a type parameter is opaque to TypeScript: each item of `r<{ items: Item[] }>` is an `r<Item>`.
  const items = props.items as readonly r<Item>[];
  return (
    <ScrollView>
      {items.map((item: r<Item>) => (
        <Fragment key={props.keyOf(item)}>{props.renderItem(item)}</Fragment>
      ))}
    </ScrollView>
  );
}
