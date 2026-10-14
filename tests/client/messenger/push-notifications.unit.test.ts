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

test("a chat on screen takes the notification focus and gives it back when it leaves", async () => {
  const sent: SetNotificationFocusRequest[] = [];
  const platform = {
    setNotificationFocus: (request: r<SetNotificationFocusRequest>) => {
      sent.push({ ...request });
      return Promise.resolve({ chatKey: request.focused ? CHAT : null });
    },
  };
  const reported: unknown[] = [];
  const leave = focusChat(platform, CHAT, (error: unknown) =>
    reported.push(error),
  );
  expect(sent).toEqual([{ chatKey: CHAT, focused: true }]);
  leave();
  expect(sent).toEqual([
    { chatKey: CHAT, focused: true },
    { chatKey: CHAT, focused: false },
  ]);
  // A failed call is reported, not thrown into the screen.
  const failure = new Error("native module unavailable");
  focusChat(
    { setNotificationFocus: () => Promise.reject(failure) },
    CHAT,
    (error: unknown) => reported.push(error),
  );
  await Promise.resolve();
  await Promise.resolve();
  expect(reported).toEqual([failure]);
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
