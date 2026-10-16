import { afterEach, expect, test } from "bun:test";
import type {
  SearchMatch,
  SearchMessagesResponse,
} from "@common/contracts/native/search";
import { findSearchedChat } from "../../../packages/client/messenger/src/features/search/searched-chat";
import {
  mergeMatches,
  type SearchRow,
} from "../../../packages/client/messenger/src/features/search/merge";
import { applyChange } from "../../../packages/client/messenger/src/native/changes";
import { messageSearchQuery } from "../../../packages/client/messenger/src/native/queries";
import {
  createReadModel,
  readModelKeys,
} from "../../../packages/client/messenger/src/native/read-model";
import { queryHarness, readAll, type Result } from "./query.support";
import {
  FakeDevice,
  chat,
  chatKeyOf,
  connection,
  message,
} from "./read-model.support";

const whatsapp = connection("whatsapp");
const instagram = connection("instagram");
const harness = queryHarness();
afterEach(() => harness.reset());

// Chat 1 holds four newer messages with a "k" but not "kafe", so a bounded
// read of four candidates finds nothing and returns a cursor past them.
function device(): FakeDevice {
  const fake = new FakeDevice();
  fake.open.set("whatsapp", whatsapp);
  fake.chats.set("whatsapp", [chat("whatsapp", 1, 9), chat("whatsapp", 2, 3)]);
  fake.timelines.set(chatKeyOf(1), [
    message(9, { text: "kopi" }),
    message(8, { text: "kek" }),
    message(7, { text: "kedai" }),
    message(6, { text: "kuih" }),
    message(5, { text: "kafe esok" }),
    message(4, { text: "Kafe pagi" }),
  ]);
  fake.timelines.set(chatKeyOf(2), [message(3, { text: "KAFE Ali" })]);
  return fake;
}

function sequences(result: r<Result>): string[] {
  return ((result.data?.pages ?? []) as SearchMessagesResponse[]).flatMap(
    (page: r<SearchMessagesResponse>) =>
      page.matches.map((match: r<SearchMatch>) => match.event.sequence),
  );
}

test("a search reads its matches newest first by native cursor, through a page its bounded read left empty", async () => {
  const fake = device();
  const readModel = createReadModel(fake.native);
  const observer = harness.mount(
    messageSearchQuery(readModel, whatsapp, null, "kafe"),
  );
  await readAll(observer);
  expect(sequences(observer.getCurrentResult())).toEqual(["5", "4", "3"]);
  const calls = fake.callsFor("searchMessages");
  expect(calls.map((call) => call.request.cursor)).toEqual([
    undefined,
    "6",
    "4",
  ]);
  expect(calls[0]?.request).toEqual({ ...whatsapp, query: "kafe" });
  const pages = observer.getCurrentResult().data?.pages as
    SearchMessagesResponse[] | undefined;
  expect(pages?.[0]?.matches).toEqual([]);
});

test("a search of one chat names it and finds that chat's messages only", async () => {
  const fake = device();
  const observer = harness.mount(
    messageSearchQuery(
      createReadModel(fake.native),
      whatsapp,
      chatKeyOf(2),
      "kafe",
    ),
  );
  await readAll(observer);
  expect(sequences(observer.getCurrentResult())).toEqual(["3"]);
  expect(fake.callsFor("searchMessages")[0]?.request).toEqual({
    ...whatsapp,
    query: "kafe",
    chatKey: chatKeyOf(2),
  });
});

test("a change marks the connection's searches stale without reading them", async () => {
  const fake = device();
  const readModel = createReadModel(fake.native);
  const observer = harness.mount(
    messageSearchQuery(readModel, whatsapp, null, "kafe"),
  );
  await readAll(observer);
  const reads = fake.callsFor("searchMessages").length;
  await applyChange(harness.client(), readModel, {
    ...whatsapp,
    chatKeys: [chatKeyOf(1)],
    maxSequence: "10",
  });
  expect(fake.callsFor("searchMessages")).toHaveLength(reads);
  const state = harness
    .client()
    .getQueryCache()
    .find({
      queryKey: readModelKeys.search(whatsapp, null, "kafe"),
      exact: true,
    })?.state as { isInvalidated?: boolean } | undefined;
  expect(state?.isInvalidated).toBe(true);
});

test("a searched chat opens from its cached matches, never from another connection's", async () => {
  const fake = device();
  const observer = harness.mount(
    messageSearchQuery(createReadModel(fake.native), whatsapp, null, "kafe"),
  );
  await readAll(observer);
  // The harness types only the parts of the QueryClient that changes use.
  const cache = harness.client() as unknown as Parameters<
    typeof findSearchedChat
  >[0];
  expect(findSearchedChat(cache, whatsapp, chatKeyOf(2))).toEqual({
    network: "whatsapp",
    accountId: "account",
    conversationId: "chat-2",
    title: "Chat 2",
  });
  expect(findSearchedChat(cache, whatsapp, chatKeyOf(7))).toBeNull();
  expect(findSearchedChat(cache, instagram, chatKeyOf(2))).toBeNull();
});

function matched(index: number, sequence: number, minute: number): SearchMatch {
  const summary = chat("whatsapp", index, null);
  return {
    chatKey: summary.chatKey,
    accountId: summary.accountId,
    conversationId: summary.conversationId,
    title: summary.title,
    event: message(sequence, {
      sentAt: new Date(Date.UTC(2026, 9, 1, 12, minute)).toISOString(),
    }),
  };
}

test("matches from every connection interleave by send time, keep their own order and wait for a connection with more", () => {
  const ours = { version: 1 as const, ...whatsapp };
  const theirs = { version: 1 as const, ...instagram };
  const merged = mergeMatches([
    {
      connection: ours,
      matches: [matched(1, 9, 30), matched(1, 8, 10), matched(1, 8, 10)],
      more: false,
    },
    { connection: theirs, matches: [matched(2, 5, 20)], more: true },
  ]);
  expect(merged.rows.map((row: r<SearchRow>) => row.key)).toEqual([
    `whatsapp:${chatKeyOf(1)}:9`,
    `instagram:${chatKeyOf(2)}:5`,
  ]);
  expect(merged.waiting).toEqual([1]);
  const done = mergeMatches([
    {
      connection: ours,
      matches: [matched(1, 9, 30), matched(1, 8, 10), matched(1, 8, 10)],
      more: false,
    },
    { connection: theirs, matches: [matched(2, 5, 20)], more: false },
  ]);
  expect(
    done.rows.map((row: r<SearchRow>) => row.match.event.sequence),
  ).toEqual(["9", "5", "8"]);
  expect(done.waiting).toEqual([]);
});
