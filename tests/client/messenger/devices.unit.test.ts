import { expect, test } from "bun:test";
import { ApiError } from "../../../packages/client/messenger/src/api/client";
import {
  deviceErrorText,
  deviceName,
  readDevicesPage,
  revokeDevice,
  revokeText,
  revokeTitle,
  REVOKE_MESSAGE,
  type Device,
  type RevokeOutcome,
} from "../../../packages/client/messenger/src/features/account/devices";
import { ORIGIN, scriptedClient } from "./api.support";

const phone: Device = { deviceId: "device-1", createdAt: 1000, current: true };
const tablet: Device = {
  deviceId: "device/2",
  createdAt: 2000,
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
          items: [{ ...phone, model: "undeclared" }],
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

test("the words name the device and what revoking does", () => {
  const date = (ms: number) => `at ${String(ms)}`;
  expect(deviceName(phone, String)).toBe("This phone");
  expect(deviceName(tablet, date)).toBe("Phone added at 2000");
  expect(revokeTitle(phone, date)).toBe("Revoke this phone?");
  expect(revokeTitle(tablet, date)).toBe("Revoke the phone added at 2000?");
  expect(REVOKE_MESSAGE).toBe("It will be signed out of your account.");
});
