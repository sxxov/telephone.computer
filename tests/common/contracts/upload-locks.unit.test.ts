import {
  UploadLockParams,
  AcquireUploadLock,
  ChangeUploadLock,
  AcquireUploadLockResult,
  RenewUploadLockResult,
  ReleaseUploadLockResult,
} from "@common/contracts/http/upload-locks";
import { parseResponse } from "@common/contracts/parse-response";
import { expect, test } from "bun:test";

test("upload-lock requests use canonical chat identity and a server-issued safe generation", () => {
  expect(UploadLockParams.allows({ chatKey: "a".repeat(64) })).toBe(true);
  for (const chatKey of [
    "A".repeat(64),
    "a".repeat(63),
    "a".repeat(65),
    "device-local-alias",
  ])
    expect(UploadLockParams.allows({ chatKey })).toBe(false);
  expect(AcquireUploadLock.allows({})).toBe(true);
  for (const input of [
    { groupId: "group-1" },
    { deviceId: "device-1" },
    { tenantId: "other" },
  ])
    expect(AcquireUploadLock.allows(input)).toBe(false);
  for (const generation of [1, Number.MAX_SAFE_INTEGER])
    expect(ChangeUploadLock.allows({ generation })).toBe(true);
  for (const generation of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, "1"])
    expect(ChangeUploadLock.allows({ generation })).toBe(false);
  expect(ChangeUploadLock.allows({ generation: 1, groupId: "group-1" })).toBe(
    false,
  );
});

test("lock receipts require bounded time and generation and distinguish cleanup outcomes", () => {
  expect(
    AcquireUploadLockResult.allows({
      kind: "granted",
      generation: 1,
      expiresAt: 0,
    }),
  ).toBe(true);
  expect(
    AcquireUploadLockResult.allows({
      kind: "chat_upload_locked",
      expiresAt: 1100,
    }),
  ).toBe(true);
  for (const expiresAt of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
    expect(
      AcquireUploadLockResult.allows({
        kind: "granted",
        generation: 1,
        expiresAt,
      }),
    ).toBe(false);
    expect(RenewUploadLockResult.allows({ kind: "ok", expiresAt })).toBe(false);
  }
  expect(
    AcquireUploadLockResult.allows({
      kind: "granted",
      generation: 0,
      expiresAt: 1100,
    }),
  ).toBe(false);
  expect(RenewUploadLockResult.allows({ kind: "ok", expiresAt: 1200 })).toBe(
    true,
  );
  expect(RenewUploadLockResult.allows({ kind: "ok" })).toBe(false);
  for (const kind of [
    "ok",
    "lost",
    "device_registration_required",
    "unauthenticated",
  ] as const)
    expect(ReleaseUploadLockResult.allows({ kind })).toBe(true);
  expect(ReleaseUploadLockResult.allows({ kind: "not_entitled" })).toBe(false);
});

test("lock clients retain typed refusal outcomes while tolerating future fields and kinds", () => {
  for (const kind of [
    "not_entitled",
    "unknown_chat",
    "device_registration_required",
    "unauthenticated",
  ] as const) {
    expect(AcquireUploadLockResult.allows({ kind })).toBe(true);
    expect(RenewUploadLockResult.allows({ kind })).toBe(true);
  }
  expect(
    parseResponse(AcquireUploadLockResult, {
      kind: "granted",
      generation: 2,
      expiresAt: 1100,
      future: true,
    }),
  ).toMatchObject({ kind: "granted", generation: 2, expiresAt: 1100 });
  expect(
    parseResponse(RenewUploadLockResult, { kind: "lost", future: true }),
  ).toMatchObject({ kind: "lost" });
  expect(
    parseResponse(ReleaseUploadLockResult, { kind: "future-lock-outcome" }),
  ).toEqual({ kind: "unsupported" });
});
