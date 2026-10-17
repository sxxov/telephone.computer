import { afterEach, expect, test } from "bun:test";
import type { ApiClient } from "../../../packages/client/messenger/src/api/client";
import {
  appStateFocus,
  onStartAndForeground,
  type AppStateEvents,
} from "../../../packages/client/messenger/src/api/foreground";
import {
  applyChange,
  type FeedChange,
} from "../../../packages/client/messenger/src/features/change-feed/apply";
import type {
  CursorStore,
  FeedScope,
} from "../../../packages/client/messenger/src/features/change-feed/cursors";
import { ChangeFeed } from "../../../packages/client/messenger/src/features/change-feed/feed";
import { ORIGIN, scriptedClient, type Sent } from "./api.support";
import {
  focusManager,
  queryHarness,
  type TestQueryClient,
} from "./query.support";

const USER = "user-a";
const SCOPE: FeedScope = { origin: ORIGIN, ownerId: USER };
const harness = queryHarness();

afterEach(() => harness.reset());

const json = (body: unknown, status = 200) => Response.json(body, { status });
const afterOf = (sent: r<Sent>) => new URL(sent.url).searchParams.get("after");

/** A cursor store in memory; `writes` lists every cursor stored. */
function memoryCursors(initial: string | null) {
  let stored = initial;
  const writes: string[] = [];
  const store: CursorStore = {
    read: async () => stored,
    write: async (_scope: r<FeedScope>, cursor: string) => {
      stored = cursor;
      writes.push(cursor);
    },
  };
  return { store, writes, current: () => stored };
}

function feedOver(
  client: ApiClient,
  cursors: CursorStore,
  apply: (change: r<FeedChange>) => Promise<"applied" | "signed_out">,
  pageTimeoutMs = 5_000,
) {
  return new ChangeFeed({
    client,
    cursors,
    scope: SCOPE,
    pageTimeoutMs,
    apply,
  });
}

test("a phone without a cursor refreshes everything once and keeps the cursor it is given", async () => {
  const server = scriptedClient(() => json({ kind: "reset", cursor: "12" }));
  const cursors = memoryCursors(null);
  const applied: r<FeedChange>[] = [];
  await feedOver(server.client, cursors.store, async (change) => {
    applied.push(change);
    return "applied";
  }).read();
  expect(server.sent.map((sent: r<Sent>) => sent.url)).toEqual([
    `${ORIGIN}/v2/changes`,
  ]);
  expect(applied).toEqual([{ kind: "reset" }]);
  expect(cursors.writes).toEqual(["12"]);
});

test("a read pages until it is caught up, applying each page before keeping its cursor", async () => {
  const pages: Record<string, unknown> = {
    "12": {
      kind: "changes",
      items: [{ kind: "group_chats", groupId: "group-1" }],
      cursor: "14",
      more: true,
    },
    "14": {
      kind: "changes",
      items: [{ kind: "group_members", groupId: "group-2" }],
      cursor: "15",
      more: false,
    },
  };
  const server = scriptedClient((url: URL) =>
    json(pages[url.searchParams.get("after") ?? ""]),
  );
  const cursors = memoryCursors("12");
  const seen: { cursor: string | null; change: r<FeedChange> }[] = [];
  await feedOver(server.client, cursors.store, async (change) => {
    seen.push({ cursor: cursors.current(), change });
    return "applied";
  }).read();
  expect(server.sent.map(afterOf)).toEqual(["12", "14"]);
  expect(seen).toEqual([
    {
      cursor: "12",
      change: {
        kind: "changes",
        items: [{ kind: "group_chats", groupId: "group-1" }],
      },
    },
    {
      cursor: "14",
      change: {
        kind: "changes",
        items: [{ kind: "group_members", groupId: "group-2" }],
      },
    },
  ]);
  expect(cursors.current()).toBe("15");
});

test("a page that fails to apply keeps the cursor of the last page applied", async () => {
  const server = scriptedClient((url: URL) => {
    const after = Number(url.searchParams.get("after"));
    return json({
      kind: "changes",
      items: [{ kind: "group_chats", groupId: `group-${String(after)}` }],
      cursor: String(after + 1),
      more: true,
    });
  });
  const cursors = memoryCursors("20");
  let calls = 0;
  const feed = feedOver(server.client, cursors.store, async () => {
    calls++;
    if (calls === 2) throw new Error("apply failed");
    return "applied";
  });
  await expect(feed.read()).rejects.toThrow("apply failed");
  expect(cursors.writes).toEqual(["21"]);
  expect(server.sent.map(afterOf)).toEqual(["20", "21"]);
});

