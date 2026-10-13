import {
  searchOwnerMemories,
  type OwnerSearchPolicy,
} from "@server/common/memory/search-owner";
import { vectorBytes } from "@server/common/memory/vectors";
import { tenantMigrations } from "@server/common/tenant-db/migrate";
import {
  insertCalendarEntries,
  type CalendarRow,
} from "@server/common/tenant-db/queries/calendar";
import {
  insertCitations,
  insertSupersessions,
  invalidateCiting,
} from "@server/common/tenant-db/queries/memories";
import {
  insertSourceMessages,
  sourceRefId,
} from "@server/common/tenant-db/queries/sources";
import { runTenantBatch } from "@server/common/tenant-db/queries/statements";
import { expect, test } from "bun:test";
import { syntheticVector } from "../../../support/embedder-fake";
import {
  EMBEDDING_MODEL,
  citationOf,
  exactRanking,
  ownerMemories,
  seedOwnerMemories,
  speakerOf,
  type OwnerMemory,
} from "../../../support/owner-memories";
import { makeTenantDb } from "../../../support/tenant-db-fixture";

const DIMS = 8;
const CHAT_A = "a".repeat(64);
const CHAT_B = "b".repeat(64);
const CHAT_C = "c".repeat(64);
const K = 5;
// The statement's two branches: rank every active memory of the chats, or the index's neighbours.
const EXACT: OwnerSearchPolicy = { exactMaxRows: 10_000, overfetch: 8 };
// With 60 memories in the tenant, 100 × k neighbours always reach every memory.
const APPROXIMATE: OwnerSearchPolicy = { exactMaxRows: 0, overfetch: 100 };
const POLICIES = [
  [EXACT, "exact"],
  [APPROXIMATE, "approximate"],
] as const;

const vectorOf = (index: number) =>
  Float32Array.from(syntheticVector(`memory ${index}`, DIMS));
const queryOf = (index: number) =>
  Float32Array.from(syntheticVector(`query ${index}`, DIMS));

/** 60 memories, alternating between chats A and B: memory `i` is in A when `i` is even. */
const memories = ownerMemories(60, [CHAT_A, CHAT_B], vectorOf);
const inChatA = memories.filter((memory) => memory.chatKey === CHAT_A);

async function seeded(extra: readonly r<OwnerMemory>[] = []) {
  const tenant = await makeTenantDb(tenantMigrations(DIMS));
  await tenant.write((_db, client) =>
    seedOwnerMemories(client, [...memories, ...extra], DIMS),
  );
  return {
    ...tenant,
    search: (
      query: r<Float32Array>,
      policy: r<OwnerSearchPolicy>,
      chatKeys: readonly string[] = [CHAT_A],
      k = K,
    ) =>
      tenant.read((db) =>
        searchOwnerMemories(
          db,
          { chatKeys, vector: vectorBytes(query), model: EMBEDDING_MODEL, k },
          policy,
        ),
      ),
  };
}

test("without text, hits are the exact cosine ranking of the chats' active memories, with citations", async () => {
  const tenant = await seeded();
  try {
    for (let query = 0; query < 10; query++) {
      const expected = exactRanking(inChatA, queryOf(query), K);
      for (const [policy, method] of POLICIES) {
        const found = await tenant.search(queryOf(query), policy);
        expect(found.hits.map((hit) => hit.id)).toEqual(expected);
        expect(found.coverage).toEqual({ method, candidates: 30 });
      }
    }
    const memory = memories[4]!;
    expect((await tenant.search(memory.vector, EXACT)).hits[0]).toEqual({
      id: memory.id,
      chatKey: CHAT_A,
      content: `Synthetic memory ${memory.id} about the weekly cafe meeting.`,
      speakerRef: speakerOf(memory.id),
      subjectRef: null,
      sourceStartAt: "2026-10-01T00:00:00.000Z",
      sourceEndAt: "2026-10-01T00:01:00.000Z",
      score: expect.closeTo(1, 5),
      citations: [citationOf(memory.id)],
      calendar: [],
    });
  } finally {
    await tenant.cleanup();
  }
});

test("superseded and invalidated memories never appear; a replacement does", async () => {
  const query = memories[0]!.vector;
  // The replacement says the same thing as memory 0, so it ranks where memory 0 did.
  const replacement = { id: "replacement", chatKey: CHAT_A, vector: query };
  const tenant = await seeded([replacement]);
  try {
    const [nearest, second] = exactRanking(inChatA, query, 2);
    const cited = citationOf(second!);
    await tenant.write((_db, client) =>
      runTenantBatch(client, [
        ...insertSupersessions([
          { oldMemoryId: nearest!, newMemoryId: replacement.id },
        ]),
        // The second nearest memory's only source was deleted.
        ...invalidateCiting(
          sourceRefId(CHAT_A, cited.sourceMessageId, cited.revision),
          "source_deleted",
          2000,
        ),
      ]),
    );
    for (const [policy, method] of POLICIES) {
      const found = await tenant.search(query, policy, [CHAT_A], 100);
      const ids = found.hits.map((hit) => hit.id);
      expect(ids[0]).toBe(replacement.id);
      expect(ids).not.toContain(nearest);
      expect(ids).not.toContain(second);
      expect(found.coverage).toEqual({ method, candidates: 29 });
      expect(ids).toHaveLength(29);
    }
  } finally {
    await tenant.cleanup();
  }
});

