import { expect, test } from "bun:test";
import { createPlatformBridge } from "../../../packages/client/messenger/src/native/bridge";

// The platform calls behind the first run's notification question (C132): iOS
// answers both from the system's authorization, Android answers the read.

test("the notification authorization calls take nothing and answer whether notifications are allowed and whether the system would still ask", async () => {
  const calls: { method: string; request: unknown }[] = [];
  let reply = JSON.stringify({ granted: false, canAskAgain: true });
  const platform = createPlatformBridge({
    callPlatform: async (method: string, request: string) => {
      calls.push({ method, request: JSON.parse(request) });
      return reply;
    },
  });
  expect(await platform.readNotificationAuthorization({})).toEqual({
    granted: false,
    canAskAgain: true,
  });
  reply = JSON.stringify({ granted: true, canAskAgain: false });
  expect(await platform.requestNotificationAuthorization({})).toEqual({
    granted: true,
    canAskAgain: false,
  });
  // The call names nothing to ask about, and an answer that is not both facts is refused.
  await expect(
    platform.requestNotificationAuthorization({ alert: true } as never),
  ).rejects.toThrow("Invalid native requestNotificationAuthorization request");
  for (const bad of [
    { granted: true },
    { granted: "yes", canAskAgain: false },
  ]) {
    reply = JSON.stringify(bad);
    await expect(platform.readNotificationAuthorization({})).rejects.toThrow(
      "Invalid native readNotificationAuthorization response",
    );
  }
  expect(calls.slice(0, 2)).toEqual([
    { method: "readNotificationAuthorization", request: {} },
    { method: "requestNotificationAuthorization", request: {} },
  ]);
});
