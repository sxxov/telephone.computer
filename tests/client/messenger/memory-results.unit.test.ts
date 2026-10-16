import { afterEach, expect, test } from "bun:test";
import type { SourceNetwork } from "@common/contracts/source";
import {
  deleteDialog,
  deleteStep,
} from "../../../packages/client/messenger/src/features/memories/deletion";
import { memoryKeys } from "../../../packages/client/messenger/src/features/memories/queries";
import type { MemoryItem } from "../../../packages/client/messenger/src/features/memories/requests";
import {
  mergeMemoryResults,
  ownMemoryResults,
  ownerLabel,
  sourceCountLabel,
  citedFromLabel,
  dayLabel,
  dayTimeLabel,
  spaceLabel,
  type MemoryChat,
  type MemoryResult,
} from "../../../packages/client/messenger/src/features/memories/results";
import {
  chatMemoriesQuery,
  spaceChatsQuery,
} from "../../../packages/client/messenger/src/features/memories/search-queries";
import {
  sourceEntries,
  sourceLookupQuery,
} from "../../../packages/client/messenger/src/features/memories/sources";
import { findCachedMemory } from "../../../packages/client/messenger/src/features/memories/sources-api";
import { spaceNameOf } from "../../../packages/client/messenger/src/features/memories/spaces";
import { createReadModel } from "../../../packages/client/messenger/src/native/read-model";
import { scriptedClient } from "./api.support";
import { queryHarness } from "./query.support";
import {
  FakeDevice,
  chatKeyOf,
  connection,
  message,
} from "./read-model.support";

const harness = queryHarness();
afterEach(() => harness.reset());

const CHAT: MemoryChat = {
  chatKey: chatKeyOf(1),
  network: "whatsapp",
  title: "Tan family",
};
const CITATION = {
  sourceMessageId: "message-1",
  sentAt: "2026-10-12T09:03:00.000Z",
};

function item(id: string, over: r<Partial<MemoryItem>> = {}): MemoryItem {
  return {
    id,
    text: `Memory ${id}`,
    sourceStartAt: "2026-10-12T09:00:00.000Z",
    sourceEndAt: "2026-10-12T09:00:00.000Z",
    status: "active",
    supersededBy: [],
    reasons: [],
    citations: [CITATION],
    ...over,
  };
}

test("a chat's memories become results: invalidated ones are left out and a replaced one names what replaced it", () => {
  const results = ownMemoryResults(
    [
      item("new", { text: "Lunch is at Auntie Grace's" }),
      item("old", {
        text: "Lunch is at Mum's",
        status: "superseded",
        supersededBy: ["new"],
      }),
      item("later", {
        status: "superseded",
        supersededBy: ["not-loaded"],
      }),
      item("gone", { status: "invalidated", reasons: ["user_deleted"] }),
    ],
    CHAT,
    "Family",
  );
  expect(results.map((result: r<MemoryResult>) => result.id)).toEqual([
    "new",
    "old",
    "later",
  ]);
  expect(results[0]).toMatchObject({
    owner: { kind: "own" },
    chat: CHAT,
    spaceName: "Family",
    at: "2026-10-12T09:00:00.000Z",
    citations: [CITATION],
    replacedBy: null,
  });
  expect(results[1]?.replacedBy).toEqual({
    text: "Lunch is at Auntie Grace's",
  });
  // The replacement is on a page not read yet.
  expect(results[2]?.replacedBy).toEqual({ text: null });
});

test("memories of several chats merge newest first, or by rank for a query", () => {
  const result = (id: string, day: number): MemoryResult => ({
    ...ownMemoryResults([item(id)], CHAT, null)[0]!,
    at: new Date(Date.UTC(2026, 9, day)).toISOString(),
  });
  const lists = [
    [result("a1", 3), result("a2", 20)],
    [result("b1", 10)],
    [result("c1", 1), result("c2", 25), result("c3", 2)],
  ];
  const ids = (merged: readonly r<MemoryResult>[]) =>
    merged.map((entry: r<MemoryResult>) => entry.id);
  expect(ids(mergeMemoryResults(lists, ""))).toEqual([
    "c2",
    "a2",
    "b1",
    "a1",
    "c3",
    "c1",
  ]);
  // Rank one of every chat first (newest first), then rank two, then rank three.
  expect(ids(mergeMemoryResults(lists, "clinic"))).toEqual([
    "b1",
    "a1",
    "c1",
    "c2",
    "a2",
    "c3",
  ]);
  expect(mergeMemoryResults([], "x")).toEqual([]);
});

