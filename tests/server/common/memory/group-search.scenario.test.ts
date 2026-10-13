import { createAssignmentQueries } from "@server/common/control-db/queries/assignments";
import { createLogger } from "@server/common/platform/logger";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createManualClock } from "../../../support/clock";
import {
  searchChatKey,
  type SearchOwner,
} from "../../../support/group-search-fixture";
import {
  SEARCH_GROUP,
  startGroupSearch,
} from "../../../support/group-search-harness";
import { exactRanking } from "../../../support/owner-memories";

const MEMBERS = 50;
// Two chats of 100 memories each: 200 memories per member.
const PER_CHAT = 100;
const SLOW_MS = 500;
const K = 20;
const BUDGET_MS = 2000;
// Even members assign their first chat only; odd members select all of their chats.
const OWNERS: SearchOwner[] = Array.from({ length: MEMBERS }, (_, index) => ({
  tenantId: `member-${String(index).padStart(2, "0")}`,
  assigned:
    index % 2 === 0
      ? [searchChatKey(index, 0)]
      : [searchChatKey(index, 0), searchChatKey(index, 1)],
  unassigned: index % 2 === 0 ? [searchChatKey(index, 1)] : [],
  selectAll: index % 2 === 1,
}));
// Ten members whose tenant opens take 500 ms: file clients answer at once, so only this delay exercises the timeout.
const SLOW = new Set(
  OWNERS.filter((_, index) => index % 5 === 4).map((owner) => owner.tenantId),
);
const ELIGIBLE = new Set(OWNERS.flatMap((owner) => owner.assigned));
const logger = createLogger({ service: "test", strict: true });

let search: Awaited<ReturnType<typeof startGroupSearch>>;

beforeAll(async () => {
  const started = performance.now();
  search = await startGroupSearch({
    owners: OWNERS,
    perChat: PER_CHAT,
    provider: (files) => ({
      resolve: async (tenantId, access) => {
        if (SLOW.has(tenantId)) await Bun.sleep(SLOW_MS);
        return files.resolve(tenantId, access);
      },
    }),
  });
  logger.info("memory.group_search_seeded", {
    count: search.memories.length,
    durationMs: Math.round(performance.now() - started),
  });
}, 300_000);

afterAll(async () => {
  await search.cleanup();
});

test("group-search-50: 50 members with 200 memories each, 10 slow, answer within 2 s with the other 40's hits", async () => {
  expect(search.memories).toHaveLength(MEMBERS * 2 * PER_CHAT);
  let running = 0;
  let most = 0;
  search.wrap(async () => {
    running++;
    most = Math.max(most, running);
    await Promise.resolve();
    running--;
  });
  const vector = search.query();
  const started = performance.now();
  const found = await search.search(vector, K, AbortSignal.timeout(BUDGET_MS));
  const durationMs = Math.round(performance.now() - started);
  logger.info("memory.group_search_latency", { count: MEMBERS, durationMs });
  expect(durationMs).toBeLessThan(BUDGET_MS);
  expect(most).toBe(16);
  expect(found).toMatchObject({
    kind: "found",
    accessEpoch: 0,
    coverage: {
      owners: 50,
      ownersSearched: 40,
      timedOut: 10,
      truncated: false,
    },
  });
  if (found.kind !== "found") throw new Error("Expected hits");
  // The hits are the exact top k of the 40 answering members' eligible chats.
  const answering = search.memories.filter(
    (memory) => ELIGIBLE.has(memory.chatKey) && !SLOW.has(memory.ownerTenantId),
  );
  expect(found.hits.map((hit) => hit.id)).toEqual(
    exactRanking(answering, vector, K),
  );
  // Each slow member was given up at its own 300 ms, not after its 500 ms open.
  const timedOut = search.lines
    .map((line) => JSON.parse(line) as Record<string, unknown>)
    .filter((record) => record["event"] === "memory.group_owner_timed_out");
  expect(timedOut.map((record) => record["tenantId"]).sort()).toEqual(
    [...SLOW].sort(),
  );
  for (const record of timedOut)
    expect(record["durationMs"]).toBeLessThan(SLOW_MS);
}, 60_000);

test("group-search-50: removing an assignment mid-search answers access_changed, and the retry excludes the chat", async () => {
  const assignments = createAssignmentQueries(
    search.control,
    createManualClock(2000),
  );
  const removed = searchChatKey(2, 0);
  let unassigned = false;
  search.wrap(async (tenantId) => {
    if (tenantId !== "member-25" || unassigned) return;
    unassigned = true;
    await assignments.unassignChat(
      "member-02",
      SEARCH_GROUP,
      removed,
      new AbortController().signal,
    );
  });
  const vector = search.query();
  expect(await search.search(vector, K)).toEqual({ kind: "access_changed" });
  expect(unassigned).toBe(true);
  const retried = await search.search(vector, 10_000);
  expect(retried).toMatchObject({ kind: "found", accessEpoch: 1 });
  if (retried.kind !== "found") throw new Error("Expected hits");
  expect(retried.hits.some((hit) => hit.chatKey === removed)).toBe(false);
  expect(retried.hits.some((hit) => hit.ownerTenantId === "member-03")).toBe(
    true,
  );
}, 60_000);
