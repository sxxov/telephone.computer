import type { ControlDb } from "@server/common/control-db/client";
import { migrateControlDb } from "@server/common/control-db/migrate";
import { createAssignmentQueries } from "@server/common/control-db/queries/assignments";
import { createEligibilityQueries } from "@server/common/control-db/queries/eligibility";
import { createMemoryAccessQueries } from "@server/common/control-db/queries/memory-access";
import {
  browseGroupMemories,
  type GroupBrowse,
} from "@server/common/memory/browse-group";
import type { MemoryRow } from "@server/common/tenant-db/queries/memories";
import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import { expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import { createManualClock } from "../../../support/clock";
import { makeControlDb } from "../../../support/control-db-fixture";
import {
  searchChatKey,
  seedActiveGroup,
  seedGroupOwners,
  type SearchOwner,
} from "../../../support/group-search-fixture";
import { chatHistory, seedHistory } from "../../../support/memory-history";
import { openFileTenants } from "../../../support/owner-memories";
import { migrateFileTenants } from "../../../support/tenant-db-fixture";
import { makeTempDir } from "../../../support/tmp";

const GROUP = "browse-group";
const signal = new AbortController().signal;
// The reader shares one of two chats; owner-1 selects all of its registered chats; owner-2 assigns one of two.
const OWNERS: readonly SearchOwner[] = [
  {
    tenantId: "reader",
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
// seedGroupOwners names assignments in owner order: the reader's, owner-1's Select All, owner-2's.
const assignmentOf = (index: number) => `${GROUP}-assignment-${index}`;

async function startBrowse() {
  const fixture = await makeControlDb();
  const root = await makeTempDir("telephone-computer-browse-group-");
  const tenants = await openFileTenants(root, EMBEDDING_DIMS);
  const cleanup = async () => {
    await tenants.close();
    await rm(root, { recursive: true, force: true });
    await fixture.cleanup();
  };
  try {
    const { control } = fixture;
    await migrateControlDb(control.db);
    await seedActiveGroup(control, GROUP, "reader", 1000);
    await seedGroupOwners(control, GROUP, OWNERS, 1000);
    await migrateFileTenants(
      root,
      OWNERS.map((owner) => owner.tenantId),
    );
    const histories = new Map<string, MemoryRow[]>();
    for (const [index, owner] of OWNERS.entries())
      for (const chatKey of [
        ...owner.assigned,
        ...owner.unassigned,
        ...(owner.unregistered ?? []),
      ])
        histories.set(
          chatKey,
          chatHistory(`${owner.tenantId}-${chatKey.slice(-1)}`, chatKey, 6),
        );
    for (const owner of OWNERS)
      await tenants.write(owner.tenantId, (_db, client) =>
        seedHistory(client, {
          memories: [...histories.values()]
            .flat()
            .filter((row) => owners(owner).has(row.chatKey)),
        }),
      );
    let before = async (_tenantId: string) => undefined as void;
    const access = createMemoryAccessQueries(control, {
      requiredSchemaVersion: 1,
    });
    const browse = (request: r<Omit<GroupBrowse, "groupId" | "signal">>) =>
      browseGroupMemories(
        {
          access,
          eligibility: createEligibilityQueries(control, {
            requiredSchemaVersion: 1,
          }),
          read: async (tenantId, readSignal, work) => {
            await before(tenantId);
            const found = await tenants.read(tenantId, (db) => work(db));
            return readSignal.aborted
              ? { kind: "tenant_unavailable" }
              : { kind: "ready", value: found };
          },
        },
        { groupId: GROUP, signal, ...request },
      );
    return {
      control,
      access,
      histories,
      browse,
      wrap(next: (tenantId: string) => Promise<void>) {
        before = next;
      },
      cleanup,
    };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

function owners(owner: r<SearchOwner>): Set<string> {
  return new Set([
    ...owner.assigned,
    ...owner.unassigned,
    ...(owner.unregistered ?? []),
  ]);
}

async function removeMember(control: ControlDb, tenantId: string) {
  await control.withWriteRetry(
    () =>
      control.batch([
        control.db
          .deleteFrom("group_members")
          .where("group_id", "=", GROUP)
          .where("tenant_id", "=", tenantId),
        control.db
          .updateTable("groups")
          .set((eb) => ({ access_epoch: eb("access_epoch", "+", 1) }))
          .where("id", "=", GROUP),
      ]),
    signal,
  );
}

test("a member lists the shared assignments and browses each one's chats only; unassigned and unregistered chats are invisible", async () => {
  const group = await startBrowse();
  try {
    const listed = (index: number) => ({
      assignmentId: assignmentOf(index),
      memberTenantId: OWNERS[index]!.tenantId,
      mode: index === 1 ? ("select_all" as const) : ("chat" as const),
      assignedAt: 1000,
    });
    const first = await group.access.sharedAssignments(GROUP, "reader", {
      limit: 2,
    });
    expect(first).toEqual({
      kind: "assignments",
      accessEpoch: 0,
      items: [listed(2), listed(1)],
      next: `0.1000.${assignmentOf(1)}`,
    });
    expect(
      await group.access.sharedAssignments(GROUP, "reader", {
        limit: 2,
        cursor: {
          accessEpoch: 0,
          createdAt: 1000,
          assignmentId: assignmentOf(1),
        },
      }),
    ).toEqual({
      kind: "assignments",
      accessEpoch: 0,
      items: [listed(0)],
      next: null,
    });
    const ids = async (assignment: number) => {
      const page = await group.browse({
        actor: "reader",
        assignmentId: assignmentOf(assignment),
        limit: 100,
      });
      if (page.kind !== "memories") throw new Error("Expected memories");
      return page.items.map((memory) => memory.id).sort();
    };
    const shared = (chatKeys: readonly string[]) =>
      chatKeys.flatMap((chatKey) =>
        group.histories.get(chatKey)!.map((row) => row.id),
      );
    expect(await ids(0)).toEqual(shared(OWNERS[0]!.assigned).sort());
    // Select All covers every chat the owner registered, and only those.
    expect(await ids(1)).toEqual(shared(OWNERS[1]!.assigned).sort());
    expect(await ids(2)).toEqual(shared(OWNERS[2]!.assigned).sort());
    for (const assignmentId of ["browse-group-assignment-9", "unknown"])
      expect(
        await group.browse({ actor: "reader", assignmentId, limit: 10 }),
      ).toEqual({ kind: "not_found" });
    // An unassigned chat's assignment is gone, so it is no longer listed or browsable.
    await createAssignmentQueries(
      group.control,
      createManualClock(2000),
    ).unassignChat("owner-2", GROUP, OWNERS[2]!.assigned[0]!, signal);
    expect(
      await group.access.sharedAssignments(GROUP, "reader", { limit: 10 }),
    ).toMatchObject({
      kind: "assignments",
      accessEpoch: 1,
      items: [listed(1), listed(0)],
    });
    expect(
      await group.access.sharedAssignments(GROUP, "reader", {
        limit: 10,
        cursor: {
          accessEpoch: 0,
          createdAt: 1000,
          assignmentId: assignmentOf(1),
        },
      }),
    ).toEqual({ kind: "access_changed" });
    expect(
      await group.browse({
        actor: "reader",
        assignmentId: assignmentOf(2),
        limit: 10,
      }),
    ).toEqual({ kind: "not_found" });
    // An owner whose memory database is not ready shares nothing, as in the group's search.
    await group.control.withWriteRetry(
      () =>
        group.control.run(
          group.control.db
            .updateTable("tenants")
            .set({ state: "failed" })
            .where("user_id", "=", "owner-1"),
        ),
      signal,
    );
    expect(
      await group.access.sharedAssignments(GROUP, "reader", { limit: 10 }),
    ).toMatchObject({ items: [listed(0)] });
    expect(
      await group.browse({
        actor: "reader",
        assignmentId: assignmentOf(1),
        limit: 10,
      }),
    ).toEqual({ kind: "not_found" });
  } finally {
    await group.cleanup();
  }
});

test("a removed member is refused; a cursor from another epoch, or an access change during the read, answers access_changed", async () => {
  const group = await startBrowse();
  try {
    const page = await group.browse({
      actor: "reader",
      assignmentId: assignmentOf(2),
      limit: 4,
    });
    if (page.kind !== "memories" || page.next === null)
      throw new Error("Expected a first page");
    expect(page.accessEpoch).toBe(0);
    // An assignment change elsewhere in the group moves the epoch: the old cursor is refused.
    const assignments = createAssignmentQueries(
      group.control,
      createManualClock(2000),
    );
    await assignments.assignChat(
      "reader",
      GROUP,
      OWNERS[0]!.unassigned[0]!,
      signal,
    );
    expect(
      await group.browse({
        actor: "reader",
        assignmentId: assignmentOf(2),
        after: { ...page.next, accessEpoch: 0 },
        limit: 4,
      }),
    ).toEqual({ kind: "access_changed" });
    const restarted = await group.browse({
      actor: "reader",
      assignmentId: assignmentOf(2),
      limit: 4,
    });
    expect(restarted).toMatchObject({ kind: "memories", accessEpoch: 1 });
    // The epoch moves while the owner's tenant is read: the page is dropped.
    group.wrap(async (tenantId) => {
      group.wrap(async () => undefined);
      if (tenantId === "owner-2")
        await assignments.unassignChat(
          "reader",
          GROUP,
          OWNERS[0]!.unassigned[0]!,
          signal,
        );
    });
    expect(
      await group.browse({
        actor: "reader",
        assignmentId: assignmentOf(2),
        limit: 4,
      }),
    ).toEqual({ kind: "access_changed" });
    await removeMember(group.control, "reader");
    expect(
      await group.browse({
        actor: "reader",
        assignmentId: assignmentOf(2),
        limit: 4,
      }),
    ).toEqual({ kind: "not_authorized" });
    expect(
      await group.access.sharedAssignments(GROUP, "reader", { limit: 10 }),
    ).toEqual({ kind: "not_authorized" });
  } finally {
    await group.cleanup();
  }
});
