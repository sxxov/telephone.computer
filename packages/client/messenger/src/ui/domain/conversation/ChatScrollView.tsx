import { createContext, useContext } from "react";
import type { ScrollViewProps } from "react-native";
import { KeyboardChatScrollView } from "react-native-keyboard-controller";

/** What the timeline tells its scroll view, which the list creates and so cannot be given props. */
export type ChatScroll = {
  /**
   * How far above the screen's bottom the composer rests with the keyboard down, less its gap above the keyboard: the keyboard
   * lifts the list this much less than its own height.
   */
  offset: number;
  /**
   * The reply sheet holds a row: the keyboard controller leaves the offset alone while the sheet's room comes, so the hold's one scroll
   * (from the sheet's final height) is the only writer of the offset and nothing is moved twice.
   */
  holding?: boolean;
};

const NONE: ChatScroll = { offset: 0 };

/** Read by `ChatScrollView`; the timeline provides it. */
export const ChatScrollContext = createContext<ChatScroll>(NONE);

/**
 * The timeline's scroll view for an inverted list: `KeyboardChatScrollView` pads the end by the keyboard and the room, and
 * moves the offset with them (Messages' own behaviour: the newest message stays above the composer). A component of its own,
 * with the settings in context, because the list takes the type of its scroll component.
 */
export function ChatScrollView(props: r<ScrollViewProps>) {
  const { offset, holding } = useContext(ChatScrollContext);
  return (
    <KeyboardChatScrollView
      // The list's own props, handed on as they are and never written; the library's prop type is mutable.
      {...(props as ScrollViewProps)}
      inverted
      keyboardLiftBehavior={holding === true ? "never" : "always"}
      offset={offset}
    />
  );
}
