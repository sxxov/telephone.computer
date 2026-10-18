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
 * Android's selection mode (C137): a long press selects a message, and the
 * top app bar then shows how many are selected, Copy, Forward and Remember
 * this as actions, the message's memories as a button, and the rest (Reply
 * among them) in the overflow menu. Back or the close button ends it, and so does any action. It draws
 * nothing while no message is selected, and on iOS, where the context menu
 * is on the bubble itself.
 */
export function SelectionBar(props: r<{ chat: ChatRoute }>) {
  const { selection, select } = useContext(MessageStateContext);
  const end = useCallback(() => select(null), [select]);
  if (selection === null) return null;
  return <Bar chat={props.chat} press={selection} end={end} />;
}
