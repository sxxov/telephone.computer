import { expect, test } from "bun:test";
import type { SearchMatch } from "@common/contracts/native/search";
import { searchItems } from "../../../packages/client/messenger/src/features/search/items";
import type { SearchRow } from "../../../packages/client/messenger/src/features/search/merge";
import {
  recentScope,
  recentSearches,
} from "../../../packages/client/messenger/src/features/search/recent";
import {
  sortMemories,
  sortRows,
} from "../../../packages/client/messenger/src/features/search/results";
import {
  connectionFor,
  scopeChatOf,
} from "../../../packages/client/messenger/src/features/search/scope";
import { snippetParts } from "../../../packages/client/messenger/src/features/search/snippet";
import {
  initialSearch,
  searchReducer,
  tabOf,
  type SearchAction,
  type SearchState,
} from "../../../packages/client/messenger/src/features/search/state";
import type { MemoryResult } from "../../../packages/client/messenger/src/features/memories/results";
import { chat, chatKeyOf, connection, message } from "./read-model.support";

function after(
  actions: readonly SearchAction[],
  start: SearchState = initialSearch("all"),
): SearchState {
  return actions.reduce(searchReducer, start);
}

test("a search runs when it is submitted, and emptying the search bar returns to the empty state", () => {
  const typed = after([{ type: "type", text: "clin" }]);
  expect(typed).toMatchObject({ draft: "clin", query: "" });
  const found = after([{ type: "submit", text: "  clinic " }]);
  expect(found).toMatchObject({ draft: "  clinic ", query: "clinic" });
  // Typing on keeps the results of the last search until the next one.
  expect(searchReducer(found, { type: "type", text: "clinics" })).toMatchObject(
    {
      draft: "clinics",
      query: "clinic",
    },
  );
  expect(searchReducer(found, { type: "type", text: "  " }).query).toBe("");
  // The search bar's own clear button reports the text as empty.
  expect(searchReducer(found, { type: "type", text: "" })).toMatchObject({
    draft: "",
    query: "",
  });
  expect(after([{ type: "restore", text: "satay" }])).toMatchObject({
    draft: "satay",
    query: "satay",
  });
});

test("cancelling the search bar starts again, on the scope the route opens on, keeping nothing", () => {
  const used = after([
    { type: "submit", text: "clinic" },
    { type: "sort", sort: "oldest" },
    { type: "tab", tab: "messages" },
  ]);
  expect(searchReducer(used, { type: "reset", tab: "all" })).toEqual(
    initialSearch("all"),
  );
  // A search of a chat's memories opens on Memories again.
  expect(searchReducer(used, { type: "reset", tab: "memories" })).toEqual(
    initialSearch("memories"),
  );
});

test("scope and sort are chosen independently, and a View all row switches to its own scope", () => {
  const state = after([
    { type: "submit", text: "clinic" },
    { type: "sort", sort: "oldest" },
    { type: "tab", tab: "memories" },
  ]);
  expect(state).toMatchObject({
    tab: "memories",
    sort: "oldest",
    query: "clinic",
  });
  expect(
    after([{ type: "viewAll", section: "messages" }], state),
  ).toMatchObject({
    tab: "messages",
    sort: "oldest",
    query: "clinic",
  });
  expect(after([{ type: "viewAll", section: "memories" }]).tab).toBe(
    "memories",
  );
  expect(initialSearch("messages").tab).toBe("messages");
});

test("a route opens on the scope it names, and on All otherwise", () => {
  expect(tabOf("memories")).toBe("memories");
  expect(tabOf("messages")).toBe("messages");
  expect(tabOf("everything")).toBe("all");
  expect(tabOf(undefined)).toBe("all");
  expect(tabOf(["memories"])).toBe("all");
});

const WHATSAPP = connection("whatsapp");

function row(
  index: number,
  minute: number,
  text = `text ${String(index)}`,
): SearchRow {
  const summary = chat("whatsapp", index, null);
  const match: SearchMatch = {
    chatKey: summary.chatKey,
    accountId: summary.accountId,
    conversationId: summary.conversationId,
    title: summary.title,
    event: message(minute, {
      text,
      sentAt: new Date(Date.UTC(2026, 9, 1, 12, minute)).toISOString(),
    }),
  };
  return {
    key: `whatsapp:${summary.chatKey}:${String(minute)}`,
    network: "whatsapp",
    match,
  };
}

