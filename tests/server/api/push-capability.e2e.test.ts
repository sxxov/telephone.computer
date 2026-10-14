import { PushCapabilityResult } from "@common/contracts/http/push";
import { parseResponse } from "@common/contracts/parse-response";
import { systemClock } from "@server/common/platform/clock";
import { createCapabilityVerifier } from "@server/notification-relay/capability";
import { type } from "arktype";
import { expect, test } from "bun:test";
import { capabilityKeys } from "../../support/relay-keys";
import { spawnUploadLocksApi } from "../../support/upload-locks-process";

const ROUTE = "/v2/devices/push-capability";

async function read(response: Response) {
  const result = parseResponse(PushCapabilityResult, await response.json());
  if (result instanceof type.errors || result.kind === "unsupported")
    throw new Error("Invalid push capability response");
  return { status: response.status, result };
}

test("a signed-in registered device gets a push capability the relay accepts", async () => {
  const keys = capabilityKeys();
  const api = await spawnUploadLocksApi(2, {
    PUSH_CAPABILITY_SIGNING_KEY: keys.signingKey,
    // Nothing is revoked in this test, so the relay is never called.
    NOTIFICATION_RELAY_URL: "http://127.0.0.1:9",
  });
  try {
    const session = await api.session();
    expect(await read(await session(ROUTE, undefined, "POST"))).toEqual({
      status: 409,
      result: { kind: "device_required" },
    });
    const device = await session("/v2/devices", {
      installationId: "installation-push",
    });
    const { deviceId } = (await device.json()) as { deviceId: string };
    const issued = await read(await session(ROUTE, undefined, "POST"));
    expect(issued.status).toBe(201);
    if (issued.result.kind !== "issued") throw new Error(issued.result.kind);
    expect(issued.result.expiresAt).toBe(1000 + 10 * 60_000);
    // The relay checks it with the public key alone, against its own clock.
    const verify = createCapabilityVerifier(keys.publicKey, {
      now: () => 1000,
    });
    expect(verify(`Bearer ${issued.result.capability}`)).toEqual({
      userId: api.users[0]!.userId,
      deviceId,
    });
    expect(
      createCapabilityVerifier(
        capabilityKeys().publicKey,
        systemClock,
      )(`Bearer ${issued.result.capability}`),
    ).toBeNull();
    const malformed = await session(ROUTE, { deviceId });
    expect(malformed.status).toBe(400);
    await malformed.arrayBuffer();
    const anonymous = await api.anonymous(ROUTE, undefined, "POST");
    expect(anonymous.status).toBe(401);
    await anonymous.arrayBuffer();
    expect(api.lines.join("")).not.toContain(issued.result.capability);
  } finally {
    await api.cleanup();
  }
});

test("without a signing key the API has no push capability route", async () => {
  const api = await spawnUploadLocksApi(2);
  try {
    const session = await api.session();
    const response = await session(ROUTE, undefined, "POST");
    expect(response.status).toBe(404);
    await response.arrayBuffer();
  } finally {
    await api.cleanup();
  }
});
