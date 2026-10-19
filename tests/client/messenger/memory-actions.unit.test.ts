import { afterEach, expect, test } from "bun:test";
import type { AppStateEvents } from "../../../packages/client/messenger/src/api/foreground";
import { ApiError } from "../../../packages/client/messenger/src/api/client";
import {
  clearChatMemories,
  combineSources,
  deleteMemory,
  readClearProgress,
  readMemoriesBySources,
  sourceChunks,
  type MemoryBrief,
  type SourcesRead,
} from "../../../packages/client/messenger/src/features/memories/actions";
import { invalidationText } from "../../../packages/client/messenger/src/features/memories/history";
import {
  clearProgressQuery,
  invalidatePendingClears,
  memoriesForMessagesQuery,
  memoryKeys,
  rereadClearsOnFocus,
  rereadClearsOnForeground,
} from "../../../packages/client/messenger/src/features/memories/queries";
import {
  clearAndRefresh,
  deleteMemoryAndRefresh,
} from "../../../packages/client/messenger/src/features/memories/refresh";
import { MEMORY_SOURCES_STALE_MS } from "../../../packages/client/messenger/src/limits";
import { scriptedClient } from "./api.support";
import { queryHarness } from "./query.support";

// The memory actions of the final UI (P3-17): the memories of the messages on screen, deleting one
// memory and clearing a chat's, and what each refreshes.

const CHAT_KEY = "c".repeat(64);
const harness = queryHarness();
afterEach(() => harness.reset());

const json = (body: unknown, status = 200) => Response.json(body, { status });

/** A memory as by-sources answers it: its text, owner and Space. */
const brief = (id: string, member = false) => ({
  id,
  text: `Memory ${id}`,
  owner: member
    ? { kind: "member", tenantId: "user-mei", name: "A Space member" }
    : { kind: "own" },
  space: member ? { id: "space-1", name: "Family" } : null,
});
/** The same memory as the app holds it. */
const held = (id: string, member = false): MemoryBrief => ({
  id,
  text: `Memory ${id}`,
  owner: member
    ? { kind: "member", tenantId: "user-mei", name: "A Space member" }
    : { kind: "own" },
  spaceName: member ? "Family" : null,
});

test("message ids go in requests of the most the API reads, each once, in order", () => {
  expect(sourceChunks([])).toEqual([]);
  expect(sourceChunks(["a", "b", "a", "c"])).toEqual([["a", "b", "c"]]);
  const ids = Array.from({ length: 250 }, (_, index) => `m-${index}`);
  const chunks = sourceChunks([...ids, ...ids.slice(0, 20)]);
  expect(chunks.map((chunk) => chunk.length)).toEqual([100, 100, 50]);
  expect(chunks.flat()).toEqual(ids);
});

test("the memories of messages are read with one strict request, and the counts say when other members were not all read", async () => {
  const answer = (coverage: object) =>
    json({
      kind: "sources",
      items: [
        {
          sourceMessageId: "m-1",
          count: 2,
          memories: [brief("a"), brief("b", true)],
        },
        { sourceMessageId: "m-2", count: 0, memories: [] },
      ],
      coverage,
    });
  const answers = [
    () => answer({ sharedMembers: 3, sharedMembersRead: 3, truncated: false }),
    () => answer({ sharedMembers: 3, sharedMembersRead: 2, truncated: false }),
    () =>
      answer({ sharedMembers: 100, sharedMembersRead: 100, truncated: true }),
  ];
  const { client, sent } = scriptedClient(() => answers.shift()!());
  const ask = () => readMemoriesBySources(client, CHAT_KEY, ["m-1", "m-2"]);
  const whole = await ask();
  expect(whole).toEqual({
    kind: "sources",
    byMessage: new Map([
      [
        "m-1",
        {
          count: 2,
          memoryIds: ["a", "b"],
          memories: [held("a"), held("b", true)],
        },
      ],
      ["m-2", { count: 0, memoryIds: [], memories: [] }],
    ]),
    partial: false,
  });
  expect(await ask()).toMatchObject({ partial: true });
  expect(await ask()).toMatchObject({ partial: true });
  expect(sent[0]).toMatchObject({ method: "POST" });
  expect(new URL(sent[0]!.url).pathname).toBe("/v2/memories/by-sources");
  expect(JSON.parse(sent[0]!.body!)).toEqual({
    chatKey: CHAT_KEY,
    sourceMessageIds: ["m-1", "m-2"],
  });
  // Nothing asked, nothing sent; an id or chat the API would refuse never leaves the app.
  expect(await readMemoriesBySources(client, CHAT_KEY, [])).toEqual({
    kind: "sources",
    byMessage: new Map(),
    partial: false,
  });
  expect(sent).toHaveLength(3);
  await expect(
    readMemoriesBySources(client, "short", ["m-1"]),
  ).rejects.toThrow();
  expect(sent).toHaveLength(3);
});

