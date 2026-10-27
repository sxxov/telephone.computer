import { useCallback, useContext } from "react";
import type { MenuPress } from "../message-menu";
import { useMessageMenu } from "../message-menu-actions";
import { MessageStateContext } from "../message-state";
import { useSelectionEnded } from "../use-selection-ended";
import type { ChatRoute } from "../routes";
import { SelectionBarView } from "./SelectionBarView";

function Bar(props: r<{ chat: ChatRoute; press: MenuPress; end: () => void }>) {
  const menu = useMessageMenu({
    chat: props.chat,
    press: props.press,
    onDone: props.end,
  });
  return <SelectionBarView menu={menu} end={props.end} />;
}

/**
 * Android's selection mode (C137): a long press selects a message, and the
 * top app bar then shows how many are selected, Copy, Forward and Remember
 * this as actions, the message's memories as a button, and the rest (Reply
 * among them) in the overflow menu. Back or the close button ends it, and so
 * does any action. It draws nothing while no message is selected, and on iOS,
 * where the context menu is on the bubble itself. `onEnded` is told whenever a
 * selection ends, however it does, so the conversation's own bar is put back
 * whole: the kit's takeover gives it back only when it is the last bar that
 * took it over, and a selection bar left in the stack under the conversation
 * (the kit's own page) kept the count up and left the bar as the selection's,
 * a bare "1" with no back (AD5-10).
 */
export function SelectionBar(
  props: r<{ chat: ChatRoute; onEnded: () => void }>,
) {
  const { selection, select } = useContext(MessageStateContext);
  const end = useCallback(() => select(null), [select]);
  useSelectionEnded(selection !== null, props.onEnded);
  if (selection === null) return null;
  return <Bar chat={props.chat} press={selection} end={end} />;
}
