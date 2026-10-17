import { expect, test } from "bun:test";
import type {
  NotificationSettings,
  SetNotificationFocusRequest,
} from "@common/contracts/native/device";
import { focusChat } from "../../../packages/client/messenger/src/features/push/focus";
import {
  notificationSettingsQuery,
  setPreviews,
} from "../../../packages/client/messenger/src/features/push/settings";
import { queryHarness } from "./query.support";

const CHAT = "a".repeat(64);

/** A platform that records what it is told, in order. */
function recorder() {
  const sent: SetNotificationFocusRequest[] = [];
  return {
    sent,
    platform: {
      setNotificationFocus: (request: r<SetNotificationFocusRequest>) => {
        sent.push({ ...request });
        return Promise.resolve({
          chatKey: request.focused ? request.chatKey : null,
        });
      },
    },
  };
}

const settled = () => Promise.resolve().then(() => Promise.resolve());

test("a chat on screen takes the notification focus and gives it back when it leaves", async () => {
  const { sent, platform } = recorder();
  const reported: unknown[] = [];
  const leave = focusChat(platform, CHAT, (error: unknown) =>
    reported.push(error),
  );
  expect(sent).toEqual([{ chatKey: CHAT, focused: true }]);
  leave();
  await settled();
  expect(sent).toEqual([
    { chatKey: CHAT, focused: true },
    { chatKey: CHAT, focused: false },
  ]);
  // Leaving twice gives it back once.
  leave();
  await settled();
  expect(sent).toHaveLength(2);
  // A failed call is reported, not thrown into the screen.
  const failure = new Error("native module unavailable");
  const failing = focusChat(
    { setNotificationFocus: () => Promise.reject(failure) },
    CHAT,
    (error: unknown) => reported.push(error),
  );
  await Promise.resolve();
  await Promise.resolve();
  expect(reported).toEqual([failure]);
  failing();
  await settled();
});

test("a reply sheet open over chat X keeps X muted: the conversation giving the focus up does not give the chat back", async () => {
  const { sent, platform } = recorder();
  const report = () => undefined;
  // The conversation is on screen; the sheet opens over it and takes the same chat.
  const conversation = focusChat(platform, CHAT, report);
  const sheet = focusChat(platform, CHAT, report);
  // The conversation is no longer the focused screen.
  conversation();
  await settled();
  expect(sent).toEqual([{ chatKey: CHAT, focused: true }]);
  // The sheet goes (a drag down); the conversation is the focused screen again and takes the chat first.
  const again = focusChat(platform, CHAT, report);
  sheet();
  await settled();
  expect(sent).toEqual([{ chatKey: CHAT, focused: true }]);
  // Only when the last screen of the chat leaves is the chat given back, once.
  again();
  await settled();
  expect(sent).toEqual([
    { chatKey: CHAT, focused: true },
    { chatKey: CHAT, focused: false },
  ]);
});

test("a hand-over between two screens of a chat in one turn never reports the chat as left, and another chat's focus is its own", async () => {
  const { sent, platform } = recorder();
  const report = () => undefined;
  const other = "b".repeat(64);
  const conversation = focusChat(platform, CHAT, report);
  // Navigation emits the old screen's blur before the new screen's focus.
  conversation();
  const sheet = focusChat(platform, CHAT, report);
  await settled();
  expect(sent).toEqual([{ chatKey: CHAT, focused: true }]);
  const aside = focusChat(platform, other, report);
  aside();
  await settled();
  expect(sent).toEqual([
    { chatKey: CHAT, focused: true },
    { chatKey: other, focused: true },
    { chatKey: other, focused: false },
  ]);
  sheet();
  await settled();
  expect(sent.at(-1)).toEqual({ chatKey: CHAT, focused: false });
});

test("the preview setting is read from and saved to the native side, and the screen shows what it kept", async () => {
  let kept: NotificationSettings = { previews: true };
  const platform = {
    readNotificationSettings: () => Promise.resolve({ ...kept }),
    setNotificationSettings: (request: r<{ previews: boolean }>) => {
      kept = { previews: request.previews };
      return Promise.resolve({ ...kept });
    },
  };
  const harness = queryHarness();
  const client = harness.client();
  expect(await client.fetchQuery(notificationSettingsQuery(platform))).toEqual({
    previews: true,
  });
  expect(await setPreviews(platform, client, false)).toEqual({
    previews: false,
  });
  expect(
    client.getQueryData(notificationSettingsQuery(platform).queryKey),
  ).toEqual({
    previews: false,
  });
  expect(kept).toEqual({ previews: false });
  harness.reset();
});
