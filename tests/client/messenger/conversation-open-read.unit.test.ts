import { afterEach, expect, test } from "bun:test";
import type {
  Profile,
  ReadTimelineResponse,
} from "@common/contracts/native/read-model";
import { sendsQuery } from "../../../packages/client/messenger/src/features/composer/sends-query";
import {
  replyableQuery,
  timelineRange,
} from "../../../packages/client/messenger/src/features/conversation/replyable";
import { timelineEvents } from "../../../packages/client/messenger/src/features/conversation/timeline";
import { applyChange } from "../../../packages/client/messenger/src/native/changes";
import { readChatOpening } from "../../../packages/client/messenger/src/features/conversation/open-read";
import {
  chatFeaturesQuery,
  profilesQuery,
  quotedQuery,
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
import { scriptedClient } from "./api.support";
import { memoriesForMessagesQuery } from "../../../packages/client/messenger/src/features/memories/queries";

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
  // The saved sends are read with the page: none are saved here.
  fake.extensions.push((method: string) =>
    method === "listSends" ? { records: [], nextBeforeSeq: null } : undefined,
  );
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

test("the user's saved sends are read with the page, as the query the screen asks, so a send still waiting from before is in the first render's rows (C146)", async () => {
  const fake = device();
  const readModel = createReadModel(fake.native);
  const client = clientOf();
  await readChatOpening(client, readModel, {
    connection: whatsapp,
    chatKey: KEY,
    chat: CHAT,
  });
  expect(
    dataOf(sendsQuery(readModel, whatsapp, KEY, CHAT).queryKey),
  ).toBeDefined();
});

test("a chat in a Space has its replyable targets read ahead with the account, over the page's range and as the query the screen asks, so its first open already knows its groups; a chat in none reads none", async () => {
  const fake = device();
  const readModel = createReadModel(fake.native);
  const client = clientOf();
  const { client: api, sent } = scriptedClient(() =>
    Response.json({
      kind: "replyable",
      accessEpoch: 1,
      items: [
        {
          sourceMessageId: "message-3",
          targetKey: "a".repeat(64),
          sentAt: "2026-10-01T08:00:00.000Z",
        },
      ],
      next: null,
      watermark: null,
    }),
  );
  const opening = { connection: whatsapp, chatKey: KEY, chat: CHAT };
  // No Space: nothing is asked of the server for its groups.
  await readChatOpening(client, readModel, opening, { api, userId: "user-1" });
  expect(sent.some((request) => request.url.includes("replyable"))).toBe(false);
  await readChatOpening(
    client,
    readModel,
    { ...opening, groupId: "space-1" },
    { api, userId: "user-1" },
  );
  const asked = sent.filter((request) => request.url.includes("replyable"));
  expect(asked).toHaveLength(1);
  const range = timelineRange(
    KEY,
    timelineEvents(
      (
        dataOf(timelineQuery(readModel, whatsapp, KEY).queryKey) as {
          pages: ReadTimelineResponse[];
        }
      ).pages,
    ),
  );
  expect(
    dataOf(
      replyableQuery(api, { userId: "user-1", groupId: "space-1" }, range!)
        .queryKey,
    ),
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

test("a reply whose target is older than the first page has it read by reference with the page, and its sender's profile in the same read as everyone else's (V20)", async () => {
  const fake = device();
  // Newest first, more than one page: the newest message replies to the oldest, which the first page does not hold.
  const events = Array.from({ length: 130 }, (_, index) =>
    message(130 - index, {
      senderId: index % 2 === 0 ? "ana" : "ben",
      ...(index === 0
        ? { replyTo: { messageId: "message-1", partId: null } }
        : {}),
    }),
  );
  events[129] = message(1, { senderId: "wei" });
  fake.timelines.set(KEY, events);
  fake.profiles.set("wei", {
    userId: "wei",
    name: "Wei",
    businessName: null,
    pushName: null,
    phone: null,
    avatar: null,
  });
  const readModel = createReadModel(fake.native);
  await readChatOpening(clientOf(), readModel, {
    connection: whatsapp,
    chatKey: KEY,
    chat: CHAT,
  });
  expect(fake.callsFor("readMessages")).toHaveLength(1);
  const quoted = dataOf(
    quotedQuery(readModel, whatsapp, KEY, ["message-1"]).queryKey,
  ) as readonly { messageId: string }[] | undefined;
  expect(quoted?.map((event) => event.messageId)).toEqual(["message-1"]);
  // The quote's sender is named in the one profile read the screen's `useSenders` asks for.
  expect(
    dataOf(profilesQuery(readModel, whatsapp, ["ana", "ben", "wei"]).queryKey),
  ).toHaveLength(3);
});

test("a page whose replies all quote loaded messages reads no quoted message", async () => {
  const fake = device();
  const readModel = createReadModel(fake.native);
  await readChatOpening(clientOf(), readModel, {
    connection: whatsapp,
    chatKey: KEY,
    chat: CHAT,
  });
  expect(fake.callsFor("readMessages")).toHaveLength(0);
});

test("a quoted message is read again when a change names its chat, so an edited or removed one is quoted as it now is", async () => {
  const fake = device();
  fake.timelines.set(KEY, [
    message(2, { senderId: "ana", text: "Edited words" }),
    message(1, { senderId: "ben", text: "First words" }),
  ]);
  const readModel = createReadModel(fake.native);
  const query = quotedQuery(readModel, whatsapp, KEY, ["message-1"]);
  const shown = harness.watch(query);
  expect(
    (
      (await harness.client().fetchQuery(query)) as readonly { text: string }[]
    ).map((event) => event.text),
  ).toEqual(["First words"]);
  fake.timelines.set(KEY, [
    message(2, { senderId: "ana" }),
    message(1, { senderId: "ben", text: "Edited first words" }),
  ]);
  await applyChange(harness.client(), readModel, {
    ...whatsapp,
    chatKeys: [KEY],
    maxSequence: null,
  });
  expect(
    (shown.getCurrentResult().data as readonly { text: string }[])[0]?.text,
  ).toBe("Edited first words");
});

test("with a signed-in account the newest block's memory marks are read in the same chain, as the query the screen's reader asks, so a cold open draws its marks in the first frame", async () => {
  const fake = device();
  const readModel = createReadModel(fake.native);
  const client = clientOf();
  const { client: api, sent } = scriptedClient(() =>
    Response.json({
      kind: "sources",
      items: [{ sourceMessageId: "message-3", count: 0, memories: [] }],
      coverage: { sharedMembers: 0, sharedMembersRead: 0, truncated: false },
    }),
  );
  const chatKey = "c".repeat(64);
  fake.timelines.set(chatKey, fake.timelines.get(KEY) ?? []);
  await readChatOpening(
    client,
    readModel,
    { connection: whatsapp, chatKey, chat: CHAT },
    { api, userId: "user-1" },
  );
  // One request, the ids in the screen's own order (oldest first), the same query key the reader asks: it finds the answer in hand.
  expect(sent).toHaveLength(1);
  expect(new URL(sent[0]!.url).pathname).toBe("/v2/memories/by-sources");
  expect(JSON.parse(sent[0]!.body!).sourceMessageIds).toEqual([
    "message-1",
    "message-2",
    "message-3",
  ]);
  expect(
    dataOf(
      memoriesForMessagesQuery(api, "user-1", chatKey, [
        "message-1",
        "message-2",
        "message-3",
      ]).queryKey,
    ),
  ).toBeDefined();
  // Nobody signed in: no mark is asked for.
  const none = scriptedClient(() => Response.json({}));
  await readChatOpening(
    client,
    readModel,
    { connection: whatsapp, chatKey, chat: CHAT },
    null,
  );
  expect(none.sent).toHaveLength(0);
});
