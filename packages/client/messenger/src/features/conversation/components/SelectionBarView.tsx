import { SelectionBar as KitSelectionBar } from "../../../ui";
import { barActions, overflowItems, selectOverflow } from "../context-items";
import { selectionTitle } from "../message-menu";
import type { MessageMenu } from "../message-menu-actions";

/** What the overflow button is called. */
const MORE_ACTIONS = "More actions";

/**
 * Android's selection bar (C137): the kit's contextual top app bar shows how
 * many messages are selected (the number alone, on one line), Copy, Forward
 * and Remember this as actions, the message's memories as a button that opens
 * their sheet, and the rest in the overflow menu: Reply first (a swipe on the
 * message replies too), then Select text, Message info, Star. The close button
 * ends the selection.
 */
export function SelectionBarView(
  props: r<{ menu: MessageMenu; end: () => void }>,
) {
  const { menu } = props;
  return (
    <KitSelectionBar
      title={selectionTitle(1)}
      actions={barActions(menu)}
      menu={{
        accessibilityLabel: MORE_ACTIONS,
        items: overflowItems(menu),
        onSelect: (key: string) => selectOverflow(menu, key),
      }}
      onClose={props.end}
    />
  );
}
