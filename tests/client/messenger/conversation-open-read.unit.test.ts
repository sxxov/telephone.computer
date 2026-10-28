import { afterEach, expect, test } from "bun:test";
import type { Profile } from "@common/contracts/native/read-model";
import { readChatOpening } from "../../../packages/client/messenger/src/features/conversation/open-read";
import {
  chatFeaturesQuery,
  profilesQuery,
  reactionsQuery,
  starsQuery,
  timelineQuery,
} from "../../../packages/client/messenger/src/native/queries";
import { createReadModel } from "../../../packages/client/messenger/src/native/read-model";
import {
  FakeDevice,
  chatKeyOf,
  connection,
  message,
} from "./read-model.support";
import { queryHarness } from "./query.support";

// A conversation opened from a cold start finds its first paint's reads started at the tap and, within the tap's budget,
// done: its messages, its senders' names, the newest block's reactions and stars (C146).

const whatsapp = connection("whatsapp");
const harness = queryHarness();
afterEach(() => harness.reset());

/** The app's own TanStack client, as the opening chain takes it. */
const clientOf = () =>
  harness.client() as unknown as Parameters<typeof readChatOpening>[0];
const dataOf = (key: readonly unknown[]) => harness.client().getQueryData(key);
const KEY = chatKeyOf(1);
const CHAT = { accountId: "account", conversationId: "room" } as const;

const FEATURES = {
  description: null,
  disappearing: null,
  encryption: null,
  permissions: null,
  invite: false,
  leave: false,
  report: false,
  reactions: { allowed: [] },
  deleteForMe: false,
  star: true,
  messageInfo: false,
};

function device(features: r<Record<string, unknown>> = FEATURES) {
  const fake = new FakeDevice();
  fake.open.set("whatsapp", whatsapp);
  fake.timelines.set(KEY, [
    message(3, { senderId: "ana" }),
    message(2, { senderId: "ben" }),
    message(1, { senderId: "ana" }),
  ]);
  const profile = (userId: string, name: string): Profile => ({
    userId,
    name,
    businessName: null,
    pushName: null,
    phone: null,
    avatar: null,
  });
  fake.profiles.set("ana", profile("ana", "Ana"));
  fake.profiles.set("ben", profile("ben", "Ben"));
  fake.extensions.push((method: string) => {
    if (method === "readChatFeatures") return features;
    if (method === "readReactions") return { messages: [] };
    if (method === "readStars") return { starred: [] };
    return undefined;
  });
  return fake;
}

test("the tap's chain reads the page, then the senders' profiles and the newest block's reactions and stars, as the queries the screen asks", async () => {
  const fake = device();
  const readModel = createReadModel(fake.native);
  const client = clientOf();
  await readChatOpening(client, readModel, {
    connection: whatsapp,
    chatKey: KEY,
    chat: CHAT,
  });
  // The screen reads the newest block in its own order, oldest first (`timelineEvents`): the read is keyed by its ids in it.
  const ids = ["message-1", "message-2", "message-3"];
  expect(
    dataOf(timelineQuery(readModel, whatsapp, KEY).queryKey),
  ).toBeDefined();
  // The senders, sorted and once each: the screen's `useSenders` asks for exactly this set.
  expect(
    dataOf(profilesQuery(readModel, whatsapp, ["ana", "ben"]).queryKey),
  ).toHaveLength(2);
  expect(
    dataOf(chatFeaturesQuery(readModel, whatsapp, KEY, CHAT).queryKey),
  ).toBeDefined();
  expect(
    dataOf(reactionsQuery(readModel, whatsapp, KEY, ids).queryKey),
  ).toBeDefined();
  expect(
    dataOf(starsQuery(readModel, whatsapp, KEY, ids).queryKey),
  ).toBeDefined();
});

test("a chat whose source takes neither reactions nor stars reads neither, and a chat opened again reads nothing twice", async () => {
  const fake = device({ ...FEATURES, reactions: null, star: false });
  const readModel = createReadModel(fake.native);
  const client = clientOf();
  const opening = { connection: whatsapp, chatKey: KEY, chat: CHAT } as const;
  await readChatOpening(client, readModel, opening);
  expect(fake.callsFor("readReactions")).toHaveLength(0);
  expect(fake.callsFor("readStars")).toHaveLength(0);
  const before = fake.calls.length;
  await readChatOpening(client, readModel, opening);
  expect(fake.calls.length).toBe(before);
});

test("a page that cannot be read ends the chain without throwing: the screen asks again and shows the failure", async () => {
  const fake = device();
  fake.open.clear();
  const readModel = createReadModel(fake.native);
  const client = clientOf();
  await readChatOpening(client, readModel, {
    connection: whatsapp,
    chatKey: KEY,
    chat: CHAT,
  });
  expect(fake.callsFor("getProfiles")).toHaveLength(0);
});