function memory(
  id: string,
  day: number,
  over: r<Partial<MemoryResult>> = {},
): MemoryResult {
  return {
    id,
    text: `Memory ${id}`,
    owner: { kind: "own" },
    chat: { chatKey: chatKeyOf(1), network: "whatsapp", title: "Tan family" },
    at: new Date(Date.UTC(2026, 8, day)).toISOString(),
    spaceName: "Family",
    citations: [{ sourceMessageId: "m", sentAt: "2026-09-01T00:00:00.000Z" }],
    replacedBy: null,
    ...over,
  };
}

test("messages sort newest or oldest first by send time; Relevance keeps the order the phone found them in", () => {
  const rows = [row(1, 30), row(2, 10), row(3, 20)];
  const times = (sorted: readonly r<SearchRow>[]) =>
    sorted.map((item: r<SearchRow>) => item.match.event.sequence);
  expect(times(sortRows(rows, "relevance"))).toEqual(["30", "10", "20"]);
  expect(times(sortRows(rows, "newest"))).toEqual(["30", "20", "10"]);
  expect(times(sortRows(rows, "oldest"))).toEqual(["10", "20", "30"]);
  // Sorting never changes what it was given.
  expect(times(rows)).toEqual(["30", "10", "20"]);
});

test("memories sort by when their evidence was sent", () => {
  const memories = [memory("a", 5), memory("b", 20), memory("c", 12)];
  const ids = (sorted: readonly r<MemoryResult>[]) =>
    sorted.map((item: r<MemoryResult>) => item.id);
  expect(ids(sortMemories(memories, "relevance"))).toEqual(["a", "b", "c"]);
  expect(ids(sortMemories(memories, "newest"))).toEqual(["b", "c", "a"]);
  expect(ids(sortMemories(memories, "oldest"))).toEqual(["a", "c", "b"]);
});

const IDLE_MESSAGES = {
  rows: [] as readonly r<SearchRow>[],
  searching: false,
  hasMore: false,
  loadingMore: false,
  failed: [] as readonly ("whatsapp" | "instagram" | "facebook_messenger")[],
  indexing: false,
};
const IDLE_MEMORIES = {
  results: [] as readonly r<MemoryResult>[],
  pending: false,
  failed: false,
  partial: false,
  hasMore: false,
  loadingMore: false,
  unavailable: null as string | null,
};

function items(
  state: r<Partial<SearchState>>,
  over: r<{
    rows?: readonly r<SearchRow>[];
    results?: readonly r<MemoryResult>[];
    recents?: readonly string[];
    allRecents?: boolean;
    inChat?: boolean;
    messages?: r<Partial<typeof IDLE_MESSAGES>>;
    memories?: r<Partial<typeof IDLE_MEMORIES>>;
  }> = {},
) {
  return searchItems({
    state: { ...initialSearch("all"), ...state },
    inChat: over.inChat ?? false,
    recents: over.recents ?? [],
    allRecents: over.allRecents ?? false,
    messages: { ...IDLE_MESSAGES, rows: over.rows ?? [], ...over.messages },
    memories: {
      ...IDLE_MEMORIES,
      results: over.results ?? [],
      ...over.memories,
    },
  });
}

const kinds = (list: ReturnType<typeof items>) =>
  list.map((item) =>
    item.kind === "header"
      ? `# ${item.title}`
      : item.kind === "note"
        ? `note: ${item.text}`
        : item.kind,
  );

test("before anything is searched, All shows recent searches, three at first, the Messages heading with what it searches (R3-30), then the newest memories", () => {
  const list = items(
    {},
    {
      recents: ["clinic", "satay", "Court 3", "Deck v3", "rent reminder"],
      results: [memory("a", 3), memory("b", 2), memory("c", 1)],
    },
  );
  expect(kinds(list)).toEqual([
    "# Recent searches",
    "recent",
    "recent",
    "recent",
    "showAllRecents",
    "# Messages on this phone",
    "note: Search the messages on this phone.",
    "# Newest memories",
    "memory",
    "memory",
    "viewAll",
    "note: Shared memories never include other members' messages.",
  ]);
  // Only the last row of each section ends it, so it draws no divider under it.
  const rows = list.filter((item) => "last" in item);
  expect(rows.map((item) => "last" in item && item.last)).toEqual([
    false,
    false,
    false,
    true,
    false,
    false,
    true,
  ]);
  const all = items(
    {},
    { recents: ["a", "b", "c", "d", "e"], allRecents: true },
  );
  expect(all.filter((item) => item.kind === "recent")).toHaveLength(5);
  expect(all.some((item) => item.kind === "showAllRecents")).toBe(false);
  // The first row of each section starts its group, and every header is words alone, so the headers line up.
  expect(rows.map((item) => "first" in item && item.first)).toEqual([
    true,
    false,
    false,
    false,
    true,
    false,
    false,
  ]);
  expect(
    list.filter((item) => item.kind === "header" && "icon" in item),
  ).toEqual([]);
});