test("a stored cursor no request may carry reads as none, so the API answers reset", async () => {
  const server = scriptedClient(() => json({ kind: "reset", cursor: "3" }));
  const cursors = memoryCursors("not-a-cursor");
  await feedOver(server.client, cursors.store, async () => "applied").read();
  expect(server.sent.map(afterOf)).toEqual([null]);
  expect(cursors.current()).toBe("3");
});

test("reads asked for while one runs coalesce into one more read", async () => {
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const server = scriptedClient(async (_url: URL, sent: readonly Sent[]) => {
    const count = sent.length;
    if (count === 1) await gate;
    return json({
      kind: "changes",
      items: [],
      cursor: String(10 + count),
      more: false,
    });
  });
  const cursors = memoryCursors("10");
  const feed = feedOver(server.client, cursors.store, async () => "applied");
  const reads = [feed.read(), feed.read(), feed.read()];
  release();
  await Promise.all(reads);
  expect(server.sent.map(afterOf)).toEqual(["10", "11"]);
  expect(cursors.current()).toBe("12");
  await feed.read();
  expect(server.sent.map(afterOf)).toEqual(["10", "11", "12"]);
});

test("an ended session stops the read without applying or moving the cursor", async () => {
  const server = scriptedClient(() => json({ kind: "unauthenticated" }, 401));
  const cursors = memoryCursors("10");
  let applied = 0;
  await feedOver(server.client, cursors.store, async () => {
    applied++;
    return "applied";
  }).read();
  expect(applied).toBe(0);
  expect(cursors.writes).toEqual([]);
});

test("an answer the app cannot read, or a page that does not move, fails the read", async () => {
  const cursors = memoryCursors("10");
  const unknown = scriptedClient(() => json({ kind: "later" }));
  await expect(
    feedOver(unknown.client, cursors.store, async () => "applied").read(),
  ).rejects.toThrow("invalid_response");
  const stuck = scriptedClient(() =>
    json({ kind: "changes", items: [], cursor: "10", more: true }),
  );
  await expect(
    feedOver(stuck.client, cursors.store, async () => "applied").read(),
  ).rejects.toThrow("invalid_response");
  expect(stuck.sent).toHaveLength(1);
});

test("a page left unanswered stops the read at its timeout and keeps the cursor", async () => {
  const server = scriptedClient(
    (_url: URL, _sent: readonly Sent[], signal: AbortSignal | undefined) =>
      new Promise<Response>((_resolve, reject) => {
        signal?.addEventListener("abort", () =>
          reject(new Error("page aborted", { cause: signal.reason })),
        );
      }),
  );
  const cursors = memoryCursors("10");
  const feed = feedOver(server.client, cursors.store, async () => "applied", 1);
  await expect(feed.read()).rejects.toThrow("page aborted");
  expect(cursors.writes).toEqual([]);
});

// The cache the screens read, with one query per kind of key the app keeps.
const GROUP_KEYS = {
  list: ["groups", USER, "list"],
  selection1: ["groups", USER, "selection", "group-1"],
  members1: ["groups", USER, "members", "group-1"],
  replyable1: ["groups", USER, "replyable", "group-1", "chat-x", "a", "b"],
  memories1: ["memories", USER, "group", "group-1", "assignment-1"],
  suggestions1: ["suggestions", USER, "group-1", "chat-x", "target-1"],
  selection2: ["groups", USER, "selection", "group-2"],
};
const OTHER_KEYS = {
  account: ["account", "me"],
  selection3: ["groups", USER, "selection", "group-3"],
  pending: ["groups", USER, "pending-creation"],
  ownMemories: ["memories", USER, "chat", "chat-x"],
  otherUser: ["groups", "user-b", "list"],
  native: ["chats", "whatsapp", "connection", "generation"],
};
type Cache = TestQueryClient & {
  getQueryState(
    key: readonly unknown[],
  ): { isInvalidated: boolean } | undefined;
};

function seededCache(): Cache {
  const cache = harness.client() as Cache;
  for (const key of [
    ...Object.values(GROUP_KEYS),
    ...Object.values(OTHER_KEYS),
  ])
    cache.setQueryData(key, () => "cached");
  return cache;
}

function invalidated(cache: Cache): string[] {
  return Object.entries({ ...GROUP_KEYS, ...OTHER_KEYS })
    .filter(([, key]) => cache.getQueryState(key)?.isInvalidated === true)
    .map(([name]) => name)
    .sort();
}

function targetsOver(client: ApiClient) {
  let woken = 0;
  return {
    targets: { client, userId: USER, wake: () => void woken++ },
    woken: () => woken,
  };
}

const me = () =>
  json({
    userId: USER,
    email: "user-a@example.test",
    emailVerified: true,
    name: null,
  });

