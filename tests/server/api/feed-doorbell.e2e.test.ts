import { RegisterDeviceResult } from "@common/contracts/http/devices";
import { PushCapabilityResult } from "@common/contracts/http/push";
import { parseResponse } from "@common/contracts/parse-response";
import { FEED_DOORBELL_MIN_INTERVAL_MS } from "@server/api/limits";
import { type } from "arktype";
import { expect, test } from "bun:test";
import { startRelayHarness } from "../../support/relay-harness";
import { capabilityKeys } from "../../support/relay-keys";
import { spawnUploadLocksApi } from "../../support/upload-locks-process";

// M4d: a change that moves a user's change feed makes the API, through its own sweep and a doorbell it signs, ask the
// notification relay to send the user's devices a payload-free FCM data message. A burst is one doorbell.

type Api = Awaited<ReturnType<typeof spawnUploadLocksApi>>;
type Session = Awaited<ReturnType<Api["session"]>>;
type Relay = Awaited<ReturnType<typeof startRelayHarness>>;

/** Registers a device for the session's user and gives it an FCM registration at the relay. */
async function phone(
  relay: r<Pick<Relay, "call">>,
  session: Session,
  installationId: string,
  token: string,
) {
  const registered = parseResponse(
    RegisterDeviceResult,
    await (await session("/v2/devices", { installationId })).json(),
  );
  if (registered instanceof type.errors || registered.kind !== "registered")
    throw new Error("Device registration failed");
  const issued = parseResponse(
    PushCapabilityResult,
    await (
      await session("/v2/devices/push-capability", undefined, "POST")
    ).json(),
  );
  if (issued instanceof type.errors || issued.kind !== "issued")
    throw new Error("Push capability refused");
  const response = await relay.call("/v2/registrations", {
    method: "POST",
    headers: {
      authorization: `Bearer ${issued.capability}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      network: "whatsapp",
      destination: { platform: "fcm", token },
    }),
  });
  expect(response.status).toBe(201);
  await response.arrayBuffer();
}

const tokensOf = (relay: r<Pick<Relay, "fcm">>) =>
  relay.fcm.calls
    .map(
      (call: r<{ body: string }>) =>
        (JSON.parse(call.body) as { message: { token: string } }).message.token,
    )
    .sort();

test("an assignment change reaches the group's phones as a payload-free FCM data message, and a burst rings once", async () => {
  const keys = capabilityKeys();
  // The relay's clock starts with the API fixture's, so the API's signed doorbells are current.
  const relay = await startRelayHarness({ keys, now: 1000 });
  let api: Api | undefined;
  try {
    api = await spawnUploadLocksApi(2, {
      PUSH_CAPABILITY_SIGNING_KEY: keys.signingKey,
      NOTIFICATION_RELAY_URL: relay.origin,
    });
    const owner = await api.session(0);
    const member = await api.session(1);
    const bystander = await api.session(2);
    await phone(relay, owner, "installation-owner", "fcm-owner");
    await phone(relay, member, "installation-member", "fcm-member");
    await phone(relay, bystander, "installation-bystander", "fcm-bystander");
    const chatKey = api.chatKeys[0]!;
    const assignment = `/v2/groups/${api.groupId}/assignments/${chatKey}`;
    const change = async (method: "PUT" | "DELETE") => {
      const response = await owner(assignment, {}, method);
      expect(response.status).toBe(200);
      await response.arrayBuffer();
    };

    await change("DELETE");
    await api.advance(1);
    await relay.logs("doorbell.rung", 2);
    // The owner and the member are in the group; the bystander is not.
    expect(tokensOf(relay)).toEqual(["fcm-member", "fcm-owner"]);
    for (const call of relay.fcm.calls) {
      const { message } = JSON.parse(call.body) as {
        message: { data: unknown; android: { priority: string } };
      };
      // Nothing but the type: no group, chat, user or device id.
      expect(message.data).toEqual({ type: "feed" });
      expect(message.android.priority).toBe("NORMAL");
      for (const secret of [
        api.groupId,
        chatKey,
        ...api.users.map((user: r<{ userId: string }>) => user.userId),
      ])
        expect(call.body).not.toContain(secret);
    }

    // A burst of changes inside the interval is one more doorbell per phone, sent once the interval has passed.
    await change("PUT");
    await change("DELETE");
    await change("PUT");
    await api.advance(1);
    await api.advance(FEED_DOORBELL_MIN_INTERVAL_MS);
    await relay.logs("doorbell.rung", 4);
    expect(tokensOf(relay)).toEqual([
      "fcm-member",
      "fcm-member",
      "fcm-owner",
      "fcm-owner",
    ]);
    const feeds = await api.control.db
      .selectFrom("change_feeds")
      .select(["head_seq", "rung_seq", "rung_at"])
      .where("user_id", "in", [api.users[0]!.userId, api.users[1]!.userId])
      .execute();
    // Each member's feed moved four times and is rung through its head, at the tick that waited out the interval.
    const rungAt = 1002 + FEED_DOORBELL_MIN_INTERVAL_MS;
    expect(feeds).toEqual([
      { head_seq: 4, rung_seq: 4, rung_at: rungAt },
      { head_seq: 4, rung_seq: 4, rung_at: rungAt },
    ]);
    // Nothing secret reaches either log.
    for (const line of [...api.lines, ...relay.lines])
      expect(line).not.toContain("fcm-owner");
  } finally {
    try {
      await api?.cleanup();
    } finally {
      await relay.close();
    }
  }
});