test("reads of message chunks combine into one answer, and an unavailable read is reported without hiding the rest", () => {
  const read = (
    entries: readonly (readonly [string, number])[],
    partial = false,
  ): SourcesRead => ({
    kind: "sources",
    byMessage: new Map(
      entries.map(([id, count]) => [
        id,
        {
          count,
          memoryIds: [`${id}-memory`],
          memories: [held(`${id}-memory`)],
        },
      ]),
    ),
    partial,
  });
  expect(
    combineSources([
      read([["a", 1]]),
      undefined,
      read([["b", 2]], true),
      { kind: "unavailable" },
    ]),
  ).toEqual({
    byMessage: new Map([
      [
        "a",
        { count: 1, memoryIds: ["a-memory"], memories: [held("a-memory")] },
      ],
      [
        "b",
        { count: 2, memoryIds: ["b-memory"], memories: [held("b-memory")] },
      ],
    ]),
    partial: true,
    unavailable: true,
  });
  expect(combineSources([])).toEqual({
    byMessage: new Map(),
    partial: false,
    unavailable: false,
  });
});

test("the per-message read is keyed by the user, chat and messages, and kept for a while", async () => {
  const { client } = scriptedClient(() =>
    json({
      kind: "sources",
      items: [{ sourceMessageId: "m-1", count: 1, memories: [brief("a")] }],
      coverage: { sharedMembers: 0, sharedMembersRead: 0, truncated: false },
    }),
  );
  const options = memoriesForMessagesQuery(client, "user-a", CHAT_KEY, ["m-1"]);
  expect([...options.queryKey]).toEqual([
    "memories",
    "user-a",
    "sources",
    CHAT_KEY,
    "m-1",
  ]);
  // Every key of the user's memory screens starts with `memoryKeys.all`, so one refresh reaches them.
  expect(options.queryKey.slice(0, 2)).toEqual([...memoryKeys.all("user-a")]);
  expect(options.staleTime).toBe(MEMORY_SOURCES_STALE_MS);
  const fetched = await harness.client().fetchQuery(options);
  expect(fetched).toMatchObject({ kind: "sources", partial: false });
});

test("a memory is deleted with one request, a gone or foreign one is not found, and an answer the app cannot read is unavailable", async () => {
  const answers = [
    () => json({ kind: "deleted" }),
    () => json({ kind: "not_found" }, 404),
    () => json({ kind: "something_newer" }),
  ];
  const { client, sent } = scriptedClient(() => answers.shift()!());
  expect(await deleteMemory(client, "memory-1")).toBe("deleted");
  expect(await deleteMemory(client, "memory-2")).toBe("not_found");
  expect(await deleteMemory(client, "memory-3")).toBe("unavailable");
  expect(sent.map((request) => [request.method, request.body])).toEqual([
    ["DELETE", undefined],
    ["DELETE", undefined],
    ["DELETE", undefined],
  ]);
  expect(sent.map((request) => new URL(request.url).pathname)).toEqual([
    "/v2/memories/memory-1",
    "/v2/memories/memory-2",
    "/v2/memories/memory-3",
  ]);
  // The 503 the server answers while the person's database is unavailable is that outcome.
  const busy = scriptedClient(() => json({ kind: "tenant_unavailable" }, 503));
  expect(await deleteMemory(busy.client, "memory-1")).toBe("unavailable");
  // A server that could not answer at all is an error the caller sees and may retry.
  const failing = scriptedClient(() =>
    json({ kind: "internal_error", requestId: "request-1" }, 503),
  );
  await expect(deleteMemory(failing.client, "memory-1")).rejects.toBeInstanceOf(
    ApiError,
  );
});

/** A real query client holding one cached read under each of these keys. */
async function cacheOf(keys: readonly (readonly unknown[])[]) {
  const cache = harness.client() as unknown as {
    fetchQuery(options: unknown): Promise<unknown>;
    getQueryState(
      key: readonly unknown[],
    ): { isInvalidated: boolean } | undefined;
    invalidateQueries(filters: unknown): Promise<void>;
  };
  for (const queryKey of keys)
    await cache.fetchQuery({ queryKey, queryFn: () => "cached" });
  const invalidated = () =>
    keys.map((key) => cache.getQueryState(key)?.isInvalidated);
  return { cache, invalidated };
}

