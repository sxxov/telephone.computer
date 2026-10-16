import { ChangesResult } from "@common/contracts/http/changes";
import { AssignmentChangeResult } from "@common/contracts/http/groups";
import { CHANGE_FEED_RETENTION_MS } from "@server/api/limits";
import type { ControlDb } from "@server/common/control-db/client";
import { expect, test } from "bun:test";
import { startApiCluster } from "../../support/api-cluster";
import {
  makeAccounts,
  signIn,
  signUp,
  type ClusterUser,
} from "../../support/two-replica-auth";
import {
  addMembers,
  createGroups,
  planGroups,
  seedGroupInputs,
} from "../../support/two-replica-groups";
import {
  LoadDriver,
  delivered,
  expectStatus,
  readContract,
} from "../../support/two-replica-ops";

// The device change feed through the real API with two replicas (C120): a change acknowledged by one
// replica is read through the other, because the feed lives in the control DB, not in either process.

async function readFeed(user: r<ClusterUser>, query: string, slot: number) {
  const sent = await user.request(`/v2/changes${query}`, { slot });
  if (sent.kind === "response") expect(sent.slot).toBe(slot);
  return readContract(
    delivered(sent, "changes"),
    200,
    "changes",
    ChangesResult,
  );
}

async function changeChat(
  user: r<ClusterUser>,
  path: string,
  method: "PUT" | "DELETE",
  slot: number,
) {
  const sent = await user.request(path, { body: {}, method, slot });
  const result = await readContract(
    delivered(sent, "assignment"),
    200,
    "assignment",
    AssignmentChangeResult,
  );
  expect(result.kind).toBe("changed");
}

async function setUp(
  cluster: Parameters<typeof makeAccounts>[0],
  control: ControlDb,
  seed: number,
) {
  const driver = new LoadDriver(cluster, seed);
  const accounts = makeAccounts(cluster, 2);
  const handled = await signUp(driver, control, accounts, undefined);
  return { driver, users: await signIn(driver, accounts, handled) };
}

test("a change made through one API replica is read through the other, and an old cursor resets after retention", async () => {
  const { cluster, control, cleanup } = await startApiCluster({
    seed: 13,
    now: 1000,
    leaseMs: 1000,
    lockTtlMs: 1000,
  });
  try {
    const { driver, users } = await setUp(cluster, control, 13);
    const plans = planGroups(driver, users, [2]);
    const chats = await seedGroupInputs(control, users, plans, 2);
    const [group] = await createGroups(driver, plans, undefined);
    await addMembers(driver, [group!], undefined);
    const { owner, groupId } = group!;
    const member = group!.members[0]!;
    // The provisioning job activated the group and the member joined: both are in the owner's feed.
    const settled = await readFeed(owner, "?after=0", 1);
    expect(settled).toMatchObject({ kind: "changes", more: false });
    if (settled.kind !== "changes") throw new Error("Expected a page");
    expect(new Set(settled.items.map((item) => item.kind))).toEqual(
      new Set(["group_entitlement", "group_members"]),
    );
    expect(settled.items.every((item) => item.groupId === groupId)).toBe(true);
    // A device without a cursor refreshes everything once and reads on from the head.
    const start = await readFeed(member, "", 1);
    if (start.kind !== "reset") throw new Error("Expected a reset");
    expect(await readFeed(member, `?after=${start.cursor}`, 0)).toEqual({
      kind: "changes",
      items: [],
      cursor: start.cursor,
      more: false,
    });
    const [first, second] = chats.get(owner.userId)!;
    const assignments = `/v2/groups/${groupId}/assignments`;
    await changeChat(owner, `${assignments}/${first!}`, "PUT", 0);
    const assigned = await readFeed(member, `?after=${start.cursor}`, 1);
    if (assigned.kind !== "changes") throw new Error("Expected a page");
    expect(assigned.items).toEqual([{ kind: "group_chats", groupId }]);
    expect(Number(assigned.cursor)).toBe(Number(start.cursor) + 1);
    // A burst across both replicas coalesces to one entry.
    await changeChat(owner, `${assignments}/${second!}`, "PUT", 1);
    await changeChat(owner, `${assignments}/${first!}`, "DELETE", 0);
    const burst = await readFeed(member, `?after=${assigned.cursor}`, 1);
    expect(burst).toEqual({
      kind: "changes",
      items: [{ kind: "group_chats", groupId }],
      cursor: String(Number(assigned.cursor) + 2),
      more: false,
    });
    if (burst.kind !== "changes") throw new Error("Expected a page");
    // Pages are bounded by the limit and continue from their cursor.
    const firstPage = await readFeed(owner, "?after=0&limit=1", 0);
    expect(firstPage).toMatchObject({ kind: "changes", more: true });
    for (const query of [
      "?after=x",
      "?after=1&after=2",
      "?limit=0",
      "?from=1",
    ]) {
      const sent = await owner.request(`/v2/changes${query}`, { slot: 1 });
      expect(
        JSON.parse(
          await expectStatus(delivered(sent, "changes"), 400, "changes"),
        ),
      ).toEqual({ kind: "invalid_request" });
    }
    // Past retention a replica's reaper sweeps the feed, so the member's first cursor resets.
    const swept = Promise.race(
      cluster.replicas.map((replica) => replica.logged("changes.swept")),
    );
    await cluster.tick(cluster.now + CHANGE_FEED_RETENTION_MS + 1);
    await swept;
    expect(await readFeed(member, `?after=${start.cursor}`, 0)).toEqual({
      kind: "reset",
      cursor: burst.cursor,
    });
    expect(await readFeed(member, `?after=${burst.cursor}`, 1)).toEqual({
      kind: "changes",
      items: [],
      cursor: burst.cursor,
      more: false,
    });
    await cluster.stop();
  } finally {
    await cluster.abort();
    await cleanup();
  }
}, 60_000);