test("before a search, Messages shows recent searches and its heading with what it searches, and Memories shows the newest memories alone", () => {
  expect(kinds(items({ tab: "messages" }, { recents: ["clinic"] }))).toEqual([
    "# Recent searches",
    "recent",
    "# Messages on this phone",
    "note: Search the messages on this phone.",
  ]);
  expect(kinds(items({ tab: "messages" }))).toEqual([
    "# Messages on this phone",
    "note: Search the messages on this phone.",
  ]);
  expect(kinds(items({ tab: "messages" }, { inChat: true }))).toEqual([
    "# Messages in this chat",
    "note: Search the messages in this chat.",
  ]);
  const memories = items(
    { tab: "memories" },
    {
      recents: ["clinic"],
      results: [memory("a", 3), memory("b", 2), memory("c", 1)],
    },
  );
  expect(kinds(memories).filter((item) => item === "memory")).toHaveLength(3);
  expect(kinds(memories)).not.toContain("# Recent searches");
  expect(kinds(memories)).not.toContain("viewAll");
});

test("All shows three messages and two memories for a query, each with a View all row", () => {
  const rows = [row(1, 50), row(2, 40), row(3, 30), row(4, 20)];
  const list = items(
    { query: "clinic" },
    { rows, results: [memory("a", 3), memory("b", 2), memory("c", 1)] },
  );
  expect(kinds(list)).toEqual([
    "# Messages on this phone",
    "message",
    "message",
    "message",
    "viewAll",
    "# Memories",
    "memory",
    "memory",
    "viewAll",
    "note: Shared memories never include other members' messages.",
  ]);
  const viewAll = list.filter((item) => item.kind === "viewAll");
  expect(viewAll).toMatchObject([
    { section: "messages", last: true },
    { section: "memories", last: true },
  ]);
  // A section with no more than it shows has no View all row.
  const few = items(
    { query: "clinic" },
    { rows: rows.slice(0, 2), results: [memory("a", 3)] },
  );
  expect(few.some((item) => item.kind === "viewAll")).toBe(false);
  // Messages still being read count as more.
  const reading = items(
    { query: "clinic" },
    { rows: rows.slice(0, 2), messages: { hasMore: true } },
  );
  expect(reading.filter((item) => item.kind === "viewAll")).toHaveLength(1);
});

test("choosing View all opens that scope with every result of it, and only it", () => {
  const rows = [row(1, 50), row(2, 40), row(3, 30), row(4, 20)];
  const results = [memory("a", 3), memory("b", 2), memory("c", 1)];
  const state = after([
    { type: "submit", text: "clinic" },
    { type: "viewAll", section: "messages" },
  ]);
  const messages = items(state, { rows, results });
  expect(kinds(messages).filter((item) => item === "message")).toHaveLength(4);
  expect(kinds(messages)).not.toContain("# Memories");
  expect(kinds(messages)).not.toContain("viewAll");
  const memories = items(
    after([{ type: "viewAll", section: "memories" }], state),
    { rows, results },
  );
  expect(kinds(memories).filter((item) => item === "memory")).toHaveLength(3);
  expect(kinds(memories)).not.toContain("# Messages on this phone");
});

test("a search of one chat names the chat's scope in its headings", () => {
  const list = items(
    { query: "clinic" },
    { inChat: true, rows: [row(1, 50)], results: [memory("a", 3)] },
  );
  expect(kinds(list)).toContain("# Messages in this chat");
  expect(kinds(list)).not.toContain("# Messages on this phone");
});

test("memories say when other members' were not all read, and the Memories scope offers the next page", () => {
  const partial = items(
    { query: "clinic" },
    { results: [memory("a", 3)], memories: { partial: true } },
  );
  expect(kinds(partial)).toContain(
    "note: Some shared memories could not be read just now, so some may be missing.",
  );
  expect(
    kinds(items({ query: "clinic" }, { results: [memory("a", 3)] })),
  ).not.toContain(
    "note: Some shared memories could not be read just now, so some may be missing.",
  );
  const memories = { tab: "memories", query: "clinic" } as const;
  const more = items(memories, {
    results: [memory("a", 3)],
    memories: { hasMore: true },
  });
  expect(
    more.flatMap((item) =>
      item.kind === "note" && item.action === "load-more-memories"
        ? [item.text]
        : [],
    ),
  ).toEqual(["More memories"]);
  const reading = items(memories, {
    results: [memory("a", 3)],
    memories: { hasMore: true, loadingMore: true },
  });
  expect(kinds(reading)).toContain("note: Reading more memories…");
  expect(
    kinds(reading).filter((item) => item === "note: More memories"),
  ).toEqual([]);
  // The All scope shows the first few and a View all row, not the next page.
  const all = items(
    { query: "clinic" },
    { results: [memory("a", 3)], memories: { hasMore: true } },
  );
  expect(kinds(all)).not.toContain("note: More memories");
});

