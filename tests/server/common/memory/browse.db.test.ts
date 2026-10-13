import {
  memoryPage,
  type BrowsedMemory,
  type MemoryPageRequest,
} from "@server/common/memory/browse";
import type { TenantSchema } from "@server/common/tenant-db/schema";
import { expect, test } from "bun:test";
import type { Kysely } from "kysely";
import {
  chatHistory,
  historyCitation,
  seedHistory,
} from "../../../support/memory-history";
import { makeTenantDb } from "../../../support/tenant-db-fixture";

const CHAT_A = "a".repeat(64);
const CHAT_B = "b".repeat(64);
const CHAT_C = "c".repeat(64);
// Memories 3 and 4 share an evidence time, so the commit time orders them; 5 and 6 tie on both but their ids.
const TIES = [0, 1, 2, 3, 3, 4, 4, 5];
const chatA = chatHistory("a", CHAT_A, 8, (index) => TIES[index]!);
// Memories 5 and 6 tie on evidence and commit time.
chatA[6]!.createdAt = chatA[5]!.createdAt;
const chatB = chatHistory("b", CHAT_B, 4, (index) => index * 2 + 1);
const chatC = chatHistory("c", CHAT_C, 3);

/** Chat A's history: 1 replaced by 2 and 3; 4 deleted at its source; 5 replaced by 7, then edited at its source. */
const HISTORY = {
  memories: [...chatA, ...chatB, ...chatC],
  supersessions: [
    { oldMemoryId: chatA[1]!.id, newMemoryId: chatA[2]!.id },
    { oldMemoryId: chatA[1]!.id, newMemoryId: chatA[3]!.id },
    { oldMemoryId: chatA[5]!.id, newMemoryId: chatA[7]!.id },
  ],
  invalidations: [
    { memoryId: chatA[4]!.id, reason: "source_deleted" as const },
    { memoryId: chatA[5]!.id, reason: "source_edited" as const },
  ],
};

/** Every page from the first to the last, `limit` at a time. */
async function allPages(
  db: Kysely<TenantSchema>,
  request: r<Omit<MemoryPageRequest, "after">>,
) {
  const pages: BrowsedMemory[][] = [];
  let page = await memoryPage(db, request);
  pages.push(page.items);
  while (page.next !== null) {
    page = await memoryPage(db, { ...request, after: page.next });
    pages.push(page.items);
  }
  return pages;
}

const newestFirst = (
  rows: readonly r<{ id: string }>[],
  order: readonly number[],
) => order.map((index) => rows[index]!.id);

test("a chat's memories page newest first by evidence, then commit, then id; each carries its status, replacements, reasons and citations", async () => {
  const tenant = await makeTenantDb();
  try {
    await tenant.write((_db, client) => seedHistory(client, HISTORY));
    const pages = await tenant.read((db) =>
      allPages(db, { chatKeys: [CHAT_A], limit: 3 }),
    );
    expect(pages.map((page) => page.length)).toEqual([3, 3, 2]);
    const items = pages.flat();
    expect(items.map((memory) => memory.id)).toEqual(
      newestFirst(chatA, [7, 6, 5, 4, 3, 2, 1, 0]),
    );
    const byId = new Map(items.map((memory) => [memory.id, memory]));
    const status = (index: number) => {
      const memory = byId.get(chatA[index]!.id)!;
      return [memory.status, memory.supersededBy, memory.reasons];
    };
    expect(status(0)).toEqual(["active", [], []]);
    expect(status(1)).toEqual(["superseded", [chatA[2]!.id, chatA[3]!.id], []]);
    expect(status(4)).toEqual(["invalidated", [], ["source_deleted"]]);
    // Replaced, then its source edited: invalidated, and still linked to its replacement.
    expect(status(5)).toEqual([
      "invalidated",
      [chatA[7]!.id],
      ["source_edited"],
    ]);
    expect(status(7)).toEqual(["active", [], []]);
    const first = byId.get(chatA[0]!.id)!;
    expect(first).toMatchObject({
      chatKey: CHAT_A,
      content: chatA[0]!.content,
      speakerRef: chatA[0]!.speakerRef,
      subjectRef: null,
      sourceStartAt: "2026-10-01T00:00:00.000Z",
      sourceEndAt: "2026-10-01T00:01:00.000Z",
      recordedAt: 1000,
      citations: [historyCitation(chatA[0]!)],
    });
    // Other chats of the tenant never appear.
    expect(items.every((memory) => memory.chatKey === CHAT_A)).toBe(true);
  } finally {
    await tenant.cleanup();
  }
});

test("several chats page together in one newest-first order, and a page after the last memory is empty", async () => {
  const tenant = await makeTenantDb();
  try {
    await tenant.write((_db, client) => seedHistory(client, HISTORY));
    const pages = await tenant.read((db) =>
      allPages(db, { chatKeys: [CHAT_A, CHAT_B], limit: 5 }),
    );
    const items = pages.flat();
    const expected = [...chatA, ...chatB]
      .sort(
        (a, b) =>
          b.sourceStartAt.localeCompare(a.sourceStartAt) ||
          b.createdAt - a.createdAt ||
          b.id.localeCompare(a.id),
      )
      .map((row) => row.id);
    expect(items.map((memory) => memory.id)).toEqual(expected);
    expect(pages.map((page) => page.length)).toEqual([5, 5, 2]);
    const last = items.at(-1)!;
    const after = await tenant.read((db) =>
      memoryPage(db, {
        chatKeys: [CHAT_A, CHAT_B],
        after: {
          sourceStartAt: last.sourceStartAt,
          recordedAt: last.recordedAt,
          id: last.id,
        },
        limit: 5,
      }),
    );
    expect(after).toEqual({ items: [], next: null });
    expect(
      await tenant.read((db) => memoryPage(db, { chatKeys: [], limit: 5 })),
    ).toEqual({ items: [], next: null });
    await expect(
      tenant.read((db) => memoryPage(db, { chatKeys: [CHAT_A], limit: 0 })),
    ).rejects.toThrow(RangeError);
  } finally {
    await tenant.cleanup();
  }
});
