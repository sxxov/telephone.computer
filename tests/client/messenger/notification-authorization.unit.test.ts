import { expect, test } from "bun:test";
import { createPlatformBridge } from "../../../packages/client/messenger/src/native/bridge";

// The platform calls behind the first run's notification question (C132): iOS
// answers both from the system's authorization status, Android answers the
// read (granted or denied).

test("the notification authorization calls take nothing and answer the system's status, in iOS's own names", async () => {
  const calls: { method: string; request: unknown }[] = [];
  let reply = JSON.stringify({ status: "not_determined" });
  const platform = createPlatformBridge({
    callPlatform: async (method: string, request: string) => {
      calls.push({ method, request: JSON.parse(request) });
      return reply;
    },
  });
  for (const status of [
    "not_determined",
    "denied",
    "granted",
    "provisional",
    "ephemeral",
  ] as const) {
    reply = JSON.stringify({ status });
    expect(await platform.readNotificationAuthorization({})).toEqual({
      status,
    });
  }
  reply = JSON.stringify({ status: "granted" });
  expect(await platform.requestNotificationAuthorization({})).toEqual({
    status: "granted",
  });
  // The call names nothing to ask about, and an answer that is not one of the statuses is refused.
  await expect(
    platform.requestNotificationAuthorization({ alert: true } as never),
  ).rejects.toThrow("Invalid native requestNotificationAuthorization request");
  for (const bad of [
    {},
    { status: "maybe" },
    { granted: true, canAskAgain: false },
  ]) {
    reply = JSON.stringify(bad);
    await expect(platform.readNotificationAuthorization({})).rejects.toThrow(
      "Invalid native readNotificationAuthorization response",
    );
  }
  expect(calls[0]).toEqual({
    method: "readNotificationAuthorization",
    request: {},
  });
  expect(calls.find((call) => call.method.startsWith("request"))).toEqual({
    method: "requestNotificationAuthorization",
    request: {},
  });
});
