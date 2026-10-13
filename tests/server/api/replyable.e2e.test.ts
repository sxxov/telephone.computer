import { ListReplyableResult } from "@common/contracts/http/groups";
import { parseResponse } from "@common/contracts/parse-response";
import {
  advanceChatProgress,
  flagReplyableTargets,
} from "@server/common/control-db/queries/replyable-targets";
import { targetKey } from "@server/common/suggest/target-key";
import { type } from "arktype";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createFiftyMemberGroup } from "../../support/groups-api";

let api: Awaited<ReturnType<typeof createFiftyMemberGroup>>;
let base: string;
let chatKey: string;
const T0 = Date.UTC(2026, 9, 1);
const MINUTE = 60_000;
const from = new Date(T0).toISOString();
const to = new Date(T0 + 100 * MINUTE).toISOString();

/** Message `index` of the chat, sent `index` minutes after T0; pairs share a time (S12). */
function target(chat: string, index: number) {
  const sourceMessageId = `message-${index}`;
  return {
    targetKey: targetKey({
      network: "whatsapp",
      canonicalChatId: chat,
      sourceMessageId,
    }),
    network: "whatsapp" as const,
    canonicalChatId: chat,
    sourceMessageId,
    sentAt: T0 + Math.floor(index / 2) * 2 * MINUTE,
    classifiedAt: T0,
  };
}

beforeAll(async () => {
  api = await createFiftyMemberGroup();
  base = `/v2/groups/${api.created.groupId}/replyable`;
  chatKey = api.chats[0]!;
  const assigned = await api.requests[0]!(
    `/v2/groups/${api.created.groupId}/assignments/${chatKey}`,
    {},
    "PUT",
  );
  expect(assigned.status).toBe(200);
  await assigned.arrayBuffer();
  // 120 targets in the chat, 100 of them in [T0, T0 + 100 min), and 10 in another chat.
  const flagged = [
    ...Array.from({ length: 120 }, (_, index) => target(chatKey, index)),
    ...Array.from({ length: 10 }, (_, index) => target(api.chats[1]!, index)),
  ];
  await api.control.batch(flagReplyableTargets(api.control, flagged));
});

afterAll(async () => {
  await api.cleanup();
});

async function list(userIndex: number, query: string) {
  const response = await api.requests[userIndex]!(`${base}?${query}`);
  const result = parseResponse(ListReplyableResult, await response.json());
  if (result instanceof type.errors || result.kind === "unsupported")
    throw new Error(`Invalid replyable response (${response.status})`);
  return { status: response.status, result };
}

function rangeQuery(chat: string, limit: number, cursor?: string) {
  const params = new URLSearchParams({ chatKey: chat, from, to });
  params.set("limit", String(limit));
  if (cursor !== undefined) params.set("cursor", cursor);
  return params.toString();
}

/** Every page of the range as one member reads them, following the cursor. */
async function allPages(userIndex: number, limit: number) {
  const pages = [];
  let cursor: string | undefined;
  do {
    const page = await list(userIndex, rangeQuery(chatKey, limit, cursor));
    if (page.result.kind !== "replyable") throw new Error(page.result.kind);
    pages.push(page.result);
    cursor = page.result.next ?? undefined;
  } while (cursor !== undefined);
  return pages;
}

test("a member pages a chat's targets in [from, to) in time order, ties broken by target key", async () => {
  const pages = await allPages(17, 30);
  expect(pages.map((page) => page.items.length)).toEqual([30, 30, 30, 10]);
  expect(new Set(pages.map((page) => page.accessEpoch)).size).toBe(1);
  const listed = pages.flatMap((page) => page.items);
  const expected = Array.from({ length: 100 }, (_, index) =>
    target(chatKey, index),
  )
    .sort((a, b) =>
      a.sentAt === b.sentAt
        ? a.targetKey < b.targetKey
          ? -1
          : 1
        : a.sentAt - b.sentAt,
    )
    .map((item) => ({
      targetKey: item.targetKey,
      sourceMessageId: item.sourceMessageId,
      sentAt: new Date(item.sentAt).toISOString(),
    }));
  expect(listed).toEqual(expected);
  // The message sent exactly at `to` is left out; the first, sent at `from`, is in.
  expect(listed[0]!.sentAt).toBe(from);
  expect(listed.some((item) => item.sentAt === to)).toBe(false);
});