test("only the given chats are searched", async () => {
  const tenant = await seeded([
    { id: "chat-c-memory", chatKey: CHAT_C, vector: memories[1]!.vector },
  ]);
  try {
    // Memory 1 (chat B) and the chat C memory are the query's exact matches.
    const query = memories[1]!.vector;
    for (const [policy] of POLICIES) {
      const onlyA = await tenant.search(query, policy, [CHAT_A], 100);
      expect(onlyA.hits.map((hit) => hit.id).sort()).toEqual(
        inChatA.map((memory) => memory.id),
      );
      const both = await tenant.search(query, policy, [CHAT_A, CHAT_B]);
      expect(both.hits.map((hit) => hit.id)).toEqual(
        exactRanking(memories, query, K),
      );
      expect(both.hits[0]!.id).toBe(memories[1]!.id);
      expect(both.coverage.candidates).toBe(60);
      expect(await tenant.search(query, policy, [])).toEqual({
        hits: [],
        coverage: { method: "exact", candidates: 0 },
      });
    }
  } finally {
    await tenant.cleanup();
  }
});

test("approximate coverage counts the in-scope neighbours it ranked; other models' vectors are never compared", async () => {
  const query = memories[2]!.vector;
  const tenant = await seeded([
    { id: "old-model", chatKey: CHAT_A, vector: query, model: "old-model" },
  ]);
  try {
    // Five neighbours from the whole tenant, kept only where they are chat A's.
    const few = await tenant.search(query, { exactMaxRows: 0, overfetch: 1 });
    expect(few.coverage.method).toBe("approximate");
    expect(few.coverage.candidates).toBeLessThanOrEqual(K);
    expect(few.hits).toHaveLength(few.coverage.candidates);
    expect(few.hits[0]!.id).toBe(memories[2]!.id);
    for (const [policy] of POLICIES) {
      const found = await tenant.search(query, policy, [CHAT_A], 100);
      expect(found.hits.map((hit) => hit.id)).not.toContain("old-model");
      expect(found.coverage.candidates).toBe(30);
    }
  } finally {
    await tenant.cleanup();
  }
});

test("a memory's citations come oldest first", async () => {
  const tenant = await seeded();
  try {
    const memory = memories[6]!;
    // Two more sources, written newest first.
    const later = ["2026-10-01T00:00:50.000Z", "2026-10-01T00:00:40.000Z"].map(
      (sentAt, index) => ({
        sourceMessageId: `later-${index}`,
        revision: "original",
        sentAt,
      }),
    );
    await tenant.write((_db, client) =>
      runTenantBatch(client, [
        ...insertSourceMessages(
          CHAT_A,
          later.map((source) => ({
            ...source,
            senderRef: "b".repeat(64),
            contentDigest: "d".repeat(64),
          })),
        ),
        ...insertCitations(
          later.map((source) => ({
            memoryId: memory.id,
            sourceRefId: sourceRefId(
              CHAT_A,
              source.sourceMessageId,
              source.revision,
            ),
          })),
        ),
      ]),
    );
    const [hit] = (await tenant.search(memory.vector, EXACT)).hits;
    expect(hit!.citations).toEqual([
      citationOf(memory.id),
      later[1]!,
      later[0]!,
    ]);
  } finally {
    await tenant.cleanup();
  }
});

test("a memory carries its current calendar entries: not replaced, not cancellations", async () => {
  const tenant = await seeded();
  try {
    const [first, second] = [memories[8]!, memories[10]!];
    const entry = (
      id: string,
      memoryId: string,
      fields: r<Pick<CalendarRow, "kind"> & Partial<CalendarRow>>,
    ): CalendarRow => ({
      id,
      memoryId,
      previousEntryId: null,
      chatKey: CHAT_A,
      recordedAt: 1,
      fromAt: null,
      toAt: null,
      fromDate: null,
      toDate: null,
      timeZone: null,
      timeZoneSourceRefId: null,
      ...fields,
    });
    const day = (from: string, to: string) => ({
      kind: "date" as const,
      fromDate: from,
      toDate: to,
    });
    await tenant.write((_db, client) =>
      runTenantBatch(
        client,
        insertCalendarEntries([
          entry("e1", first.id, day("2026-10-05", "2026-10-06")),
          entry("e2", first.id, {
            kind: "instant",
            fromAt: "2026-10-08T02:00:00.000Z",
            toAt: "2026-10-08T02:00:00.000Z",
            timeZone: "+08:00",
            timeZoneSourceRefId: sourceRefId(
              CHAT_A,
              citationOf(first.id).sourceMessageId,
              "original",
            ),
          }),
          entry("e3", first.id, day("2026-10-09", "2026-10-10")),
          // A later memory moves e1 and cancels e3.
          entry("e4", second.id, {
            ...day("2026-10-07", "2026-10-08"),
            previousEntryId: "e1",
          }),
          entry("e5", second.id, { kind: "cancel", previousEntryId: "e3" }),
        ]),
      ),
    );
    const heads = async (vector: r<Float32Array>) =>
      (await tenant.search(vector, EXACT)).hits[0]!.calendar;
    expect(await heads(first.vector)).toEqual([
      {
        id: "e2",
        kind: "instant",
        fromAt: "2026-10-08T02:00:00.000Z",
        toAt: "2026-10-08T02:00:00.000Z",
        timeZone: "+08:00",
      },
    ]);
    expect(await heads(second.vector)).toEqual([
      { id: "e4", kind: "date", fromDate: "2026-10-07", toDate: "2026-10-08" },
    ]);
  } finally {
    await tenant.cleanup();
  }
});

test("a search with bad counts is a programming error", async () => {
  const tenant = await seeded();
  try {
    await expect(tenant.search(queryOf(0), EXACT, [CHAT_A], 0)).rejects.toThrow(
      RangeError,
    );
    await expect(
      tenant.search(queryOf(0), { exactMaxRows: -1, overfetch: 8 }),
    ).rejects.toThrow(RangeError);
  } finally {
    await tenant.cleanup();
  }
});
