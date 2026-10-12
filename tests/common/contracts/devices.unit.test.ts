import {
  RegisterDevice,
  RegisterDeviceResult,
} from "@common/contracts/http/devices";
import { parseResponse } from "@common/contracts/parse-response";
import { MAX_OPAQUE_ID_LENGTH } from "@common/contracts/source";
import { expect, test } from "bun:test";

test("device registration accepts bounded installation identity and rejects authority supplied by clients", () => {
  expect(RegisterDevice.allows({ installationId: "installation-1" })).toBe(
    true,
  );
  expect(
    RegisterDevice.allows({ installationId: "i".repeat(MAX_OPAQUE_ID_LENGTH) }),
  ).toBe(true);
  for (const input of [
    {},
    { installationId: "" },
    { installationId: 1 },
    { installationId: "i".repeat(MAX_OPAQUE_ID_LENGTH + 1) },
    { installationId: "installation-1", userId: "other-user" },
    { installationId: "installation-1", sessionId: "other-session" },
    { installationId: "installation-1", deviceId: "client-chosen-device" },
  ])
    expect(RegisterDevice.allows(input)).toBe(false);
});

test("registration responses distinguish confirmation, refusal and revocation", () => {
  for (const kind of ["registered", "confirmed"] as const)
    expect(RegisterDeviceResult.allows({ kind, deviceId: "device-1" })).toBe(
      true,
    );
  for (const kind of [
    "session_bound_to_other_device",
    "device_revoked",
    "unauthenticated",
  ] as const)
    expect(RegisterDeviceResult.allows({ kind })).toBe(true);
  expect(RegisterDeviceResult.allows({ kind: "registered" })).toBe(false);
  expect(RegisterDeviceResult.allows({ kind: "confirmed", deviceId: "" })).toBe(
    false,
  );
  expect(
    RegisterDeviceResult.allows({ kind: "revived", deviceId: "device-1" }),
  ).toBe(false);
});

test("registration clients accept additive response fields and report an unknown outcome", () => {
  expect(
    parseResponse(RegisterDeviceResult, {
      kind: "registered",
      deviceId: "device-1",
      next: "future-field",
    }),
  ).toMatchObject({ kind: "registered", deviceId: "device-1" });
  expect(
    parseResponse(RegisterDeviceResult, {
      kind: "future-registration-outcome",
    }),
  ).toEqual({ kind: "unsupported" });
});
