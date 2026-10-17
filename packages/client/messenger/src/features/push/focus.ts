import type {
  SetNotificationFocusRequest,
  SetNotificationFocusResponse,
} from "@common/contracts/native/device";

export type FocusPlatform = {
  setNotificationFocus(
    request: r<SetNotificationFocusRequest>,
  ): Promise<SetNotificationFocusResponse>;
};

// How many screens hold each chat on screen. The conversation and the reply
// sheet over it are two screens of one chat, and a screen that gives the chat
// up as the other takes it (the order navigation emits them in) must not leave
// the chat unmuted in between.
const holds = new Map<string, number>();
// The chats the native side was last told are on screen.
const told = new Set<string>();

/**
 * Tells the native side that `chatKey` is on screen and returns the cleanup
 * that reports leaving it (M4b). While the app is in the foreground that
 * chat gets no notification, and showing it clears the one it had. A chat on
 * screen in several screens (a conversation with its reply sheet over it)
 * keeps the focus until the last of them leaves, and the focus is only given
 * back once the screens that are changing have settled, so a hand-over from
 * one to the next never reports the chat as left. A failed call is reported;
 * the chat may then still notify.
 */
export function focusChat(
  platform: r<FocusPlatform>,
  chatKey: string,
  report: r<(error: unknown) => void>,
): () => void {
  const send = (focused: boolean) => {
    void platform.setNotificationFocus({ chatKey, focused }).catch(report);
  };
  holds.set(chatKey, (holds.get(chatKey) ?? 0) + 1);
  if (!told.has(chatKey)) {
    told.add(chatKey);
    send(true);
  }
  let left = false;
  return () => {
    if (left) return;
    left = true;
    const after = (holds.get(chatKey) ?? 1) - 1;
    if (after > 0) {
      holds.set(chatKey, after);
      return;
    }
    holds.delete(chatKey);
    // Another screen of the chat may be taking the focus in this same turn.
    queueMicrotask(() => {
      if (holds.has(chatKey) || !told.delete(chatKey)) return;
      send(false);
    });
  };
}
