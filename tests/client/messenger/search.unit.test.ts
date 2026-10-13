import { afterEach, expect, mock, test } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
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

// React Native and FlashList do not load outside the app; the components are
// rendered to host elements by calling them, which their render-only design
// (AP-21) allows.
const source = (path: string) =>
  fileURLToPath(
    new URL(`../../../packages/client/messenger/src/${path}`, import.meta.url),
  );
const resultsFile = source("features/search/components/SearchResults.tsx");
const resolved = (specifier: string) =>
  realpathSync(Bun.resolveSync(specifier, resultsFile));
await mock.module(resolved("react-native"), () => ({
  View: "View",
  Text: "Text",
  Pressable: "Pressable",
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
}));
await mock.module(resolved("@shopify/flash-list"), () => ({
  FlashList: "FlashList",
}));
type Component = (props: r<Record<string, unknown>>) => unknown;
const { SearchResults } = (await import(resultsFile)) as {
  SearchResults: Component;
};

type Node = { type: unknown; props: Record<string, unknown> };

function isNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null && "props" in value;
}

function render(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(render);
  if (!isNode(value)) return value;
  if (typeof value.type === "function")
    return render((value.type as (props: unknown) => unknown)(value.props));
  return {
    type: value.type,
    props: { ...value.props, children: render(value.props.children) },
  };
}

function text(value: unknown): string {
  if (typeof value === "string" || typeof value === "number")
    return String(value);
  if (Array.isArray(value)) return value.map(text).join("");
  return isNode(value) ? text(value.props.children) : "";
}

function pressables(value: unknown): Node[] {
  if (Array.isArray(value)) return value.flatMap(pressables);
  if (!isNode(value)) return [];
  return [
    ...(value.type === "Pressable" ? [value] : []),
    ...pressables(value.props.children),
  ];
}

const rows = mergeMatches([
  {
    connection: { version: 1, ...whatsapp },
    matches: [
      matched(1, 9, 30),
      { ...matched(2, 8, 10), title: null },
      {
        ...matched(1, 7, 5),
        event: { ...message(7), text: "", removed: true },
      },
    ],
    more: false,
  },
]).rows;

function results(overrides: r<Record<string, unknown>> = {}) {
  const opened: r<SearchRow>[] = [];
  const counts = { loads: 0, retries: 0 };
  const element = SearchResults({
    rows,
    now: Date.parse("2026-10-13T12:00:00Z"),
    idle: false,
    searching: false,
    hasMore: false,
    loadingMore: false,
    failed: [],
    indexing: false,
    onOpen: (row: r<SearchRow>) => opened.push(row),
    onLoadMore: () => {
      counts.loads += 1;
    },
    onRetry: () => {
      counts.retries += 1;
    },
    ...overrides,
  });
  if (!isNode(element) || element.type !== "FlashList")
    throw new Error("Expected a FlashList");
  return { props: element.props, opened, counts };
}

test("results show each match's chat, network, time and text, and open the one pressed", () => {
  const { props, opened } = results();
  expect(props.data).toBe(rows);
  const renderItem = props.renderItem as (info: unknown) => unknown;
  const first = render(renderItem({ item: rows[0], index: 0 }));
  expect(text(first)).toContain("Chat 1");
  expect(text(first)).toContain("WhatsApp");
  expect(text(first)).toContain("1 Oct");
  expect(text(first)).toContain("text 9");
  expect(pressables(first)[0]?.props.accessibilityLabel).toBe(
    "Chat 1, WhatsApp, 1 Oct",
  );
  (pressables(first)[0]?.props.onPress as () => void)();
  expect(opened).toEqual(rows.slice(0, 1));
  // No title: the conversation id; a removed message shows no text.
  expect(text(render(renderItem({ item: rows[1], index: 1 })))).toContain(
    "chat-2",
  );
  expect(text(render(renderItem({ item: rows[2], index: 2 })))).toContain(
    "Message removed",
  );
});

test("results say what is happening when they are empty", () => {
  const empty = (overrides: r<Record<string, unknown>>) =>
    text(render(results({ rows: [], ...overrides }).props.ListEmptyComponent));
  expect(empty({ idle: true })).toBe("Search the messages on this phone.");
  expect(empty({ searching: true })).toBe("Searching…");
  expect(empty({})).toBe("No messages match.");
  expect(empty({ hasMore: true })).toBe("");
});

test("results read on at their end, show progress and report indexing and failures", () => {
  const more = results({ hasMore: true });
  (more.props.onEndReached as () => void)();
  (
    pressables(render(more.props.ListFooterComponent))[0]?.props
      .onPress as () => void
  )();
  expect(more.counts.loads).toBe(2);
  const loading = results({ hasMore: true, loadingMore: true });
  expect(loading.props.onEndReached).toBeUndefined();
  expect(text(render(loading.props.ListFooterComponent))).toBe(
    "Searching older messages…",
  );
  expect(render(results().props.ListFooterComponent)).toBeNull();

  const reported = results({ indexing: true, failed: ["instagram"] });
  const header = render(reported.props.ListHeaderComponent);
  expect(text(header)).toContain("still being added to search");
  expect(text(header)).toContain("Instagram messages could not be searched");
  (pressables(header)[0]?.props.onPress as () => void)();
  expect(reported.counts.retries).toBe(1);
});
