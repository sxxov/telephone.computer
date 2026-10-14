import type {
  SetNotificationFocusRequest,
  SetNotificationFocusResponse,
} from "@common/contracts/native/device";

export type FocusPlatform = {
  setNotificationFocus(
    request: r<SetNotificationFocusRequest>,
  ): Promise<SetNotificationFocusResponse>;
};

/**
 * Tells the native side that `chatKey` is on screen and returns the cleanup
 * that reports leaving it (M4b). While the app is in the foreground that
 * chat gets no notification, and showing it clears the one it had. A failed
 * call is reported; the chat may then still notify.
 */
export function focusChat(
  platform: r<FocusPlatform>,
  chatKey: string,
  report: r<(error: unknown) => void>,
): () => void {
  const send = (focused: boolean) => {
    void platform.setNotificationFocus({ chatKey, focused }).catch(report);
  };
  send(true);
  return () => send(false);
}
