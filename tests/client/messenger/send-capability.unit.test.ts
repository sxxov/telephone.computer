import { afterEach, expect, test } from "bun:test";
import type { ReadSendCapabilityResponse } from "@common/contracts/native/send";
import {
  composerCapability,
  NO_CAPABILITY,
} from "../../../packages/client/messenger/src/features/composer/capability";
import { linkingAvailable } from "../../../packages/client/messenger/src/features/connections/meta-availability";
import { applyChange } from "../../../packages/client/messenger/src/native/changes";
import { sendCapabilityQuery } from "../../../packages/client/messenger/src/native/queries";
import { createReadModel } from "../../../packages/client/messenger/src/native/read-model";
import { queryHarness } from "./query.support";
import { FakeDevice, chatKeyOf, connection } from "./read-model.support";

// What a chat takes from the app (M15): the runtime's read of its room
// features decides the composer, Reply and the attach menu, not the network.

const attachChoices = (capability: r<ReadSendCapabilityResponse>) =>
  composerCapability(capability).attachChoices;
const harness = queryHarness();
afterEach(() => harness.reset());

const messenger = {
  canSend: true,
  canReply: true,
  attachmentKinds: ["image", "video", "audio", "file"],
} satisfies ReadSendCapabilityResponse;
const instagram = {
  canSend: true,
  canReply: true,
  attachmentKinds: ["image", "video", "audio"],
} satisfies ReadSendCapabilityResponse;
const whatsapp = {
  canSend: true,
  canReply: true,
  attachmentKinds: ["image", "video", "audio", "file", "location"],
} satisfies ReadSendCapabilityResponse;

test("until the runtime answers a chat takes nothing", () => {
  expect(NO_CAPABILITY).toEqual({
    canSend: false,
    canReply: false,
    attachmentKinds: [],
  });
  expect(attachChoices(NO_CAPABILITY)).toEqual([]);
});

test("the attach menu follows the kinds a chat takes", () => {
  expect(attachChoices(whatsapp)).toEqual(["photo", "file", "location"]);
  // Messenger takes no place; Instagram takes no document either.
  expect(attachChoices(messenger)).toEqual(["photo", "file"]);
  expect(attachChoices(instagram)).toEqual(["photo"]);
  // The photo picker gives images and videos, so either kind offers it.
  expect(attachChoices({ ...instagram, attachmentKinds: ["video"] })).toEqual([
    "photo",
  ]);
  expect(attachChoices({ ...instagram, attachmentKinds: ["audio"] })).toEqual(
    [],
  );
  // A chat that takes no messages offers nothing, whatever the kinds say.
  expect(attachChoices({ ...whatsapp, canSend: false })).toEqual([]);
});

test("the composer, Reply and the attach menu each follow the capability", () => {
  expect(composerCapability(instagram)).toEqual({
    sends: true,
    canReply: true,
    attachChoices: ["photo"],
  });
  // A chat that takes replies but no messages takes no reply: there is nothing to send it with.
  expect(composerCapability({ ...whatsapp, canSend: false })).toEqual({
    sends: false,
    canReply: false,
    attachChoices: [],
  });
  // A chat that takes messages and no replies keeps its composer without Reply.
  expect(composerCapability({ ...messenger, canReply: false })).toEqual({
    sends: true,
    canReply: false,
    attachChoices: ["photo", "file"],
  });
  expect(composerCapability(NO_CAPABILITY).sends).toBe(false);
});

test("Messenger sign-in stays gated while a linked Messenger chat's composer follows its capability", () => {
  expect(linkingAvailable("facebook_messenger")).toBe(false);
  expect(linkingAvailable("facebook_messenger", true)).toBe(true);
  expect(linkingAvailable("instagram")).toBe(true);
  expect(composerCapability(messenger).sends).toBe(true);
});

const instagramConnection = connection("instagram");
const peer = { accountId: "100000000001", conversationId: "200000000001" };

function setup() {
  const fake = new FakeDevice();
  fake.open.set("instagram", instagramConnection);
  fake.capabilities.set(
    `instagram:${peer.accountId}:${peer.conversationId}`,
    instagram,
  );
  return { fake, readModel: createReadModel(fake.native) };
}

test("a chat's capability is read once per chat, from the runtime, under the open connection", async () => {
  const { fake, readModel } = setup();
  const key = chatKeyOf(1);
  const query = sendCapabilityQuery(readModel, instagramConnection, key, peer);
  expect(await harness.client().fetchQuery(query)).toEqual(instagram);
  expect(await harness.client().fetchQuery(query)).toEqual(instagram);
  expect(fake.callsFor("readSendCapability")).toEqual([
    {
      network: "instagram",
      method: "readSendCapability",
      request: { ...instagramConnection, ...peer },
    },
  ]);
  // A chat the runtime holds nothing for takes nothing.
  const other = sendCapabilityQuery(
    readModel,
    instagramConnection,
    chatKeyOf(2),
    {
      ...peer,
      conversationId: "200000000002",
    },
  );
  expect(await harness.client().fetchQuery(other)).toEqual(NO_CAPABILITY);
});

test("a change naming a chat reads what it takes again, and no other chat's", async () => {
  const { fake, readModel } = setup();
  const named = chatKeyOf(1);
  const quiet = chatKeyOf(2);
  const open = sendCapabilityQuery(readModel, instagramConnection, named, peer);
  const other = sendCapabilityQuery(
    readModel,
    instagramConnection,
    quiet,
    peer,
  );
  const shown = harness.watch(open);
  harness.watch(other);
  await harness.client().fetchQuery(open);
  await harness.client().fetchQuery(other);
  expect(fake.callsFor("readSendCapability")).toHaveLength(2);

  // The source gives the chat room features it did not have: the next read says so.
  fake.capabilities.set(`instagram:${peer.accountId}:${peer.conversationId}`, {
    ...instagram,
    canReply: false,
  });
  await applyChange(harness.client(), readModel, {
    ...instagramConnection,
    chatKeys: [named],
    maxSequence: null,
  });
  expect(fake.callsFor("readSendCapability")).toHaveLength(3);
  expect(shown.getCurrentResult().data).toEqual({
    ...instagram,
    canReply: false,
  });
});