test("labels say who owns a memory, how many messages it cites, and the Space and date it came from", () => {
  expect(ownerLabel({ kind: "own" })).toBe("Yours");
  expect(ownerLabel({ kind: "shared", name: "Mei" })).toBe("Shared by Mei");
  expect(sourceCountLabel(1)).toBe("1 source");
  expect(sourceCountLabel(2)).toBe("2 sources");
  expect(citedFromLabel(1)).toBe("Cited from 1 message");
  expect(citedFromLabel(2)).toBe("Cited from 2 messages");
  expect(spaceLabel("Family")).toBe("Family Space");
  expect(spaceLabel("Family Space")).toBe("Family Space");
  const now = Date.parse("2026-10-17T12:00:00");
  expect(dayLabel("2026-10-12T09:03:00", now)).toBe("12 Oct");
  expect(dayLabel("2025-09-28T09:03:00", now)).toBe("28 Sep 2025");
  expect(dayLabel("not a time", now)).toBe("");
  expect(dayTimeLabel("2026-10-12T09:03:00", now)).toBe("12 Oct, 9:03");
});

const SPACES = [
  { name: "Work", selection: null },
  {
    name: "Family",
    selection: {
      mode: "explicit",
      accessEpoch: 1,
      keys: new Set([chatKeyOf(1)]),
      complete: true,
    },
  },
  {
    name: "Everything",
    selection: { mode: "all", accessEpoch: 1, keys: new Set(), complete: true },
  },
] as const;

test("a chat's Space is the first whose selection holds it, and a Space not read names nothing", () => {
  expect(spaceNameOf(chatKeyOf(1), SPACES as never)).toBe("Family");
  expect(spaceNameOf(chatKeyOf(2), SPACES as never)).toBe("Everything");
  expect(spaceNameOf(chatKeyOf(2), SPACES.slice(0, 2) as never)).toBeNull();
  expect(spaceNameOf(chatKeyOf(1), [])).toBeNull();
});

function ownerList(items: readonly unknown[]) {
  return Response.json({ kind: "memories", items, next: null });
}

function listed(id: string) {
  return {
    id,
    text: `Memory ${id}`,
    sourceStartAt: "2026-10-12T09:00:00.000Z",
    sourceEndAt: "2026-10-12T09:00:00.000Z",
    recordedAt: 1_000,
    status: "active",
    supersededBy: [],
    reasons: [],
    speakerRef: null,
    subjectRef: null,
    citations: [{ ...CITATION, revision: "original" }],
  };
}

test("a chat's memories are its newest page before anything is typed, and its best matches after", async () => {
  const api = scriptedClient((url: URL) =>
    url.pathname === "/v2/memories/search"
      ? Response.json({
          kind: "memories",
          items: [
            {
              id: "hit",
              text: "Clinic is at Klinik Desa",
              sourceStartAt: "2026-10-12T09:00:00.000Z",
              sourceEndAt: "2026-10-12T09:00:00.000Z",
              speakerRef: null,
              subjectRef: null,
              citations: [{ ...CITATION, revision: "original" }],
            },
          ],
        })
      : ownerList([listed("newest")]),
  );
  const client = harness.client();
  const recent = chatMemoriesQuery(api.client, "user-1", CHAT.chatKey, "");
  expect([...recent.queryKey]).toEqual([
    ...memoryKeys.recent("user-1", CHAT.chatKey),
  ]);
  const newest = (await client.fetchQuery(recent)) as readonly MemoryItem[];
  expect(newest.map((memory: r<MemoryItem>) => memory.id)).toEqual(["newest"]);
  expect(newest[0]?.citations).toEqual([CITATION]);
  expect(api.sent[0]?.url).toContain(`/v2/memories?chatKey=${CHAT.chatKey}`);

  const search = chatMemoriesQuery(
    api.client,
    "user-1",
    CHAT.chatKey,
    "clinic",
  );
  expect([...search.queryKey]).toEqual([
    ...memoryKeys.search("user-1", CHAT.chatKey, "clinic"),
  ]);
  const found = (await client.fetchQuery(search)) as readonly MemoryItem[];
  expect(found.map((memory: r<MemoryItem>) => memory.id)).toEqual(["hit"]);
  expect(api.sent[1]?.url).toContain("/v2/memories/search?q=clinic");
});

test("a search a newer API answers in a kind the app does not know is no memories, and a failed one is an error", async () => {
  const newer = scriptedClient(() => Response.json({ kind: "archived" }));
  const client = harness.client();
  expect(
    await client.fetchQuery(
      chatMemoriesQuery(newer.client, "user-1", CHAT.chatKey, "clinic"),
    ),
  ).toBeNull();
  const down = scriptedClient(() =>
    Response.json({ kind: "search_unavailable" }, { status: 503 }),
  );
  await expect(
    client.fetchQuery(
      chatMemoriesQuery(down.client, "user-1", CHAT.chatKey, "melur"),
    ),
  ).rejects.toThrow("API internal_error (503)");
});

