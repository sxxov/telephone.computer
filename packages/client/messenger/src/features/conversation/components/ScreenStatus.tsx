import { Fragment, type ReactElement } from "react";
import { ListScreen, type EmptyStateProps } from "../../../ui";

/** A page with nothing to list. */
const NO_ITEMS: readonly string[] = [];

/** A row that is never drawn: the page has no items. */
function noRow(): ReactElement {
  return <Fragment />;
}

/**
 * A message screen that has nothing to show yet or at all (reading, could
 * not read, not on this phone): its title in the bar and the kit's centred
 * empty state under it, on the page tone the loaded screen has.
 */
export function ScreenStatus(
  props: r<{ title: string; status: EmptyStateProps }>,
) {
  return (
    <ListScreen
      header={{ title: props.title, display: "inline" }}
      surface="page"
      items={NO_ITEMS}
      keyOf={(item: r<string>) => item}
      renderItem={noRow}
      empty={props.status}
    />
  );
}
