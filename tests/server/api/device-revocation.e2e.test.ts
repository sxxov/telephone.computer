import { ChangesResult } from "@common/contracts/http/changes";
import {
  InvalidDeviceRequest,
  ListDevicesResult,
  RegisterDeviceResult,
  RevokeDeviceResult,
} from "@common/contracts/http/devices";
import { Unauthenticated } from "@common/contracts/http/errors";
import { AcquireUploadLockResult } from "@common/contracts/http/upload-locks";
import { parseResponse } from "@common/contracts/parse-response";
import { type, type Type } from "arktype";
import { expect, test } from "bun:test";
import { fakeMachines, startWorkerApi } from "../../support/worker-api";

// Device revocation through the real API (P3-14): a revoked device's next request is signed out,
// the user's other devices read `device_revoked` in their change feed, and its upload lock is free.

type Session = Awaited<
  ReturnType<Awaited<ReturnType<typeof startWorkerApi>>["session"]>
>;

async function answer<S extends Type>(
  response: Response,
  schema: S,
  status: number,
): Promise<S["infer"]> {
  expect(response.status).toBe(status);
  const body = parseResponse(schema, await response.json()) as unknown;
  if (body instanceof type.errors) throw new Error("Invalid device response");
  return body as S["infer"];
}

async function register(session: Session, installationId: string) {
  const result = await answer(
    await session("/v2/devices", { installationId }),
    RegisterDeviceResult,
    201,
  );
  if (result.kind !== "registered") throw new Error(result.kind);
  return result.deviceId;
}

function revoke(session: Session, deviceId: string, status: number) {
  return session(`/v2/devices/${deviceId}`, undefined, "DELETE").then(
    (response) => answer(response, RevokeDeviceResult, status),
  );
}

async function lock(session: Session, chatKey: string) {
  return answer(
    await session(`/v2/chats/${chatKey}/upload-lock`, {}),
    AcquireUploadLockResult,
    200,
  );
}

test("a revoked device is signed out, the user's feed names it, its lock frees, and a device may revoke itself", async () => {
  const api = await startWorkerApi({
    machines: fakeMachines,
    workerLeaseMs: 60_000,
    deviceConnectTimeoutMs: 60_000,
  });
  try {
    const [phone, lost, other] = await Promise.all([
      api.session(0),
      api.session(0),
      api.session(2),
    ]);
    const phoneId = await register(phone, "installation-phone");
    const lostId = await register(lost, "installation-lost");
    await register(other, "installation-other");
    const listed = await answer(
      await phone("/v2/devices"),
      ListDevicesResult,
      200,
    );
    expect(listed).toEqual({
      kind: "devices",
      items: [
        {
          deviceId: phoneId,
          createdAt: 1000,
          model: null,
          lastActiveAt: 1000,
          current: true,
        },
        {
          deviceId: lostId,
          createdAt: 1000,
          model: null,
          lastActiveAt: 1000,
          current: false,
        },
      ],
      next: null,
    });
    const chatKey = api.chatKeys[0]!;
    expect(await lock(lost, chatKey)).toMatchObject({
      kind: "granted",
      generation: 1,
    });
    expect(await revoke(phone, lostId, 200)).toEqual({ kind: "revoked" });
    // The revoked device's next requests answer as signed out.
    for (const path of ["/v2/me", "/v2/changes?after=0", "/v2/devices"])
      expect(await answer(await lost(path), Unauthenticated, 401)).toEqual({
        kind: "unauthenticated",
      });
    const feed = await answer(
      await phone("/v2/changes?after=0"),
      ChangesResult,
      200,
    );
    expect(feed).toMatchObject({ kind: "changes", more: false });
    if (feed.kind !== "changes") throw new Error(feed.kind);
    expect(feed.items).toContainEqual({
      kind: "device_revoked",
      deviceId: lostId,
    });
    // Its upload lock expired with it, so this phone takes the chat at once.
    expect(await lock(phone, chatKey)).toMatchObject({
      kind: "granted",
      generation: 2,
    });
    expect(await revoke(phone, lostId, 200)).toEqual({ kind: "existing" });
    expect(await revoke(phone, "missing-device", 404)).toEqual({
      kind: "unknown_device",
    });
    expect(await revoke(other, phoneId, 404)).toEqual({
      kind: "unknown_device",
    });
    for (const [path, body] of [
      [`/v2/devices/${phoneId}?force=1`, undefined],
      [`/v2/devices/${phoneId}`, { reason: "lost" }],
    ] as const)
      expect(
        await answer(
          await phone(path, body, "DELETE"),
          InvalidDeviceRequest,
          400,
        ),
      ).toEqual({ kind: "invalid_request" });
    expect(
      await answer(
        await phone("/v2/devices?limit=0"),
        InvalidDeviceRequest,
        400,
      ),
    ).toEqual({ kind: "invalid_request" });
    // The device asking may revoke itself; it is then signed out too.
    expect(await revoke(phone, phoneId, 200)).toEqual({ kind: "revoked" });
    expect(await answer(await phone("/v2/me"), Unauthenticated, 401)).toEqual({
      kind: "unauthenticated",
    });
    const [phoneRow] = await api.control.db
      .selectFrom("devices")
      .select("revoked_at")
      .where("id", "=", phoneId)
      .execute();
    expect(phoneRow?.revoked_at).toBe(1000);
  } finally {
    await api.cleanup();
  }
}, 60_000);
