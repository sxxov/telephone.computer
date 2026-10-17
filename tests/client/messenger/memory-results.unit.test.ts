import { afterEach, expect, test } from "bun:test";
import {
  deleteDialog,
  deleteStep,
} from "../../../packages/client/messenger/src/features/memories/deletion";
import type { FoundMemory } from "../../../packages/client/messenger/src/features/memories/found";
import {
  chatOfFound,
  memoryResultOf,
  ownerLabel,
  sourceCountLabel,
  citedFromLabel,
  dayLabel,
  dayTimeLabel,
  spaceLabel,
  type MemoryChat,
} from "../../../packages/client/messenger/src/features/memories/results";
import { spaceChatsQuery } from "../../../packages/client/messenger/src/features/memories/search-queries";
import { spaceNameOf } from "../../../packages/client/messenger/src/features/memories/spaces";
import {
  sourceEntries,
  sourceLookupQuery,
} from "../../../packages/client/messenger/src/features/memories/sources";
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

const CHAT_KEY = chatKeyOf(1);
const CHAT: MemoryChat = {
  chatKey: CHAT_KEY,
  network: "whatsapp",
  title: "Tan family",
};
const CITATION = {
  sourceMessageId: "message-1",
  sentAt: "2026-10-12T09:03:00.000Z",
};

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

function found(id: string, over: r<Partial<FoundMemory>> = {}): FoundMemory {
  return {
    id,
    text: `Memory ${id}`,
    sourceStartAt: "2026-10-12T09:00:00.000Z",
    sourceEndAt: "2026-10-12T09:00:00.000Z",
    status: "active",
    supersededBy: [],
    replacedBy: null,
    reasons: [],
    owner: { kind: "own" },
    chat: { key: CHAT_KEY, network: "whatsapp" },
    space: null,
    citations: [CITATION],
    ...over,
  };
}

test("a found memory becomes a result: an invalidated one is left out and a replaced one names what replaced it", () => {
  const of = (memory: FoundMemory) => memoryResultOf(memory, CHAT);
  expect(of(found("new", { space: { id: "s-1", name: "Family" } }))).toEqual({
    id: "new",
    text: "Memory new",
    owner: { kind: "own" },
    chat: CHAT,
    at: "2026-10-12T09:00:00.000Z",
    spaceName: "Family",
    citations: [CITATION],
    replacedBy: null,
  });
  expect(
    of(
      found("old", {
        status: "superseded",
        supersededBy: ["new"],
        replacedBy: { id: "new", text: "Lunch is at Auntie Grace's" },
      }),
    )?.replacedBy,
  ).toEqual({ text: "Lunch is at Auntie Grace's" });
  // No replacement in use: it is still struck through, with nothing to quote.
  expect(
    of(found("later", { status: "superseded", supersededBy: ["gone"] }))
      ?.replacedBy,
  ).toEqual({ text: null });
  expect(
    of(found("gone", { status: "invalidated", reasons: ["user_deleted"] })),
  ).toBeNull();
  // Another member's memory names them, and the id the Sources read asks for.
  expect(
    of(
      found("theirs", {
        owner: { kind: "member", tenantId: "user-mei", name: "A Space member" },
      }),
    )?.owner,
  ).toEqual({ kind: "shared", name: "A Space member", tenantId: "user-mei" });
});

test("a result's chat is the phone's name for the chat when it lists it, else what the network says", () => {
  const listed = new Map([[CHAT_KEY!, CHAT]]);
  expect(chatOfFound(found("a"), listed)).toEqual(CHAT);
  // The person's chat of the conversation, which this phone has not listed (a long chat list is paged).
  expect(
    chatOfFound(
      found("a", { chat: { key: "k".repeat(64), network: "instagram" } }),
      listed,
    ),
  ).toEqual({
    chatKey: "k".repeat(64),
    network: "instagram",
    title: "Instagram chat",
  });
  // A conversation only a Space shows: no chat key, and no name on the server to give it.
  expect(
    chatOfFound(
      found("a", { chat: { key: null, network: "whatsapp" } }),
      listed,
    ),
  ).toEqual({ chatKey: null, network: "whatsapp", title: "WhatsApp chat" });
  expect(
    chatOfFound(found("a", { chat: { key: null, network: null } }), listed),
  ).toEqual({ chatKey: null, network: null, title: "Chat" });
});

test("labels say who owns a memory, how many messages it cites, and the Space and date it came from", () => {
  expect(ownerLabel({ kind: "own" })).toBe("Yours");
  expect(
    ownerLabel({ kind: "shared", name: "Mei", tenantId: "user-mei" }),
  ).toBe("Shared by Mei");
  expect(sourceCountLabel(1)).toBe("1 source");
  expect(sourceCountLabel(2)).toBe("2 sources");
  expect(citedFromLabel(1)).toBe("Cited from 1 message");
  expect(citedFromLabel(2)).toBe("Cited from 2 messages");
  expect(spaceLabel("Family")).toBe("Family Space");
  expect(spaceLabel("Family Space")).toBe("Family Space");
});

// Dates are the phone's own: its calendar day, in its language and its 12 or 24 hour clock (`Intl`),
// with the year only when it is not this year. The tests name the locale and zone the phone would give.
const now = Date.parse("2026-10-17T12:00:00Z");
const UTC = { locale: "en-GB", timeZone: "UTC" } as const;
const KUALA_LUMPUR = {
  locale: "en-GB",
  timeZone: "Asia/Kuala_Lumpur",
} as const;
const LOS_ANGELES = {
  locale: "en-GB",
  timeZone: "America/Los_Angeles",
} as const;

