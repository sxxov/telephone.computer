import { createContext, useContext } from "react";
import type { ScrollViewProps } from "react-native";
import { KeyboardChatScrollView } from "react-native-keyboard-controller";

/** What the timeline tells its scroll view, which FlashList creates and so cannot be given props. */
export type ChatScroll = {
  /**
   * How far above the screen's bottom the composer rests with the keyboard
   * down, less its gap above the keyboard: the keyboard lifts the list this
   * much less than its own height, because the composer already stands this
   * far off the bottom.
   */
  offset: number;
  /** The list's bottom inset changed: the keyboard's padding. */
  onInsetChange: (insets: r<{ bottom: number }>) => void;
};

const NONE: ChatScroll = { offset: 0, onInsetChange: () => undefined };

/** Read by `ChatScrollView`; the timeline provides it. */
export const ChatScrollContext = createContext<ChatScroll>(NONE);

/**
 * The timeline's scroll view: it follows the keyboard frame by frame, pads
 * its bottom by the keyboard and moves its offset with it (Messages' own
 * behaviour: the newest message stays above the composer). It is a component
 * of its own, with the settings in context, because FlashList takes the type
 * of its scroll component and a new type on every render would mount the list
 * again.
 */
export function ChatScrollView(props: r<ScrollViewProps>) {
  const { offset, onInsetChange } = useContext(ChatScrollContext);
  return (
    <KeyboardChatScrollView
      // FlashList's own props, handed on as they are and never written; the
      // library's prop type is mutable, so they are asserted to it here.
      {...(props as ScrollViewProps)}
      keyboardLiftBehavior="always"
      offset={offset}
      onContentInsetChange={onInsetChange}
    />
  );
}