const refreshed = [
  ["memories", "user-a", "chat", CHAT_KEY],
  ["memories", "user-a", "search", CHAT_KEY, "melur"],
  ["memories", "user-a", "sources", CHAT_KEY, "m-1"],
  ["memories", "user-a", "group", "group-1", "assignment-1"],
  ["suggestions", "user-a", "group-1", CHAT_KEY, "target-1"],
] as const;
const untouched = [
  ["memories", "user-b", "chat", CHAT_KEY],
  ["suggestions", "user-b", "group-1", CHAT_KEY, "target-1"],
  ["groups", "user-a"],
] as const;

test("a delete refreshes the user's memory reads and suggestions, nobody else's, and only once the memory is gone", async () => {
  const answers = [
    () => json({ kind: "something_newer" }),
    () => json({ kind: "deleted" }),
  ];
  const { client } = scriptedClient(() => answers.shift()!());
  const { cache, invalidated } = await cacheOf([...refreshed, ...untouched]);
  expect(
    await deleteMemoryAndRefresh(client, cache, "user-a", "memory-1"),
  ).toBe("unavailable");
  expect(invalidated().every((state) => state === false)).toBe(true);
  expect(
    await deleteMemoryAndRefresh(client, cache, "user-a", "memory-1"),
  ).toBe("deleted");
  expect(invalidated()).toEqual([
    ...refreshed.map(() => true),
    ...untouched.map(() => false),
  ]);
});

test("a clear is one strict request and refreshes the same reads once the server took it, or already runs it", async () => {
  const answers = [
    () => json({ kind: "not_found" }, 404),
    () => json({ kind: "started", jobId: "job-1" }, 202),
    () => json({ kind: "existing", jobId: "job-1" }),
  ];
  const { client, sent } = scriptedClient(() => answers.shift()!());
  const { cache, invalidated } = await cacheOf([...refreshed, ...untouched]);
  expect(await clearAndRefresh(client, cache, "user-a", CHAT_KEY)).toEqual({
    kind: "not_found",
  });
  expect(invalidated().every((state) => state === false)).toBe(true);
  expect(await clearAndRefresh(client, cache, "user-a", CHAT_KEY)).toEqual({
    kind: "started",
    jobId: "job-1",
  });
  expect(invalidated()).toEqual([
    ...refreshed.map(() => true),
    ...untouched.map(() => false),
  ]);
  expect(await clearChatMemories(client, CHAT_KEY)).toEqual({
    kind: "existing",
    jobId: "job-1",
  });
  expect(sent.map((request) => request.method)).toEqual([
    "POST",
    "POST",
    "POST",
  ]);
  expect(new URL(sent[0]!.url).pathname).toBe("/v2/memories/clear");
  expect(JSON.parse(sent[0]!.body!)).toEqual({ chatKey: CHAT_KEY });
  await expect(clearChatMemories(client, "short")).rejects.toThrow();
});

test("a clear's progress is read when it starts and when a sync hint reaches the phone, never on a timer", async () => {
  const answers = [
    () => json({ kind: "status", state: "pending", clearedCount: 500 }),
    () => json({ kind: "status", state: "done", clearedCount: 1200 }),
    () => json({ kind: "not_found" }, 404),
  ];
  const { client, sent } = scriptedClient(() => answers.shift()!());
  expect(await readClearProgress(client, "job-1")).toEqual({
    kind: "status",
    state: "pending",
    clearedCount: 500,
  });
  expect(await readClearProgress(client, "job-1")).toEqual({
    kind: "status",
    state: "done",
    clearedCount: 1200,
  });
  expect(await readClearProgress(client, "job-2")).toEqual({
    kind: "not_found",
  });
  expect(sent.map((request) => new URL(request.url).pathname)).toEqual([
    "/v2/memories/clear/job-1",
    "/v2/memories/clear/job-1",
    "/v2/memories/clear/job-2",
  ]);
  const options = clearProgressQuery(client, "user-a", "job-1");
  expect([...options.queryKey]).toEqual([
    "memories",
    "user-a",
    "clear",
    "job-1",
  ]);
  // Nothing polls: the query has no interval, and a read stays as it was until it is invalidated.
  expect(options).not.toHaveProperty("refetchInterval");
  expect(options.staleTime).toBe(Infinity);
});