test("a day is the phone's calendar day: the same instant is the next day in Kuala Lumpur and the same day in Los Angeles", () => {
  // 16:30 UTC is 00:30 the next morning in Kuala Lumpur (UTC+8) and 09:30 in Los Angeles (UTC-7).
  const sent = "2026-10-12T16:30:00Z";
  expect(dayLabel(sent, now, UTC)).toBe("12 Oct");
  expect(dayLabel(sent, now, KUALA_LUMPUR)).toBe("13 Oct");
  expect(dayLabel(sent, now, LOS_ANGELES)).toBe("12 Oct");
  expect(dayTimeLabel(sent, now, UTC)).toBe("12 Oct, 16:30");
  expect(dayTimeLabel(sent, now, KUALA_LUMPUR)).toBe("13 Oct, 00:30");
  expect(dayTimeLabel(sent, now, LOS_ANGELES)).toBe("12 Oct, 09:30");
  // A time is a number of milliseconds too (a Space shares a chat at one).
  expect(dayLabel(Date.parse(sent), now, KUALA_LUMPUR)).toBe("13 Oct");
});

test("the year shows when it is not this year, read on the same calendar as the day", () => {
  expect(dayLabel("2025-03-08T09:03:00Z", now, UTC)).toBe("8 Mar 2025");
  // New Year's Eve in UTC is already next year in Kuala Lumpur, which is not the year of the day it is "now".
  const eve = Date.parse("2026-12-31T12:00:00Z");
  expect(dayLabel("2026-12-31T20:00:00Z", eve, UTC)).toBe("31 Dec");
  expect(dayLabel("2026-12-31T20:00:00Z", eve, KUALA_LUMPUR)).toBe(
    "1 Jan 2027",
  );
  expect(dayLabel("not a time", now)).toBe("");
  expect(dayTimeLabel("not a time", now)).toBe("");
});

test("with no locale or zone named, a date is written in the phone's own", () => {
  const phone = new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
  });
  const sent = "2026-10-12T09:03:00";
  expect(dayLabel(sent, now)).toBe(phone.format(new Date(sent)));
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
    CHAT_KEY,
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
      sourceLookupQuery(readModel, LINKED, CHAT_KEY, "memory-1", ids),
    )) as {
    found: ReadonlyMap<string, { senderId: string; snippet: string }>;
  };
}

test("cited messages are found by id in one read, wherever they are in the chat, and no timeline is paged", async () => {
  const fake = phone(10_150, {
    340: { text: "Ah Ma's   check-up\nevery 2nd Saturday", senderId: "grace" },
    10: { text: "Older plan" },
  });
  const both = await lookup(fake, ["message-340", "message-10", "message-340"]);
  expect(both.found.get("message-340")).toEqual({
    senderId: "grace",
    snippet: "Ah Ma's check-up every 2nd Saturday",
  });
  expect(both.found.get("message-10")?.snippet).toBe("Older plan");
  expect(fake.callsFor("readTimeline")).toHaveLength(0);
  // One read, the ids once each.
  const reads = fake.callsFor("readMessages");
  expect(reads).toHaveLength(1);
  expect(reads[0]?.request.messageIds).toEqual(["message-340", "message-10"]);
  expect(reads[0]?.request.chatKey).toBe(CHAT.chatKey);
});

test("a long list of citations is looked up a native page of ids at a time", async () => {
  const fake = phone(5);
  const ids = Array.from(
    { length: 250 },
    (_, index) => `message-${String(index)}`,
  );
  const result = await lookup(fake, ids);
  expect([...result.found.keys()].sort()).toEqual(
    ["message-1", "message-2", "message-3", "message-4", "message-5"].sort(),
  );
  expect(
    fake
      .callsFor("readMessages")
      .map((call) => (call.request.messageIds as string[]).length),
  ).toEqual([100, 100, 50]);
});

test("the lookup runs with React Native's AbortSignal, which has no throwIfAborted, and stops once the signal is aborted", async () => {
  const fake = phone(5, { 2: { text: "Quiet signal" } });
  const options = sourceLookupQuery(
    createReadModel(fake.native),
    LINKED,
    CHAT_KEY!,
    "memory-1",
    ["message-2"],
  );
  const run = options.queryFn as unknown as (
    context: r<{ signal: unknown }>,
  ) => Promise<{ found: ReadonlyMap<string, { snippet: string }> }>;
  // The device's signal: `aborted` only (the Sources sheet showed every source as unchecked until this).
  const result = await run({ signal: { aborted: false } });
  expect(result.found.get("message-2")?.snippet).toBe("Quiet signal");
  await expect(run({ signal: { aborted: true } })).rejects.toThrow("cancelled");
});

test("a cited message the lookup does not find is deleted from the phone; a removed one counts as gone", async () => {
  const fake = phone(250, { 100: { removed: true, text: "" } });
  const result = await lookup(fake, [
    "message-100",
    "message-gone",
    "message-5",
  ]);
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
    { kind: "shared", name: "Mei", tenantId: "user-mei" },
    {
      lookup: {
        found: new Map([["message-1", { senderId: "x", snippet: "secret" }]]),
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