test("memory rows are keyed by owner and id, since two members' memories may share a chat", () => {
  const list = items(
    { query: "clinic" },
    {
      results: [
        memory("a", 3),
        memory("b", 2, {
          owner: { kind: "shared", name: "Mei", tenantId: "user-mei" },
          chat: { chatKey: null, network: "whatsapp", title: "WhatsApp chat" },
        }),
      ],
    },
  );
  expect(
    list.flatMap((item) => (item.kind === "memory" ? [item.key] : [])),
  ).toEqual(["memory:own:a", "memory:user-mei:b"]);
});

test("the sort applies to messages and memories in the list, and Oldest first says when it saw only the newest", () => {
  const rows = [row(1, 30), row(2, 10), row(3, 20)];
  const state = { tab: "messages", query: "clinic", sort: "oldest" } as const;
  const list = items(state, { rows, messages: { hasMore: true } });
  expect(
    list.flatMap((item) =>
      item.kind === "message" ? [item.row.match.event.sequence] : [],
    ),
  ).toEqual(["10", "20", "30"]);
  expect(kinds(list).at(-1)).toBe(
    "note: Showing the newest 1000 matches, oldest first.",
  );
  const newest = items(
    { query: "clinic", tab: "memories", sort: "newest" },
    { results: [memory("a", 5), memory("b", 20)] },
  );
  expect(
    newest.flatMap((item) => (item.kind === "memory" ? [item.memory.id] : [])),
  ).toEqual(["b", "a"]);
});

test("the list says what is happening: searching, nothing found, failures, indexing and more to read", () => {
  const searching = items(
    { query: "x" },
    { messages: { searching: true }, memories: { pending: true } },
  );
  // What is being waited for is placeholder rows under the section's heading, which is there from the first frame
  // (OWN-6): as many as the All scope shows, in the section's group; no line of words that the rows then replace.
  expect(kinds(searching)).toContain("# Messages on this phone");
  expect(kinds(searching)).toContain("# Memories");
  const waiting = searching.flatMap((item) =>
    item.kind === "skeleton"
      ? [
          `${item.section} ${String(item.segment.index)}/${String(item.segment.count)}`,
        ]
      : [],
  );
  expect(waiting).toEqual([
    "messages 0/3",
    "messages 1/3",
    "messages 2/3",
    "memories 0/2",
    "memories 1/2",
  ]);
  expect(kinds(searching).join("|")).not.toContain("Searching");
  const none = items({ query: "x" });
  expect(kinds(none)).toContain("note: No messages match.");
  expect(kinds(none)).toContain("note: No memories match.");
  const problems = items(
    { query: "x", tab: "messages" },
    {
      rows: [row(1, 5)],
      messages: { failed: ["instagram"], indexing: true, hasMore: true },
    },
  );
  const notes = problems.filter((item) => item.kind === "note");
  expect(notes).toMatchObject([
    {
      text: "Instagram messages could not be searched.",
      tone: "error",
      action: "retry-messages",
    },
    {
      text: "Older messages are still being added to search, so some matches may be missing.",
    },
    { text: "More results", action: "load-more" },
  ]);
  const unavailable = items(
    { query: "x", tab: "memories" },
    {
      memories: {
        unavailable: "Sign in under Settings to search your memories.",
      },
    },
  );
  expect(kinds(unavailable)).toEqual([
    "# Memories",
    "note: Sign in under Settings to search your memories.",
  ]);
  const failed = items(
    { query: "x", tab: "memories" },
    { memories: { failed: true } },
  );
  expect(
    failed.find(
      (item) => item.kind === "note" && item.action === "retry-memories",
    ),
  ).toBeDefined();
  expect(kinds(failed)).not.toContain("note: No memories match.");
});