test("a group's chats or entitlement changed: parked chats wake once and the group's reads refresh", async () => {
  const server = scriptedClient(me);
  const cache = seededCache();
  const { targets, woken } = targetsOver(server.client);
  const outcome = await applyChange(cache, targets, {
    kind: "changes",
    items: [
      { kind: "group_chats", groupId: "group-1" },
      { kind: "group_entitlement", groupId: "group-1" },
      { kind: "group_chats", groupId: "group-2" },
    ],
  });
  expect(outcome).toBe("applied");
  expect(woken()).toBe(1);
  expect(invalidated(cache)).toEqual(Object.keys(GROUP_KEYS).sort());
  expect(server.sent).toEqual([]);
});

test("a group's usage changed: parked chats wake once, as a renewal or an upgrade wakes them, without a full refresh", async () => {
  const server = scriptedClient(me);
  const cache = seededCache();
  const { targets, woken } = targetsOver(server.client);
  const outcome = await applyChange(cache, targets, {
    kind: "changes",
    items: [{ kind: "group_usage", groupId: "group-1" }],
  });
  expect(outcome).toBe("applied");
  expect(woken()).toBe(1);
  // Only group-1's reads refresh: the entry named it, and it is a kind this app knows.
  expect(invalidated(cache)).toEqual([
    "list",
    "members1",
    "memories1",
    "replyable1",
    "selection1",
    "suggestions1",
  ]);
  expect(server.sent).toEqual([]);
});

test("a group's members changed: the group's reads refresh and nothing wakes", async () => {
  const server = scriptedClient(me);
  const cache = seededCache();
  const { targets, woken } = targetsOver(server.client);
  await applyChange(cache, targets, {
    kind: "changes",
    items: [{ kind: "group_members", groupId: "group-1" }],
  });
  expect(woken()).toBe(0);
  expect(invalidated(cache)).toEqual([
    "list",
    "members1",
    "memories1",
    "replyable1",
    "selection1",
    "suggestions1",
  ]);
});

test("another device revoked: this session stands and the account's reads refresh", async () => {
  const server = scriptedClient(me);
  await server.cookies.update("session_token=abc; Path=/");
  const cache = seededCache();
  const { targets, woken } = targetsOver(server.client);
  const outcome = await applyChange(cache, targets, {
    kind: "changes",
    items: [{ kind: "device_revoked", deviceId: "device-b" }],
  });
  expect(outcome).toBe("applied");
  expect(server.sent.map((sent: r<Sent>) => sent.url)).toEqual([
    `${ORIGIN}/v2/me`,
  ]);
  expect(await server.cookies.header()).toBe("session_token=abc");
  expect(server.events).toEqual([]);
  expect(woken()).toBe(0);
  expect(invalidated(cache)).toEqual(["account"]);
});

test("this device revoked: the API has ended its session and the phone signs out", async () => {
  const server = scriptedClient(() => json({ kind: "unauthenticated" }, 401));
  await server.cookies.update("session_token=abc; Path=/");
  const cache = seededCache();
  const { targets, woken } = targetsOver(server.client);
  const outcome = await applyChange(cache, targets, {
    kind: "changes",
    items: [
      { kind: "group_chats", groupId: "group-1" },
      { kind: "device_revoked", deviceId: "device-a" },
    ],
  });
  expect(outcome).toBe("signed_out");
  expect(await server.cookies.header()).toBe("");
  expect(server.events).toEqual([{ kind: "session_ended" }]);
  expect(woken()).toBe(0);
  expect(invalidated(cache)).toEqual([]);
});

test("reset, an unknown kind or an entry without its group refreshes every server read and wakes once", async () => {
  const changes: r<FeedChange>[] = [
    { kind: "reset" },
    {
      kind: "changes",
      items: [{ kind: "group_archived", groupId: "group-9" }],
    },
    { kind: "changes", items: [{ kind: "group_chats" }] },
  ];
  for (const change of changes) {
    const server = scriptedClient(me);
    const cache = seededCache();
    const { targets, woken } = targetsOver(server.client);
    expect(await applyChange(cache, targets, change)).toBe("applied");
    expect(woken()).toBe(1);
    expect(invalidated(cache)).toEqual(
      [
        ...Object.keys(GROUP_KEYS),
        "account",
        "selection3",
        "pending",
        "ownMemories",
      ].sort(),
    );
    harness.reset();
  }
});