test("a memory Search read is found again by its id in that chat's cached reads, and nowhere else", async () => {
  const api = scriptedClient(() => ownerList([listed("m1"), listed("m2")]));
  const client = harness.client();
  await client.fetchQuery(
    chatMemoriesQuery(api.client, "user-1", CHAT.chatKey, ""),
  );
  const cache = client as unknown as Parameters<typeof findCachedMemory>[0];
  expect(findCachedMemory(cache, "user-1", CHAT.chatKey, "m2")?.text).toBe(
    "Memory m2",
  );
  expect(findCachedMemory(cache, "user-1", CHAT.chatKey, "nope")).toBeNull();
  expect(findCachedMemory(cache, "user-1", chatKeyOf(2), "m2")).toBeNull();
  expect(findCachedMemory(cache, "user-2", CHAT.chatKey, "m2")).toBeNull();
});

function selectionPage(
  mode: "all" | "explicit",
  keys: readonly string[],
  next: string | null,
  epoch = 7,
) {
  return Response.json({
    kind: "selection",
    mode,
    accessEpoch: epoch,
    items: keys.map((chatKey: string) => ({ chatKey })),
    next,
  });
}

test("a Space's chats are read to the end, and Select All needs its first page only", async () => {
  const paged = scriptedClient((url: URL) =>
    url.searchParams.get("after") === null
      ? selectionPage("explicit", [chatKeyOf(1)], chatKeyOf(1))
      : selectionPage("explicit", [chatKeyOf(2)], null),
  );
  const client = harness.client();
  const read = (await client.fetchQuery(
    spaceChatsQuery(paged.client, "user-1", "group-1"),
  )) as { mode: string; keys: ReadonlySet<string>; complete: boolean };
  expect(read.mode).toBe("explicit");
  expect([...read.keys]).toEqual([chatKeyOf(1), chatKeyOf(2)]);
  expect(read.complete).toBe(true);
  expect(paged.sent[1]?.url).toContain("expectedAccessEpoch=7");
  const all = scriptedClient(() =>
    selectionPage("all", [chatKeyOf(1)], chatKeyOf(1)),
  );
  const everything = (await client.fetchQuery(
    spaceChatsQuery(all.client, "user-1", "group-2"),
  )) as { mode: string };
  expect(everything.mode).toBe("all");
  expect(all.sent).toHaveLength(1);
});

test("a Space whose selection changed while it was read, or was refused, names no chats", async () => {
  const moved = scriptedClient((url: URL) =>
    url.searchParams.get("after") === null
      ? selectionPage("explicit", [chatKeyOf(1)], chatKeyOf(1))
      : selectionPage("explicit", [chatKeyOf(2)], null, 8),
  );
  const client = harness.client();
  expect(
    await client.fetchQuery(spaceChatsQuery(moved.client, "user-1", "g")),
  ).toBeNull();
  const refused = scriptedClient(() =>
    Response.json({ kind: "not_authorized" }, { status: 403 }),
  );
  expect(
    await client.fetchQuery(spaceChatsQuery(refused.client, "user-1", "h")),
  ).toBeNull();
});

const WHATSAPP = connection("whatsapp");
const LINKED = { version: 1 as const, ...WHATSAPP };

function phone(events: number, over: r<Record<number, object>> = {}) {
  const fake = new FakeDevice();
  fake.open.set("whatsapp", WHATSAPP);
  fake.timelines.set(
    CHAT.chatKey,
    Array.from({ length: events }, (_, index) => {
      const sequence = events - index;
      return message(sequence, over[sequence] ?? {});
    }),
  );
  return fake;
}

async function lookup(fake: r<FakeDevice>, ids: readonly string[]) {
  const readModel = createReadModel(fake.native);
  return (await harness
    .client()
    .fetchQuery(
      sourceLookupQuery(readModel, LINKED, CHAT.chatKey, "memory-1", ids),
    )) as {
    found: ReadonlyMap<string, { senderId: string; snippet: string }>;
    complete: boolean;
  };
}

test("cited messages are found by reading the chat back, and reading stops once all are found", async () => {
  const fake = phone(350, {
    340: { text: "Ah Ma's   check-up\nevery 2nd Saturday", senderId: "grace" },
    10: { text: "Older plan" },
  });
  const both = await lookup(fake, ["message-340", "message-10"]);
  expect(both.complete).toBe(true);
  expect(both.found.get("message-340")).toEqual({
    senderId: "grace",
    snippet: "Ah Ma's check-up every 2nd Saturday",
  });
  expect(both.found.get("message-10")?.snippet).toBe("Older plan");
  expect(fake.callsFor("readTimeline")).toHaveLength(4);
  fake.calls.length = 0;
  harness.reset();
  const newest = await lookup(fake, ["message-340"]);
  expect(newest.complete).toBe(true);
  expect(fake.callsFor("readTimeline")).toHaveLength(1);
});