test("a sync status hint reads the clears that are still pending again, and no others", async () => {
  const cache = harness.client() as unknown as {
    setQueryData(key: readonly unknown[], data: unknown): void;
    getQueryState(
      key: readonly unknown[],
    ): { isInvalidated: boolean } | undefined;
  };
  const pending = memoryKeys.clear("user-a", "job-1");
  const done = memoryKeys.clear("user-a", "job-2");
  const failed = memoryKeys.clear("user-a", "job-3");
  const gone = memoryKeys.clear("user-a", "job-4");
  const other = memoryKeys.sources("user-a", CHAT_KEY, ["message-9"]);
  cache.setQueryData(pending, {
    kind: "status",
    state: "pending",
    clearedCount: 1,
  });
  cache.setQueryData(done, { kind: "status", state: "done", clearedCount: 9 });
  cache.setQueryData(failed, {
    kind: "status",
    state: "failed",
    clearedCount: 2,
  });
  cache.setQueryData(gone, { kind: "not_found" });
  cache.setQueryData(other, "cached");
  await invalidatePendingClears(cache as never);
  expect(
    [pending, done, failed, gone, other].map(
      (key) => cache.getQueryState(key)?.isInvalidated,
    ),
  ).toEqual([true, false, false, false, false]);
});

function fakeAppState() {
  const listeners = new Set<(state: string) => void>();
  const appState: AppStateEvents = {
    addEventListener: (_type: "change", listener: (state: string) => void) => {
      listeners.add(listener);
      return { remove: () => void listeners.delete(listener) };
    },
  };
  return {
    appState,
    emit: (state: string) => {
      for (const listener of listeners) listener(state);
    },
    listening: () => listeners.size,
  };
}

/** Lets the reads a test started finish: waits for the server to have been asked `count` times. */
async function asked(sent: readonly unknown[], count: number): Promise<void> {
  for (let turn = 0; turn < 100 && sent.length < count; turn += 1)
    await new Promise<void>((done) => setTimeout(done, 0));
  // And for the answer to be read, so the next event finds the query settled.
  await new Promise<void>((done) => setTimeout(done, 0));
  expect(sent).toHaveLength(count);
}

test("a pending clear is read again when its screen gains focus and when the app returns to the foreground, until it ends, and never on a timer", async () => {
  const progress = ["pending", "pending", "pending", "pending", "done"];
  const script = scriptedClient(() =>
    json({
      kind: "status",
      state: progress[script.sent.length - 1] ?? "done",
      clearedCount: 5,
    }),
  );
  const cache = harness.client() as unknown as {
    getQueryState(
      key: readonly unknown[],
    ): { isInvalidated: boolean } | undefined;
  };
  harness.watch(clearProgressQuery(script.client, "user-a", "job-1"));
  // The read when the clear starts, and then nothing: no event, no read.
  await asked(script.sent, 1);
  await new Promise<void>((done) => setTimeout(done, 20));
  expect(script.sent).toHaveLength(1);
  // The screen comes back into focus: one read.
  rereadClearsOnFocus(cache as never, "job-1")();
  await asked(script.sent, 2);
  // Several events at once ask for one read, and the read on its way is not started again.
  const focused = rereadClearsOnFocus(cache as never, "job-1");
  focused();
  focused();
  await asked(script.sent, 3);
  // The app returns to the foreground: a read now and on each return, not on leaving it.
  const app = fakeAppState();
  const stop = rereadClearsOnForeground(app.appState, cache as never);
  await asked(script.sent, 4);
  app.emit("inactive");
  app.emit("background");
  await new Promise<void>((done) => setTimeout(done, 5));
  expect(script.sent).toHaveLength(4);
  app.emit("active");
  await asked(script.sent, 5);
  // It said done: a finished clear is read no more, by any of the events.
  app.emit("active");
  focused();
  await new Promise<void>((done) => setTimeout(done, 20));
  expect(script.sent).toHaveLength(5);
  stop();
  expect(app.listening()).toBe(0);
});

test("a screen with no clear to show reads nothing when it gains focus, and a clear's read says when the foreground return is for nothing", async () => {
  const script = scriptedClient(() =>
    json({ kind: "status", state: "pending", clearedCount: 0 }),
  );
  const cache = harness.client();
  rereadClearsOnFocus(cache as never, null)();
  await new Promise<void>((done) => setTimeout(done, 10));
  expect(script.sent).toHaveLength(0);
  // With no pending clear in the cache the foreground return reads nothing either.
  const app = fakeAppState();
  const stop = rereadClearsOnForeground(app.appState, cache as never);
  app.emit("active");
  await new Promise<void>((done) => setTimeout(done, 10));
  expect(script.sent).toHaveLength(0);
  stop();
});

test("a memory the user deleted says so in the history", () => {
  expect(invalidationText(["user_deleted"])).toBe(
    "No longer used: you deleted it.",
  );
  expect(invalidationText(["source_deleted", "user_deleted"])).toBe(
    "No longer used: a message it cites was deleted, and you deleted it.",
  );
});
