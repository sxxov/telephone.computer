import { expect, test } from "bun:test";
import { ApiError } from "../../../packages/client/messenger/src/api/client";
import { deviceModel } from "../../../packages/client/messenger/src/data/device-model";
import {
  deviceErrorText,
  deviceName,
  lastActiveText,
  readDevicesPage,
  revokeDevice,
  revokeText,
  revokeTitle,
  REVOKE_MESSAGE,
  type Device,
  type RevokeOutcome,
} from "../../../packages/client/messenger/src/features/account/devices";
import { ORIGIN, scriptedClient } from "./api.support";

const DAY = 24 * 60 * 60_000;

const phone: Device = {
  deviceId: "device-1",
  createdAt: 1000,
  model: "Pixel 8",
  lastActiveAt: 5000,
  current: true,
};
const tablet: Device = {
  deviceId: "device/2",
  createdAt: 2000,
  model: null,
  lastActiveAt: 3000,
  current: false,
};

function json(body: unknown, status = 200) {
  return Response.json(body, { status });
}

test("device pages keep the declared fields and continue after the last device", async () => {
  const { client, sent } = scriptedClient((url) =>
    url.searchParams.has("after")
      ? json({ kind: "devices", items: [{ ...tablet }], next: null })
      : json({
          kind: "devices",
          items: [{ ...phone, undeclared: "kept out" }],
          next: phone.deviceId,
        }),
  );
  expect(await readDevicesPage(client, null)).toEqual({
    items: [phone],
    next: phone.deviceId,
  });
  expect(await readDevicesPage(client, phone.deviceId)).toEqual({
    items: [tablet],
    next: null,
  });
  expect(sent.map((request) => [request.method, request.url])).toEqual([
    ["GET", `${ORIGIN}/v2/devices?limit=100`],
    ["GET", `${ORIGIN}/v2/devices?limit=100&after=device-1`],
  ]);
  const signedOut = scriptedClient(() =>
    json({ kind: "unauthenticated" }, 401),
  );
  const failure = await readDevicesPage(signedOut.client, null).catch(
    (error: unknown) => error,
  );
  expect(failure).toBeInstanceOf(Error);
  expect(deviceErrorText(failure)).toBe("Your session ended. Sign in again.");
  expect(deviceErrorText(new Error("offline"))).toBe(
    "Could not reach the account service. Try again.",
  );
});

test("revoking answers each kind, and a session that already ended reads as signed out", async () => {
  const answers = [
    json({ kind: "revoked" }),
    json({ kind: "existing" }),
    json({ kind: "unknown_device" }, 404),
    json({ kind: "unauthenticated" }, 401),
  ];
  const { client, sent } = scriptedClient(() => answers.shift()!);
  const forgotten: string[] = [];
  const local = {
    forgetSession: async () => {
      forgotten.push("session");
    },
    forgetInstallation: async () => {
      forgotten.push("installation");
    },
  };
  const outcomes: RevokeOutcome[] = [];
  for (let index = 0; index < 4; index++)
    outcomes.push(await revokeDevice(client, tablet, local));
  // Revoking another device forgets nothing on this phone.
  expect(forgotten).toEqual([]);
  expect(outcomes).toEqual([
    "revoked",
    "existing",
    "unknown_device",
    "signed_out",
  ]);
  expect(sent[0]).toEqual({
    url: `${ORIGIN}/v2/devices/device%2F2`,
    method: "DELETE",
    body: undefined,
  });
  expect(outcomes.map(revokeText)).toEqual([
    "That phone is signed out.",
    "That phone is signed out.",
    "This device is not on your account any more.",
    "Your session ended. Sign in again.",
  ]);
  const newer = scriptedClient(() => json({ kind: "device_moved" }));
  expect(
    await revokeDevice(newer.client, tablet, local).catch(
      (error: unknown) => error,
    ),
  ).toBeInstanceOf(ApiError);
  // Revoking this phone forgets its session and its installation id, so signing in again registers anew.
  const self = scriptedClient(() => json({ kind: "revoked" }));
  expect(await revokeDevice(self.client, phone, local)).toBe("revoked");
  expect(forgotten.sort()).toEqual(["installation", "session"]);
});

test("the words name the device by its model, and say when another was last active", () => {
  const date = (ms: number) => `at ${String(ms)}`;
  // This phone keeps its words and adds the model it reported.
  expect(deviceName(phone, date)).toBe("This phone (Pixel 8)");
  expect(deviceName({ ...phone, model: null }, date)).toBe("This phone");
  // Another phone is its model, or when it was added if it reported none.
  expect(deviceName({ ...tablet, model: "iPhone 17" }, date)).toBe("iPhone 17");
  expect(deviceName(tablet, date)).toBe("Phone added at 2000");
  expect(revokeTitle(phone, date)).toBe("Revoke this phone?");
  expect(revokeTitle({ ...tablet, model: "iPhone 17" }, date)).toBe(
    "Revoke iPhone 17?",
  );
  expect(revokeTitle(tablet, date)).toBe("Revoke the phone added at 2000?");
  expect(REVOKE_MESSAGE).toBe("It will be signed out of your account.");
  const now = 100 * DAY;
  const at = (ago: number) =>
    lastActiveText({ ...tablet, lastActiveAt: now - ago }, now, date);
  expect(at(0)).toBe("Last active just now");
  expect(at(59_999)).toBe("Last active just now");
  expect(at(12 * 60_000)).toBe("Last active 12m ago");
  expect(at(2 * 60 * 60_000 + 59_000)).toBe("Last active 2h ago");
  expect(at(DAY)).toBe("Last active 1d ago");
  expect(at(29 * DAY)).toBe("Last active 29d ago");
  expect(at(30 * DAY)).toBe(`Last active at ${String(now - 30 * DAY)}`);
  // A clock that runs behind the server's reads as just now, never as a time in the future.
  expect(at(-5 * 60_000)).toBe("Last active just now");
});

test("an Android phone names its model and an iPhone, which React Native cannot name, reports none", () => {
  expect(
    deviceModel({ OS: "android", constants: { Model: " Pixel 8 " } }),
  ).toBe("Pixel 8");
  expect(
    deviceModel({ OS: "android", constants: { Model: "m".repeat(80) } }),
  ).toBe("m".repeat(64));
  expect(deviceModel({ OS: "android", constants: { Model: "  " } })).toBeNull();
  expect(deviceModel({ OS: "android", constants: {} })).toBeNull();
  expect(deviceModel({ OS: "ios", constants: { Model: "iPhone" } })).toBeNull();
});