test("a cited message is deleted only when the whole chat was read without it; a removed one counts as gone", async () => {
  const fake = phone(250, { 100: { removed: true, text: "" } });
  const result = await lookup(fake, [
    "message-100",
    "message-gone",
    "message-5",
  ]);
  expect(result.complete).toBe(true);
  expect([...result.found.keys()]).toEqual(["message-5"]);
  const entries = sourceEntries(
    [
      { sourceMessageId: "message-5", sentAt: "2026-10-01T00:05:00.000Z" },
      { sourceMessageId: "message-gone", sentAt: "2026-10-02T00:00:00.000Z" },
    ],
    { kind: "own" },
    {
      lookup: result as never,
      pending: false,
      names: new Map([["peer", "Auntie Grace"]]),
    },
  );
  expect(
    entries.map((entry) => [entry.key, entry.display.kind, entry.sender]),
  ).toEqual([
    ["message-gone", "deleted", null],
    ["message-5", "present", "Auntie Grace"],
  ]);
});

test("a chat too long to read whole does not call an unfound message deleted", async () => {
  const fake = phone(10_150);
  const result = await lookup(fake, ["message-1"]);
  expect(result.complete).toBe(false);
  expect(result.found.size).toBe(0);
  expect(fake.callsFor("readTimeline")).toHaveLength(100);
  const [entry] = sourceEntries(
    [{ sourceMessageId: "message-1", sentAt: "2026-10-01T00:01:00.000Z" }],
    { kind: "own" },
    { lookup: result as never, pending: false, names: new Map() },
  );
  expect(entry?.display.kind).toBe("unchecked");
});

test("sources say they are being looked for, could not be, or are another member's and stay closed", () => {
  const citations = [CITATION];
  const none = { lookup: null, names: new Map<string, string>() };
  expect(
    sourceEntries(citations, { kind: "own" }, { ...none, pending: true })[0]
      ?.display,
  ).toEqual({
    kind: "checking",
  });
  expect(
    sourceEntries(citations, { kind: "own" }, { ...none, pending: false })[0]
      ?.display,
  ).toEqual({
    kind: "unchecked",
  });
  // Another member's message text is never read, whatever this phone holds.
  const shared = sourceEntries(
    citations,
    { kind: "shared", name: "Mei" },
    {
      lookup: {
        found: new Map([["message-1", { senderId: "x", snippet: "secret" }]]),
        complete: true,
      },
      pending: false,
      names: new Map(),
    },
  );
  expect(shared).toEqual([
    {
      key: "message-1",
      sentAt: CITATION.sentAt,
      sender: "Mei",
      display: { kind: "other", owner: "Mei" },
    },
  ]);
});

test("a delete is idle, then deleting, then deleted; a memory already gone is deleted; a refusal to answer is a failure", () => {
  expect(deleteStep({ status: "idle", data: undefined })).toBe("idle");
  expect(deleteStep({ status: "pending", data: undefined })).toBe("deleting");
  expect(deleteStep({ status: "success", data: "deleted" })).toBe("deleted");
  expect(deleteStep({ status: "success", data: "not_found" })).toBe("deleted");
  expect(deleteStep({ status: "success", data: "unavailable" })).toBe("failed");
  expect(deleteStep({ status: "error", data: undefined })).toBe("failed");
});

test("deleting a memory asks first with Delete and Cancel, and nothing is deleted unless Delete is chosen", () => {
  let deleted = 0;
  let cancelled = 0;
  const dialog = deleteDialog({
    visible: true,
    onDelete: () => {
      deleted += 1;
    },
    onCancel: () => {
      cancelled += 1;
    },
  });
  expect(dialog).toMatchObject({
    visible: true,
    title: "Delete this memory?",
    message: "It will no longer be used for suggestions.",
  });
  expect(dialog.actions.map((action) => [action.label, action.tone])).toEqual([
    ["Delete", "destructive"],
  ]);
  // Cancel, the dim and the back gesture all run onCancel, which deletes nothing.
  dialog.onCancel();
  expect([deleted, cancelled]).toEqual([0, 1]);
  dialog.actions[0]?.onPress();
  expect(deleted).toBe(1);
  expect(
    deleteDialog({
      visible: false,
      onDelete: () => undefined,
      onCancel: () => undefined,
    }).visible,
  ).toBe(false);
});

test("the network of a chat the phone has not listed is optional on a result", () => {
  const unknown: SourceNetwork | null = null;
  expect(
    ownMemoryResults([item("a")], { ...CHAT, network: unknown }, null)[0]?.chat
      .network,
  ).toBeNull();
});
