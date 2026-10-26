import { MemorySearchQuery } from "@common/contracts/http/memory-search";
import { MEMORY_SEARCH_QUERY_MAX_LENGTH } from "@common/contracts/limits";
import { ArkErrors } from "arktype";
import { afterEach, expect, test } from "bun:test";
import {
  foundMemoriesQuery,
  memoryByIdQuery,
  memoryKeys,
} from "../../../packages/client/messenger/src/features/memories/queries";
import { refreshMemories } from "../../../packages/client/messenger/src/features/memories/refresh";
import {
  readMemory,
  searchMemories,
  type FoundPage,
} from "../../../packages/client/messenger/src/features/memories/search-requests";
import { scriptedClient } from "./api.support";
import { idle, queryHarness, readAll, until } from "./query.support";

// Search across the person's chats and Spaces and one memory by id (P3-20): the requests the app sends,
// what it keeps of the answers, and the page queries the Search and Sources hooks run on.

const CHAT_KEY = "c".repeat(64);
const harness = queryHarness();
afterEach(() => harness.reset());

const AT = "2026-10-12T09:00:00.000Z";

/** A memory as the server sends it: placed in the reader's chats and Spaces. */
function view(id: string, over: r<Record<string, unknown>> = {}) {
  return {
    id,
    text: `Memory ${id}`,
    sourceStartAt: AT,
    sourceEndAt: AT,
    status: "active",
    supersededBy: [],
    replacedBy: null,
    reasons: [],
    owner: { kind: "own" },
    chat: { key: CHAT_KEY, network: "whatsapp" },
    space: null,
    citations: [{ sourceMessageId: `message-${id}`, sentAt: AT }],
    ...over,
  };
}

const coverage = { sharedMembers: 0, sharedMembersRead: 0, truncated: false };
const json = (body: unknown, status = 200) => Response.json(body, { status });
const page = (items: readonly unknown[], next: string | null, extra = {}) =>
  json({ kind: "memories", items, next, coverage: { ...coverage, ...extra } });

test("a search is one request for the submitted text, and only the declared fields are kept", async () => {
  const { client, sent } = scriptedClient(() =>
    page(
      [
        view("a", {
          owner: {
            kind: "member",
            tenantId: "user-mei",
            name: "A Space member",
          },
          chat: { key: null, network: "whatsapp" },
          space: { id: "space-1", name: "Family" },
          unknownField: "dropped",
        }),
      ],
      "r.50",
    ),
  );
  const found = await searchMemories(client, {
    text: "dinner",
    chatKey: null,
    cursor: null,
  });
  expect(found).toEqual({
    kind: "memories",
    items: [
      {
        id: "a",
        text: "Memory a",
        sourceStartAt: AT,
        sourceEndAt: AT,
        status: "active",
        supersededBy: [],
        replacedBy: null,
        reasons: [],
        owner: { kind: "member", tenantId: "user-mei", name: "A Space member" },
        chat: { key: null, network: "whatsapp" },
        space: { id: "space-1", name: "Family" },
        citations: [{ sourceMessageId: "message-a", sentAt: AT }],
      },
    ],
    next: "r.50",
    partial: false,
  });
  expect(sent).toHaveLength(1);
  expect(new URL(sent[0]!.url).pathname).toBe("/v2/memories/search");
  expect(Object.fromEntries(new URL(sent[0]!.url).searchParams)).toEqual({
    q: "dinner",
    limit: "50",
  });
  // A chat narrows it, a cursor reads on, and no text lists the newest.
  await searchMemories(client, { text: "", chatKey: CHAT_KEY, cursor: "r.50" });
  expect(Object.fromEntries(new URL(sent[1]!.url).searchParams)).toEqual({
    chatKey: CHAT_KEY,
    cursor: "r.50",
    limit: "50",
  });
});

/** The API's answer to a search: its own query contract decides, so a query it refuses is 400 `invalid_request`. */
function serverAnswer(url: URL): Response {
  return MemorySearchQuery(Object.fromEntries(url.searchParams)) instanceof
    ArkErrors
    ? json({ kind: "invalid_request" }, 400)
    : page([view("a")], null);
}

