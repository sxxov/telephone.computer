import { createAssignmentQueries } from "@server/common/control-db/queries/assignments";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import { createManualClock } from "../../../support/clock";
import {
  searchChatKey,
  type SearchMemory,
  type SearchOwner,
} from "../../../support/group-search-fixture";
import {
  SEARCH_GROUP,
  startGroupSearch,
} from "../../../support/group-search-harness";
import { exactRanking } from "../../../support/owner-memories";

const signal = new AbortController().signal;
// The actor assigns one of two chats; owner-1 selects all of its registered chats; owner-2 assigns one of two.
const OWNERS: readonly SearchOwner[] = [
  {
    tenantId: "actor",
    assigned: [searchChatKey(0, 0)],
    unassigned: [searchChatKey(0, 1)],
  },
  {
    tenantId: "owner-1",
    assigned: [searchChatKey(1, 0), searchChatKey(1, 1)],
    unassigned: [],
    // Memories of a chat the owner never registered are outside Select All.
    unregistered: [searchChatKey(1, 2)],
    selectAll: true,
  },
  {
    tenantId: "owner-2",
    assigned: [searchChatKey(2, 0)],
    unassigned: [searchChatKey(2, 1)],
  },
];
const ELIGIBLE = new Set(OWNERS.flatMap((owner) => owner.assigned));
const eligible = (memories: readonly SearchMemory[]) =>
  memories.filter((memory) => ELIGIBLE.has(memory.chatKey));

test("hits are the exact top k of the eligible chats across owners; an unassigned chat's memories are absent although its owner is a member", async () => {
  const search = await startGroupSearch({ owners: OWNERS, perChat: 20 });
  try {
    const shared = eligible(search.memories);
    expect(shared).toHaveLength(80);
    for (let query = 0; query < 5; query++) {
      const vector = search.query();
      const found = await search.search(vector, 10);
      expect(found).toMatchObject({
        kind: "found",
        accessEpoch: 0,
        coverage: {
          owners: 3,
          ownersSearched: 3,
          timedOut: 0,
          truncated: false,
        },
      });
      if (found.kind !== "found") throw new Error("Expected hits");
      expect(found.hits.map((hit) => hit.id)).toEqual(
        exactRanking(shared, vector, 10),
      );
    }
    // A query equal to each unshared memory still finds only shared ones.
    const unshared = search.memories.filter(
      (memory) => !ELIGIBLE.has(memory.chatKey),
    );
    expect(unshared).toHaveLength(60);
    for (const memory of unshared.slice(0, 6)) {
      const found = await search.search(memory.vector, 1000);
      if (found.kind !== "found") throw new Error("Expected hits");
      expect(found.hits.map((hit) => hit.id).sort()).toEqual(
        shared.map((shared) => shared.id).sort(),
      );
      for (const hit of found.hits) {
        const seeded = shared.find((shared) => shared.id === hit.id)!;
        expect([hit.ownerTenantId, hit.chatKey]).toEqual([
          seeded.ownerTenantId,
          seeded.chatKey,
        ]);
      }
    }
  } finally {
    await search.cleanup();
  }
});

test("a stranger may not search; a group with nothing assigned answers no hits", async () => {
  const search = await startGroupSearch({ owners: OWNERS, perChat: 2 });
  try {
    const vector = search.query();
    await search.control.withWriteRetry(
      () =>
        search.control.run(
          sql`DELETE FROM group_members WHERE tenant_id = 'actor'`,
        ),
      signal,
    );
    expect(await search.search(vector, 5)).toEqual({ kind: "not_authorized" });
    await search.control.withWriteRetry(
      () =>
        search.control.batch([
          sql`INSERT INTO group_members (group_id, tenant_id, role, joined_at)
            VALUES (${SEARCH_GROUP}, 'actor', 'owner', 1000)`,
          sql`DELETE FROM group_assignments`,
        ]),
      signal,
    );
    expect(await search.search(vector, 5)).toEqual({
      kind: "found",
      accessEpoch: 0,
      hits: [],
      coverage: { owners: 0, ownersSearched: 0, timedOut: 0, truncated: false },
    });
  } finally {
    await search.cleanup();
  }
});

