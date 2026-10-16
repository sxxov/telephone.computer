import { InvalidDeviceRequest } from "@common/contracts/http/devices";
import {
  ListDevicesResult,
  RegisterDeviceResult,
} from "@common/contracts/http/devices";
import { Unauthenticated } from "@common/contracts/http/errors";
import {
  InvalidMeRequest,
  Me,
  UpdateMeResult,
} from "@common/contracts/http/me";
import { parseResponse } from "@common/contracts/parse-response";
import { type, type Type } from "arktype";
import { expect, test } from "bun:test";
import { DEVICE_ACTIVE_TOUCH_MS } from "@server/common/control-db/limits";
import { spawnUploadLocksApi } from "../../support/upload-locks-process";

// The profile a person goes by and the details of their devices, through the real API (M13).

async function answer<S extends Type>(
  response: Response,
  schema: S,
  status: number,
): Promise<S["infer"]> {
  expect(response.status).toBe(status);
  const body = parseResponse(schema, await response.json()) as unknown;
  if (body instanceof type.errors) throw new Error("Invalid response");
  return body as S["infer"];
}

test("a person reads and sets the name they go by, and only their own", async () => {
  const api = await spawnUploadLocksApi();
  try {
    const phone = await api.session(0);
    const tablet = await api.session(0);
    const other = await api.session(1);
    const before = await answer(await phone("/v2/me"), Me, 200);
    expect(before.name).toBe("Synthetic group member");
    // Leading and trailing space is removed; the answer is the account as it now reads.
    const renamed = await answer(
      await phone("/v2/me", { name: "  Aisha Rahman " }, "PATCH"),
      UpdateMeResult,
      200,
    );
    expect(renamed).toEqual({ ...before, name: "Aisha Rahman" });
    // Another phone of the same person reads it, and nobody else's name moved.
    expect((await answer(await tablet("/v2/me"), Me, 200)).name).toBe(
      "Aisha Rahman",
    );
    expect((await answer(await other("/v2/me"), Me, 200)).name).toBe(
      "Synthetic group member",
    );
    expect(
      await api.control.db.selectFrom("user").select(["id", "name"]).execute(),
    ).toContainEqual({ id: api.users[0]!.userId, name: "Aisha Rahman" });
    // A name from the person's own script is kept whole.
    expect(
      (
        await answer(
          await phone("/v2/me", { name: "陈美玲" }, "PATCH"),
          UpdateMeResult,
          200,
        )
      ).name,
    ).toBe("陈美玲");
  } finally {
    await api.cleanup();
  }
}, 60_000);

test("a name that is blank, too long or not alone is refused and changes nothing", async () => {
  const api = await spawnUploadLocksApi();
  try {
    const phone = await api.session(0);
    for (const body of [
      { name: "" },
      { name: "   " },
      { name: "x".repeat(121) },
      { name: "Aisha", email: "aisha@example.test" },
      { name: 7 },
      {},
    ])
      expect(
        await answer(
          await phone("/v2/me", body, "PATCH"),
          InvalidMeRequest,
          400,
        ),
      ).toEqual({ kind: "invalid_request" });
    expect((await answer(await phone("/v2/me"), Me, 200)).name).toBe(
      "Synthetic group member",
    );
    // Signed out, there is no one to rename.
    expect(
      await answer(
        await api.anonymous("/v2/me", { name: "Nobody" }, "PATCH"),
        Unauthenticated,
        401,
      ),
    ).toEqual({ kind: "unauthenticated" });
  } finally {
    await api.cleanup();
  }
}, 60_000);

test("devices list the model they reported and when they were last active", async () => {
  const api = await spawnUploadLocksApi();
  try {
    const phone = await api.session(0);
    const tablet = await api.session(0);
    const registered = await answer(
      await phone("/v2/devices", {
        installationId: "installation-phone",
        model: " Pixel 8 ",
      }),
      RegisterDeviceResult,
      201,
    );
    if (registered.kind !== "registered") throw new Error(registered.kind);
    await advance(api, 60_000);
    const second = await answer(
      await tablet("/v2/devices", { installationId: "installation-tablet" }),
      RegisterDeviceResult,
      201,
    );
    if (second.kind !== "registered") throw new Error(second.kind);
    const list = async () => {
      const page = await answer(
        await phone("/v2/devices"),
        ListDevicesResult,
        200,
      );
      if (page.kind !== "devices") throw new Error(page.kind);
      return page.items;
    };
    expect(await list()).toEqual([
      {
        deviceId: registered.deviceId,
        createdAt: 1000,
        model: "Pixel 8",
        lastActiveAt: 1000,
        current: true,
      },
      {
        deviceId: second.deviceId,
        createdAt: 61_000,
        model: null,
        lastActiveAt: 61_000,
        current: false,
      },
    ]);
    // A confirm is a heartbeat that keeps the model when it sends none.
    await advance(api, 1_000);
    await answer(
      await phone("/v2/devices", { installationId: "installation-phone" }),
      RegisterDeviceResult,
      200,
    );
    // Any request from a device, once the touch window has passed, moves its time and no other device's.
    const now = await advance(api, DEVICE_ACTIVE_TOUCH_MS);
    expect((await answer(await tablet("/v2/me"), Me, 200)).userId).toBe(
      api.users[0]!.userId,
    );
    const stored = async () =>
      (
        await api.control.db
          .selectFrom("devices")
          .select(["id", "last_active_at"])
          .orderBy("id")
          .execute()
      ).map((row) => row.last_active_at);
    expect(await stored()).toEqual([62_000, now]);
    // Listing is a request too: the phone that asks is the one that moves.
    expect(await list()).toEqual([
      expect.objectContaining({ model: "Pixel 8", lastActiveAt: now }),
      expect.objectContaining({ model: null, lastActiveAt: now }),
    ]);
  } finally {
    await api.cleanup();
  }
}, 60_000);

test("a model that is blank or too long is refused", async () => {
  const api = await spawnUploadLocksApi();
  try {
    const phone = await api.session(0);
    for (const model of ["", "   ", "m".repeat(65), 8])
      expect(
        await answer(
          await phone("/v2/devices", {
            installationId: "installation-x",
            model,
          }),
          InvalidDeviceRequest,
          400,
        ),
      ).toEqual({ kind: "invalid_request" });
    expect(
      await api.control.db.selectFrom("devices").select("id").execute(),
    ).toEqual([]);
  } finally {
    await api.cleanup();
  }
}, 60_000);

function advance(
  api: r<Pick<Awaited<ReturnType<typeof spawnUploadLocksApi>>, "advance">>,
  ms: number,
) {
  return api.advance(ms);
}