test("a snippet starts a little before the first match, at a word, and marks every match of the query's words", () => {
  expect(
    snippetParts("Can someone pick up Ah Ma from the clinic at 11?", "clinic"),
  ).toEqual([
    { text: "…", match: false },
    { text: "pick up Ah Ma from the ", match: false },
    { text: "clinic", match: true },
    { text: " at 11?", match: false },
  ]);
  expect(snippetParts("The clinic is open", "clinic")[0]).toEqual({
    text: "The ",
    match: false,
  });
  // A match deep in a long word-less run is cut at the lead, not at a word.
  expect(
    snippetParts("0123456789012345678901234567890123456789clinic", "clinic")[0],
  ).toEqual({ text: "…", match: false });
  const both = snippetParts("Clinic near the CLINIC carpark", "clinic carpark");
  expect(both.filter((part) => part.match).map((part) => part.text)).toEqual([
    "Clinic",
    "CLINIC",
    "carpark",
  ]);
  expect(snippetParts("kopi esok", "cafe")).toEqual([
    { text: "kopi esok", match: false },
  ]);
  expect(snippetParts("明天去诊所", "诊所")).toEqual([
    { text: "明天去", match: false },
    { text: "诊所", match: true },
  ]);
  expect(snippetParts("  a   b ", "")).toEqual([{ text: "a b", match: false }]);
});

test("recent searches are the session's newest first, once each, per scope, and never more than ten", () => {
  const scope = recentScope("a-chat-for-this-test");
  expect(recentScope(null)).toBe("all");
  expect(recentSearches.get(scope)).toEqual([]);
  let heard = 0;
  const stop = recentSearches.subscribe(() => {
    heard += 1;
  });
  recentSearches.add(scope, "clinic");
  recentSearches.add(scope, "  satay ");
  recentSearches.add(scope, "CLINIC");
  recentSearches.add(scope, "   ");
  stop();
  expect(recentSearches.get(scope)).toEqual(["CLINIC", "satay"]);
  expect(heard).toBe(3);
  const before = recentSearches.get(scope);
  recentSearches.add(scope, "");
  expect(recentSearches.get(scope)).toBe(before);
  expect(recentSearches.get(recentScope("another-chat"))).toEqual([]);
  for (let index = 0; index < 14; index += 1)
    recentSearches.add(scope, `search ${String(index)}`);
  expect(recentSearches.get(scope)).toHaveLength(10);
  expect(recentSearches.get(scope)[0]).toBe("search 13");
});

const ROWS = [
  { chatKey: chatKeyOf(1), summary: chat("whatsapp", 1, 5) },
  {
    chatKey: chatKeyOf(2),
    summary: { ...chat("instagram", 2, 4), title: null },
  },
] as never;

test("a chat search names the chat from the chat list, else from the route, and no chat is every chat", () => {
  expect(scopeChatOf({ chatKey: null, network: null }, ROWS)).toBeNull();
  expect(scopeChatOf({ chatKey: chatKeyOf(1), network: null }, ROWS)).toEqual({
    chatKey: chatKeyOf(1),
    network: "whatsapp",
    title: "Chat 1",
  });
  // A chat without a title is named by its conversation.
  expect(
    scopeChatOf({ chatKey: chatKeyOf(2), network: null }, ROWS),
  ).toMatchObject({
    network: "instagram",
    title: "chat-2",
  });
  // The list has not read this chat yet: the route's network stands.
  expect(
    scopeChatOf({ chatKey: chatKeyOf(9), network: "whatsapp" }, ROWS),
  ).toEqual({
    chatKey: chatKeyOf(9),
    network: "whatsapp",
    title: "this chat",
  });
});

test("a chat search reaches its network's connection only, or every network's when it is not known", () => {
  const accounts = [
    { connection: { version: 1, ...connection("whatsapp") }, accountId: "w" },
    { connection: { version: 1, ...connection("instagram") }, accountId: "i" },
  ] as never;
  const scope = (network: "whatsapp" | "instagram" | null) => ({
    chatKey: chatKeyOf(1),
    network,
  });
  expect(connectionFor(accounts, "whatsapp", scope("whatsapp"))?.network).toBe(
    "whatsapp",
  );
  expect(connectionFor(accounts, "instagram", scope("whatsapp"))).toBeNull();
  expect(connectionFor(accounts, "instagram", scope(null))?.network).toBe(
    "instagram",
  );
  expect(connectionFor(accounts, "whatsapp", null)?.network).toBe("whatsapp");
  expect(connectionFor(accounts, "facebook_messenger", null)).toBeNull();
  expect(WHATSAPP.network).toBe("whatsapp");
});
