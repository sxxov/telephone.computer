import { Fragment, type ReactElement } from "react";
import { ScrollView } from "react-native";
import { ActionArea, type ActionAreaProps } from "../controls/ActionArea";
import { EmptyState, type EmptyStateProps } from "../lists/EmptyState";
import { ListStatus, type ListStatusProps } from "../lists/ListStatus";
import { ScreenHeader, type ScreenHeaderProps } from "./ScreenHeader";

export type ListScreenProps<Item> = {
  header: ScreenHeaderProps;
  items: readonly Item[];
  /** The key that keeps an item's row across renders. */
  keyOf: (item: r<Item>) => string;
  /** An item's row: a kit `Row` or a domain row built on it. */
  renderItem: (item: r<Item>) => ReactElement;
  /** What the page shows while it has no items. */
  empty?: EmptyStateProps;
  /** The list's state after its rows: reading more, or failed. */
  status?: ListStatusProps;
  /** The person scrolled near the end: read the next page. */
  onEndReached?: () => void;
  action?: ActionAreaProps;
};

/**
 * A page that is one long list: its header stack, the rows, their state and
 * the bottom action, with its surface, safe areas and insets. Stub: a scroll
 * view of the rows; UL-16 virtualises it and owns the insets.
 */
export function ListScreen<Item>(props: r<ListScreenProps<Item>>) {
  // `r<>` of a type parameter is opaque to TypeScript: each item of `r<{ items: Item[] }>` is an `r<Item>`.
  const items = props.items as readonly r<Item>[];
  return (
    <>
      <ScrollView contentInsetAdjustmentBehavior="automatic">
        <ScreenHeader {...props.header} />
        {props.items.length === 0 && props.empty !== undefined ? (
          <EmptyState {...props.empty} />
        ) : (
          items.map((item: r<Item>) => (
            <Fragment key={props.keyOf(item)}>
              {props.renderItem(item)}
            </Fragment>
          ))
        )}
        {props.status === undefined ? null : <ListStatus {...props.status} />}
      </ScrollView>
      {props.action === undefined ? null : <ActionArea {...props.action} />}
    </>
  );
}