// What the memory screens cached, one query per kind of memory key, and what a finished clear leaves stale (P3-23).
const PENDING = { kind: "status", state: "pending", clearedCount: 3 };
const ENDED = { kind: "status", state: "done", clearedCount: 9 };
const MEMORY_READS: Record<string, readonly [readonly unknown[], unknown]> = {
  sourcesCleared: [["memories", USER, "sources", "chat-x", "m-1"], "cached"],
  sourcesOther: [["memories", USER, "sources", "chat-y", "m-1"], "cached"],
  foundCleared: [["memories", USER, "found", "chat-x", "dinner"], "cached"],
  foundAcross: [["memories", USER, "found", "", "dinner"], "cached"],
  foundOther: [["memories", USER, "found", "chat-y", "dinner"], "cached"],
  space: [["memories", USER, "group", "group-1", "assignment-1"], "cached"],
  one: [["memories", USER, "one", "memory-1", ""], "cached"],
  pendingClear: [["memories", USER, "clear", "job-1"], PENDING],
  endedClear: [["memories", USER, "clear", "job-2"], ENDED],
  otherUser: [["memories", "user-b", "sources", "chat-x", "m-1"], "cached"],
  suggestions: [
    ["suggestions", USER, "group-1", "chat-x", "target-1"],
    "cached",
  ],
  groups: [["groups", USER, "list"], "cached"],
};

function memoryCache(): Cache {
  const cache = harness.client() as Cache;
  for (const [key, data] of Object.values(MEMORY_READS))
    cache.setQueryData(key, () => data);
  return cache;
}

function staleReads(cache: Cache): string[] {
  return Object.entries(MEMORY_READS)
    .filter(([, [key]]) => cache.getQueryState(key)?.isInvalidated === true)
    .map(([name]) => name)
    .sort();
}

test("a clear of the phone's own chat finished: that chat's memory reads and the clears still pending are read again, nothing wakes", async () => {
  const server = scriptedClient(me);
  const cache = memoryCache();
  const { targets, woken } = targetsOver(server.client);
  const outcome = await applyChange(cache, targets, {
    kind: "changes",
    items: [{ kind: "chat_memories", chatKey: "chat-x" }],
  });
  expect(outcome).toBe("applied");
  expect(woken()).toBe(0);
  expect(server.sent).toEqual([]);
  // Not another chat's reads, a finished clear, another account's, or reads that carry no memories.
  expect(staleReads(cache)).toEqual(
    [
      "sourcesCleared",
      "foundCleared",
      "foundAcross",
      "space",
      "one",
      "pendingClear",
    ].sort(),
  );
});

test("members' memories shared with a Space finished clearing: every memory read of the phone is read again, and its own pending clears are left", async () => {
  const server = scriptedClient(me);
  const cache = memoryCache();
  const { targets, woken } = targetsOver(server.client);
  await applyChange(cache, targets, {
    kind: "changes",
    items: [{ kind: "group_memories", groupId: "group-1" }],
  });
  expect(woken()).toBe(0);
  // The entry names a Space, never the member's chat, so a read of any chat may show the cleared memories.
  expect(staleReads(cache)).toEqual(
    [
      "sourcesCleared",
      "sourcesOther",
      "foundCleared",
      "foundAcross",
      "foundOther",
      "space",
      "one",
    ].sort(),
  );
});

test("an entry of a clear without the id its kind needs refreshes every server read, as an unknown kind does", async () => {
  for (const item of [{ kind: "chat_memories" }, { kind: "group_memories" }]) {
    const server = scriptedClient(me);
    const cache = memoryCache();
    const { targets, woken } = targetsOver(server.client);
    await applyChange(cache, targets, { kind: "changes", items: [item] });
    expect(woken()).toBe(1);
    expect(staleReads(cache)).toEqual(
      Object.keys(MEMORY_READS)
        .filter((name) => name !== "otherUser")
        .sort(),
    );
    harness.reset();
  }
});

/** AppState as a test drives it. */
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

test("the feed is read at start and each time the app returns to the foreground", () => {
  const app = fakeAppState();
  let reads = 0;
  const stop = onStartAndForeground(app.appState, () => void reads++);
  expect(reads).toBe(1);
  app.emit("inactive");
  app.emit("background");
  expect(reads).toBe(1);
  app.emit("active");
  expect(reads).toBe(2);
  stop();
  app.emit("active");
  expect(reads).toBe(2);
  expect(app.listening()).toBe(0);
});

test("TanStack Query's focus follows AppState", () => {
  const app = fakeAppState();
  focusManager.setEventListener(appStateFocus(app.appState));
  app.emit("background");
  expect(focusManager.isFocused()).toBe(false);
  app.emit("active");
  expect(focusManager.isFocused()).toBe(true);
  focusManager.setEventListener(() => () => undefined);
  expect(app.listening()).toBe(0);
});