test("every search the app sends is one the server accepts: a text longer than the server reads is searched by its beginning", async () => {
  const MAX = MEMORY_SEARCH_QUERY_MAX_LENGTH;
  const { client, sent } = scriptedClient((url) => serverAnswer(url));
  const texts = [
    "dinner",
    "x".repeat(MAX),
    "y".repeat(MAX + 1),
    // 512 UTF-16 units of one-pair characters: the cut must not split a pair.
    "\u{1F600}".repeat(MAX),
    `a${"\u{1F600}".repeat(MAX)}`,
    "é".repeat(MAX * 2),
  ];
  for (const text of texts) {
    const found = await searchMemories(client, {
      text,
      chatKey: CHAT_KEY,
      cursor: "r.50",
    });
    expect(found.kind).toBe("memories");
    const asked = new URL(sent.at(-1)!.url).searchParams.get("q")!;
    expect(asked.length).toBeLessThanOrEqual(MAX);
    expect(text.startsWith(asked)).toBe(true);
    // Nothing the person typed is lost within the limit; past it, no more than a pair is dropped.
    expect(asked.length).toBeGreaterThanOrEqual(Math.min(text.length, MAX - 1));
  }
  // No text lists the newest, and the cursor of a newest page is one the server reads.
  const newest = await searchMemories(client, {
    text: "",
    chatKey: null,
    cursor: `${AT}.1792416174745.memory-a`,
  });
  expect(newest.kind).toBe("memories");
});

test("a search says when other members' memories were not all read, and what it could not answer", async () => {
  const answers = [
    () => page([], null, { sharedMembers: 3, sharedMembersRead: 2 }),
    () =>
      page([], null, {
        sharedMembers: 100,
        sharedMembersRead: 100,
        truncated: true,
      }),
    () => page([], null, { sharedMembers: 3, sharedMembersRead: 3 }),
    // The server answers both with 503 (memory-search.ts); the body says which.
    () => json({ kind: "tenant_unavailable" }, 503),
    () => json({ kind: "search_unavailable" }, 503),
    // OpenAI refused the query's embedding for its spend limit (C143): asked again later, like the others.
    () =>
      json(
        { kind: "llm_budget_reached", resetsAt: "2026-11-01T00:00:30.000Z" },
        503,
      ),
    () => json({ kind: "archived", since: 1 }, 409),
    () => json({ kind: "internal_error", requestId: "request-1" }, 503),
  ];
  const { client } = scriptedClient(() => answers.shift()!());
  const ask = () =>
    searchMemories(client, { text: "x", chatKey: null, cursor: null });
  expect(await ask()).toMatchObject({ kind: "memories", partial: true });
  expect(await ask()).toMatchObject({ kind: "memories", partial: true });
  expect(await ask()).toMatchObject({ kind: "memories", partial: false });
  expect(await ask()).toEqual({ kind: "unavailable" });
  expect(await ask()).toEqual({ kind: "unavailable" });
  expect(await ask()).toEqual({ kind: "unavailable" });
  // A kind a newer API added is not read as an answer.
  expect(await ask()).toEqual({ kind: "unsupported" });
  // A 503 without one of the route's kinds is an error the caller sees and may retry.
  await expect(ask()).rejects.toThrow();
});

