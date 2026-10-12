import {
  InvalidDeviceRequest,
  RegisterDeviceResult,
} from "@common/contracts/http/devices";
import { parseResponse } from "@common/contracts/parse-response";
import { type } from "arktype";
import { expect, test } from "bun:test";
import { spawnUploadLocksApi } from "../../support/upload-locks-process";

async function readDevice(response: Response) {
  const result = parseResponse(RegisterDeviceResult, await response.json());
  if (result instanceof type.errors || result.kind === "unsupported")
    throw new Error("Invalid device response");
  return result;
}

test("real authenticated sessions bind once, confirm refreshes and share an existing installation", async () => {
  const api = await spawnUploadLocksApi();
  try {
    const first = await api.session();
    const second = await api.session();
    const me = await first("/v2/me");
    expect(me.status).toBe(200);
    await me.arrayBuffer();
    const createdResponse = await first("/v2/devices", {
      installationId: "installation-owner",
    });
    expect(createdResponse.status).toBe(201);
    const created = await readDevice(createdResponse);
    if (created.kind !== "registered") throw new Error("Expected new device");
    const confirmedResponse = await first("/v2/devices", {
      installationId: "installation-owner",
    });
    expect(confirmedResponse.status).toBe(200);
    expect(await readDevice(confirmedResponse)).toEqual({
      kind: "confirmed",
      deviceId: created.deviceId,
    });
    const boundResponse = await second("/v2/devices", {
      installationId: "installation-owner",
    });
    expect(boundResponse.status).toBe(201);
    expect(await readDevice(boundResponse)).toEqual({
      kind: "registered",
      deviceId: created.deviceId,
    });
    const rejected = await first("/v2/devices", {
      installationId: "installation-replacement",
    });
    expect(rejected.status).toBe(409);
    expect(await readDevice(rejected)).toEqual({
      kind: "session_bound_to_other_device",
    });
    expect(
      await api.control.db
        .selectFrom("devices")
        .select(["id", "installation_id"])
        .execute(),
    ).toEqual([
      { id: created.deviceId, installation_id: "installation-owner" },
    ]);
    const sessions = await api.control.db
      .selectFrom("session")
      .select("device_id")
      .where("userId", "=", api.users[0]!.userId)
      .execute();
    expect(sessions).toHaveLength(2);
    expect(
      sessions.every((session) => session.device_id === created.deviceId),
    ).toBe(true);
  } finally {
    await api.cleanup();
  }
});

test("revoked installations stay revoked and another user's identical installation remains independent", async () => {
  const api = await spawnUploadLocksApi();
  try {
    const owner = await api.session();
    const ownerDevice = await readDevice(
      await owner("/v2/devices", {
        installationId: "shared-installation-name",
      }),
    );
    if (ownerDevice.kind !== "registered")
      throw new Error("Expected owner device");
    const other = await api.session(2);
    const otherDevice = await readDevice(
      await other("/v2/devices", {
        installationId: "shared-installation-name",
      }),
    );
    if (otherDevice.kind !== "registered")
      throw new Error("Expected independent other-user device");
    expect(otherDevice.deviceId).not.toBe(ownerDevice.deviceId);
    await api.control.db
      .updateTable("devices")
      .set({ revoked_at: 1000 })
      .where("id", "=", ownerDevice.deviceId)
      .execute();
    for (const request of [owner, await api.session()]) {
      const response = await request("/v2/devices", {
        installationId: "shared-installation-name",
      });
      expect(response.status).toBe(403);
      expect(await readDevice(response)).toEqual({ kind: "device_revoked" });
    }
    expect(
      await readDevice(
        await other("/v2/devices", {
          installationId: "shared-installation-name",
        }),
      ),
    ).toEqual({ kind: "confirmed", deviceId: otherDevice.deviceId });
    const device = await api.control.db
      .selectFrom("devices")
      .select(["revoked_at", "installation_id"])
      .where("id", "=", ownerDevice.deviceId)
      .executeTakeFirstOrThrow();
    expect(device).toEqual({
      revoked_at: 1000,
      installation_id: "shared-installation-name",
    });
    const me = await owner("/v2/me");
    expect(me.status).toBe(200);
    await me.arrayBuffer();
  } finally {
    await api.cleanup();
  }
});

test("device registration requires authentication and rejects undeclared request fields and query keys", async () => {
  const api = await spawnUploadLocksApi();
  try {
    const unauthenticated = await api.anonymous("/v2/devices", {
      installationId: "anonymous-installation",
    });
    expect(unauthenticated.status).toBe(401);
    expect(await readDevice(unauthenticated)).toEqual({
      kind: "unauthenticated",
    });
    const request = await api.session();
    for (const [path, body] of [
      [
        "/v2/devices",
        {
          installationId: "owner-installation",
          deviceId: "caller-chosen-device",
        },
      ],
      ["/v2/devices?unknown=1", { installationId: "owner-installation" }],
      ["/v2/devices", { installationId: "" }],
    ] as const) {
      const response = await request(path, body);
      expect(response.status).toBe(400);
      expect(
        parseResponse(InvalidDeviceRequest, await response.json()),
      ).toEqual({ kind: "invalid_request" });
    }
    expect(
      await api.control.db.selectFrom("devices").select("id").execute(),
    ).toHaveLength(0);
  } finally {
    await api.cleanup();
  }
});
