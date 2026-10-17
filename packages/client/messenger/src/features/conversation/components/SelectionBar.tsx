import { useCallback, useContext, useEffect } from "react";
import { BackHandler } from "react-native";
import type { MenuPress } from "../message-menu";
import { useMessageMenu } from "../message-menu-actions";
import { MessageStateContext } from "../message-state";
import type { ChatRoute } from "../routes";
import { SelectionBarView } from "./SelectionBarView";

/** Back ends the selection instead of leaving the chat. */
function useBackEndsSelection(end: () => void): void {
  useEffect(() => {
    const listener = BackHandler.addEventListener("hardwareBackPress", () => {
      end();
      return true;
    });
    return () => listener.remove();
  }, [end]);
}

function Bar(props: r<{ chat: ChatRoute; press: MenuPress; end: () => void }>) {
  const menu = useMessageMenu({
    chat: props.chat,
    press: props.press,
    onDone: props.end,
  });
  useBackEndsSelection(props.end);
  return <SelectionBarView menu={menu} end={props.end} />;
}

/**
 * Android's selection mode (ui.md 3.3): a long press selects a message, and
 * the top app bar then shows how many are selected, Reply, Copy and Forward as
 * actions, the message's memories as a menu, and the rest in the overflow
 * menu. Back or the close button ends it, and so does any action. It draws
 * nothing while no message is selected, and on iOS, where the context menu
 * is on the bubble itself.
 */
export function SelectionBar(props: r<{ chat: ChatRoute }>) {
  const { selection, select } = useContext(MessageStateContext);
  const end = useCallback(() => select(null), [select]);
  if (selection === null) return null;
  return <Bar chat={props.chat} press={selection} end={end} />;
}