test("a memory is read by id, with its owner when it is another member's", async () => {
  const answers = [
    () => json({ kind: "memory", memory: view("a") }),
    () =>
      json({
        kind: "memory",
        memory: view("b", {
          owner: {
            kind: "member",
            tenantId: "user-mei",
            name: "A Space member",
          },
        }),
      }),
    () => json({ kind: "not_found" }, 404),
    () => json({ kind: "tenant_unavailable" }, 503),
    () => json({ kind: "something_newer" }),
  ];
  const { client, sent } = scriptedClient(() => answers.shift()!());
  expect(await readMemory(client, "a", null)).toMatchObject({
    kind: "memory",
    memory: { id: "a", owner: { kind: "own" } },
  });
  expect(await readMemory(client, "b", "user-mei")).toMatchObject({
    kind: "memory",
    memory: { owner: { kind: "member", tenantId: "user-mei" } },
  });
  expect(await readMemory(client, "c", null)).toEqual({ kind: "not_found" });
  expect(await readMemory(client, "d", null)).toEqual({ kind: "unavailable" });
  expect(await readMemory(client, "e", null)).toEqual({ kind: "unsupported" });
  expect(
    sent.map((request) => request.url.replace("https://api.example.test", "")),
  ).toEqual([
    "/v2/memories/a",
    "/v2/memories/b?owner=user-mei",
    "/v2/memories/c",
    "/v2/memories/d",
    "/v2/memories/e",
  ]);
  // An id the API would refuse never leaves the app.
  await expect(readMemory(client, "", null)).rejects.toThrow();
  expect(sent).toHaveLength(5);
});

test("the found memories are read a page at a time by the cursor each page gave, under the user's memory keys", async () => {
  const answers = [
    () => page([view("a"), view("b")], "r.2"),
    () => page([view("c")], null),
  ];
  const { client, sent } = scriptedClient(() => answers.shift()!());
  const options = foundMemoriesQuery(
    client,
    "user-a",
    { chatKey: null },
    "dinner",
  );
  expect([...options.queryKey]).toEqual([
    ...memoryKeys.found("user-a", null, "dinner"),
  ]);
  // Every key of the user's memory screens starts with `memoryKeys.all`, so one refresh reaches them.
  expect(options.queryKey.slice(0, 2)).toEqual([...memoryKeys.all("user-a")]);
  const observer = harness.mount(options);
  await readAll(observer);
  const pages = observer.getCurrentResult().data?.pages as FoundPage[];
  expect(
    pages.flatMap((one) =>
      one.kind === "memories" ? one.items.map((item) => item.id) : [],
    ),
  ).toEqual(["a", "b", "c"]);
  expect(
    sent.map((request) => new URL(request.url).searchParams.get("cursor")),
  ).toEqual([null, "r.2"]);
  expect(observer.getCurrentResult().hasNextPage).toBe(false);
  // The same text in another chat, or another text, is another read.
  expect(
    foundMemoriesQuery(client, "user-a", { chatKey: CHAT_KEY }, "dinner")
      .queryKey,
  ).not.toEqual(options.queryKey);
});

test("a page that could not be read ends the paging, and signed out nothing is read", async () => {
  const { client, sent } = scriptedClient(() =>
    json({ kind: "search_unavailable" }, 503),
  );
  const observer = harness.mount(
    foundMemoriesQuery(client, "user-a", { chatKey: null }, ""),
  );
  await until(observer, idle);
  expect(observer.getCurrentResult().data?.pages).toEqual([
    { kind: "unavailable" },
  ]);
  expect(observer.getCurrentResult().hasNextPage).toBe(false);
  expect(sent).toHaveLength(1);
  const signedOut = harness.mount(
    foundMemoriesQuery(null, "", { chatKey: null }, ""),
  );
  await until(signedOut, idle);
  expect(signedOut.getCurrentResult().data?.pages).toEqual([
    { kind: "unavailable" },
  ]);
  expect(sent).toHaveLength(1);
});

test("a memory read by id is keyed by its owner and read again when memories refresh", async () => {
  let reads = 0;
  const { client } = scriptedClient(() => {
    reads += 1;
    return json({ kind: "memory", memory: view("a") });
  });
  const own = memoryByIdQuery(client, "user-a", "a", null);
  const theirs = memoryByIdQuery(client, "user-a", "a", "user-mei");
  expect([...own.queryKey]).toEqual([...memoryKeys.one("user-a", "a", null)]);
  expect(theirs.queryKey).not.toEqual(own.queryKey);
  const watcher = harness.watch(own);
  await until(watcher as never, () => reads === 1);
  await refreshMemories(
    harness.client() as unknown as Parameters<typeof refreshMemories>[0],
    "user-a",
  );
  await until(watcher as never, () => reads === 2);
  expect(reads).toBe(2);
});