test("the watermark tells processed from not yet processed", async () => {
  const before = await list(0, rangeQuery(chatKey, 10));
  expect(before.result).toMatchObject({ kind: "replyable", watermark: null });
  const owner = api.users[0]!.userId;
  await api.control.run(
    advanceChatProgress(api.control, {
      tenantId: owner,
      chatKey,
      throughSeq: 400,
      throughAt: T0 + 90 * MINUTE,
      now: T0,
    }),
  );
  // Another chat's progress, and an older report for this one, change nothing.
  await api.control.batch([
    advanceChatProgress(api.control, {
      tenantId: owner,
      chatKey: api.chats[1]!,
      throughSeq: 900,
      throughAt: T0 + 500 * MINUTE,
      now: T0,
    }),
    advanceChatProgress(api.control, {
      tenantId: owner,
      chatKey,
      throughSeq: 100,
      throughAt: T0 + 10 * MINUTE,
      now: T0,
    }),
  ]);
  const after = await list(3, rangeQuery(chatKey, 10));
  expect(after.result).toMatchObject({
    kind: "replyable",
    watermark: {
      processedThroughAt: new Date(T0 + 90 * MINUTE).toISOString(),
    },
  });
});

test("a non-member, or a chat not assigned to the group, is refused with 403", async () => {
  const left = await api.requests[9]!(
    `/v2/groups/${api.created.groupId}/leave`,
    {},
  );
  expect(left.status).toBe(200);
  await left.arrayBuffer();
  expect(await list(9, rangeQuery(chatKey, 10))).toEqual({
    status: 403,
    result: { kind: "not_authorized" },
  });
  // The owner registered chats[1] but never assigned it to the group.
  for (const userIndex of [0, 5])
    expect(await list(userIndex, rangeQuery(api.chats[1]!, 10))).toEqual({
      status: 403,
      result: { kind: "not_authorized" },
    });
});

test("a cursor is bound to its query and its access epoch", async () => {
  const first = await list(2, rangeQuery(chatKey, 10));
  if (first.result.kind !== "replyable" || first.result.next === null)
    throw new Error("Expected a second page");
  const cursor = first.result.next;
  const otherRange = new URLSearchParams({
    chatKey,
    from,
    to: new Date(T0 + 50 * MINUTE).toISOString(),
    cursor,
  });
  const moved = await api.requests[2]!(`${base}?${otherRange.toString()}`);
  expect(moved.status).toBe(400);
  expect(await moved.json()).toEqual({ kind: "invalid_request" });
  for (const query of [
    `chatKey=${chatKey}&from=${to}&to=${from}`,
    `chatKey=${chatKey}&from=${from}`,
    `chatKey=${chatKey}&from=${from}&to=${to}&cursor=nonsense`,
  ]) {
    const refused = await api.requests[2]!(`${base}?${query}`);
    expect(refused.status).toBe(400);
    await refused.arrayBuffer();
  }
  const left = await api.requests[11]!(
    `/v2/groups/${api.created.groupId}/leave`,
    {},
  );
  expect(left.status).toBe(200);
  await left.arrayBuffer();
  expect(await list(2, rangeQuery(chatKey, 10, cursor))).toEqual({
    status: 409,
    result: { kind: "access_changed" },
  });
  const restarted = await list(2, rangeQuery(chatKey, 10));
  expect(restarted.result).toMatchObject({
    kind: "replyable",
    accessEpoch: first.result.accessEpoch + 1,
  });
});