test("a slow owner times out and a failed owner is counted; neither refuses the search", async () => {
  const release = Promise.withResolvers<void>();
  const owners: SearchOwner[] = [
    ...OWNERS,
    { tenantId: "slow", assigned: [searchChatKey(3, 0)], unassigned: [] },
    { tenantId: "no-schema", assigned: [searchChatKey(4, 0)], unassigned: [] },
    { tenantId: "broken", assigned: [searchChatKey(5, 0)], unassigned: [] },
  ];
  const search = await startGroupSearch({
    owners,
    perChat: 5,
    unmigrated: ["no-schema"],
    policy: { tenantTimeoutMs: 50 },
    provider: (files) => ({
      resolve: async (tenantId, access) => {
        if (tenantId === "slow") await release.promise;
        return files.resolve(tenantId, access);
      },
    }),
  });
  try {
    search.wrap(async (tenantId) => {
      if (tenantId === "broken") throw new TypeError("unexpected failure");
    });
    const vector = search.query();
    const found = await search.search(vector, 100);
    expect(found).toMatchObject({
      kind: "found",
      coverage: { owners: 6, ownersSearched: 3, timedOut: 1, truncated: false },
    });
    if (found.kind !== "found") throw new Error("Expected hits");
    expect(found.hits.map((hit) => hit.id)).toEqual(
      exactRanking(eligible(search.memories), vector, 100),
    );
    const records = search.lines
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((record) => record["event"] !== "tenant.client_opened");
    expect(records).toHaveLength(4);
    expect(records).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "warn",
          event: "memory.group_owner_timed_out",
          groupId: SEARCH_GROUP,
          tenantId: "slow",
        }),
        expect.objectContaining({
          level: "warn",
          event: "tenant.schema_unsupported",
        }),
        expect.objectContaining({
          level: "warn",
          event: "memory.group_owner_failed",
          tenantId: "no-schema",
          code: "schema_unsupported",
        }),
        expect.objectContaining({
          level: "error",
          event: "memory.group_owner_failed",
          tenantId: "broken",
          errorClass: "TypeError",
        }),
      ]),
    );
  } finally {
    release.resolve();
    await search.cleanup();
  }
});

test("an access change while the search runs drops every hit", async () => {
  const search = await startGroupSearch({ owners: OWNERS, perChat: 3 });
  try {
    const assignments = createAssignmentQueries(
      search.control,
      createManualClock(2000),
    );
    let change: (() => Promise<unknown>) | undefined = () =>
      assignments.unassignChat(
        "owner-2",
        SEARCH_GROUP,
        searchChatKey(2, 0),
        signal,
      );
    search.wrap(async (tenantId) => {
      if (tenantId !== "owner-1" || change === undefined) return;
      const run = change;
      change = undefined;
      await run();
    });
    const vector = search.query();
    expect(await search.search(vector, 10)).toEqual({
      kind: "access_changed",
    });
    // The retry is authorized under the new epoch, without owner-2's chat.
    const retried = await search.search(vector, 1000);
    expect(retried).toMatchObject({
      kind: "found",
      accessEpoch: 1,
      coverage: { owners: 2, ownersSearched: 2 },
    });
    if (retried.kind !== "found") throw new Error("Expected hits");
    expect(retried.hits.some((hit) => hit.ownerTenantId === "owner-2")).toBe(
      false,
    );
    // An entitlement that ends mid-search is a change too, even before any epoch moves.
    change = () =>
      search.control.withWriteRetry(
        () => search.control.run(sql`UPDATE entitlements SET active = 0`),
        signal,
      );
    expect(await search.search(vector, 10)).toEqual({
      kind: "access_changed",
    });
  } finally {
    await search.cleanup();
  }
});

const SIX: readonly SearchOwner[] = Array.from({ length: 6 }, (_, index) => ({
  tenantId: `owner-${index}`,
  assigned: [searchChatKey(index, 0)],
  unassigned: [],
}));

test("at most `concurrency` owners are searched at once", async () => {
  const search = await startGroupSearch({
    owners: SIX,
    perChat: 2,
    policy: { concurrency: 2 },
  });
  try {
    let running = 0;
    let most = 0;
    search.wrap(async () => {
      running++;
      most = Math.max(most, running);
      // Yield, so the other lane starts its owner meanwhile.
      await Promise.resolve();
      running--;
    });
    expect(await search.search(search.query(), 5)).toMatchObject({
      kind: "found",
      coverage: { owners: 6, ownersSearched: 6, timedOut: 0 },
    });
    expect(most).toBe(2);
  } finally {
    await search.cleanup();
  }
});

test("owners the caller's deadline ends or never reaches count as timed out", async () => {
  const search = await startGroupSearch({
    owners: SIX,
    perChat: 2,
    policy: { concurrency: 1 },
  });
  try {
    const deadline = new AbortController();
    search.wrap(async (tenantId) => {
      if (tenantId === "owner-3") deadline.abort(new Error("caller deadline"));
    });
    // owner-3 was starting when the deadline passed; owner-4 and owner-5 never started.
    expect(
      await search.search(search.query(), 5, deadline.signal),
    ).toMatchObject({
      kind: "found",
      coverage: { owners: 6, ownersSearched: 3, timedOut: 3, truncated: false },
    });
    expect(search.lines.map((line) => JSON.parse(line) as unknown)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          event: "memory.group_owner_timed_out",
          tenantId: "owner-3",
        }),
        expect.objectContaining({
          event: "memory.group_search_cut",
          count: 2,
        }),
      ]),
    );
  } finally {
    await search.cleanup();
  }
});
