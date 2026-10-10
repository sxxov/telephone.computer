import { makeTempDir } from "../../../tests/support/tmp.js";
import { afterEach, expect, test, vi } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import { Kysely } from "kysely";

import {
  readGroupCandidateWindow,
  type GroupCandidateCursor,
  type GroupMemoryCandidate,
} from "../../packages/memory/src/retrieve.js";
import {
  sourceParentKey,
  sourcePartKey,
  type SourceMessageRef,
} from "../../../packages/contracts/src/source.js";
import {
  migrateControl,
  migrateTenant,
} from "../../packages/storage/src/migrate.js";
import {
  openControlDatabase,
  type ControlSchema,
} from "../../packages/storage/src/control.js";
import {
  claimTenantIdentity,
  openTenantDatabase,
  TenantWriter,
  type TenantSchema,
} from "../../packages/storage/src/tenant.js";

const controlDatabases: Kysely<ControlSchema>[] = [];
const tenantDatabases: Kysely<TenantSchema>[] = [];
const tenantWriters: TenantWriter[] = [];
const directories: string[] = [];

afterEach(async () => {
  for (const writer of tenantWriters) await writer.close();
  for (const db of tenantDatabases) await db.destroy();
  for (const db of controlDatabases) await db.destroy();
  for (const directory of directories) {
    rmSync(directory, { recursive: true, force: true });
  }
  tenantWriters.length = 0;
  tenantDatabases.length = 0;
  controlDatabases.length = 0;
  directories.length = 0;
});

interface OwnerFixture {
  tenantId: string;
  databaseName: string;
  db: Kysely<TenantSchema>;
  writer: TenantWriter;
}

interface CandidateFixture {
  controlDb: Kysely<ControlSchema>;
  owners: Map<string, OwnerFixture>;
  resolveTenant: (
    tenantId: r<string>,
    databaseName: r<string>,
  ) => Promise<Kysely<TenantSchema>>;
}

interface AssignmentFixture {
  id: string;
  ownerTenantId: string;
  chatId: string;
}

async function openFixture(): Promise<CandidateFixture> {
  const directory = await makeTempDir("telephone-candidate-window-");
  directories.push(directory);
  const controlDb = await openControlDatabase(
    `file:${join(directory, "control.db")}`,
  );
  controlDatabases.push(controlDb);
  await migrateControl(controlDb);
  const owners = new Map<string, OwnerFixture>();

  return {
    controlDb,
    owners,
    resolveTenant: async (tenantId: r<string>, databaseName: r<string>) => {
      const owner = owners.get(tenantId);
      if (owner === undefined || owner.databaseName !== databaseName) {
        throw new Error("Unknown synthetic tenant database");
      }
      return owner.db;
    },
  };
}

async function addOwner(
  fixture: wr<CandidateFixture>,
  tenantId: string,
): Promise<OwnerFixture> {
  const directory = directories.at(-1);
  if (directory === undefined) throw new Error("Fixture directory missing");
  const databaseName = `database-${tenantId}`;
  const db = await openTenantDatabase(
    `file:${join(directory, `${tenantId}.db`)}`,
  );
  tenantDatabases.push(db);
  await migrateTenant(db);
  await claimTenantIdentity(db, tenantId, databaseName);
  const writer = new TenantWriter(db);
  tenantWriters.push(writer);
  const owner = { tenantId, databaseName, db, writer };
  fixture.owners.set(tenantId, owner);

  await fixture.controlDb
    .insertInto("tenants")
    .values({
      tenant_id: tenantId,
      database_name: databaseName,
      schema_version: 4,
      ready: 1,
      updated_at: "2026-09-29T00:00:00.000Z",
    })
    .execute();
  return owner;
}

async function seedGroup(
  fixture: r<CandidateFixture>,
  assignments: r<readonly AssignmentFixture[]>,
): Promise<void> {
  const { controlDb } = fixture;
  const now = "2026-09-29T00:00:00.000Z";
  await controlDb
    .insertInto("paid_groups")
    .values({
      id: "group-a",
      status: "active",
      name: "Synthetic group",
      owner_tenant_id: assignments[0]?.ownerTenantId ?? "owner-a",
      access_revision: 0,
      created_at: now,
    })
    .execute();
  await controlDb
    .insertInto("pilot_creation_grants")
    .values({
      id: "grant-a",
      tenant_id: assignments[0]?.ownerTenantId ?? "owner-a",
      issued_at: now,
      consumed_group_id: "group-a",
    })
    .execute();
  await controlDb
    .insertInto("group_entitlements")
    .values({
      group_id: "group-a",
      grant_id: "grant-a",
      active: 1,
      activated_at: now,
    })
    .execute();

  const ownerIds = [
    ...new Set(
      assignments.map((item: r<AssignmentFixture>) => item.ownerTenantId),
    ),
  ];
  const primaryOwner = assignments[0]?.ownerTenantId ?? "owner-a";
  await controlDb
    .insertInto("memberships")
    .values({
      group_id: "group-a",
      tenant_id: primaryOwner,
      active: 1,
      role: "owner",
    })
    .execute();
  for (const tenantId of ownerIds) {
    if (tenantId === primaryOwner) continue;
    await controlDb
      .insertInto("memberships")
      .values({
        group_id: "group-a",
        tenant_id: tenantId,
        active: 1,
        role: "member",
      })
      .execute();
  }
  await controlDb
    .insertInto("memberships")
    .values({
      group_id: "group-a",
      tenant_id: "reader-a",
      active: 1,
      role: "member",
    })
    .execute();

  for (const [index, assignment] of assignments.entries()) {
    const chatKey = `chat-key-${index.toString().padStart(2, "0")}`;
    await controlDb
      .insertInto("owner_chat_bindings")
      .values({
        owner_tenant_id: assignment.ownerTenantId,
        chat_key: chatKey,
        network: "whatsapp",
        account_id: `account-${assignment.ownerTenantId}`,
        realm_id: null,
        conversation_id: assignment.chatId,
      })
      .execute();
    await controlDb
      .insertInto("chat_assignments")
      .values({
        id: assignment.id,
        group_id: "group-a",
        owner_tenant_id: assignment.ownerTenantId,
        chat_key: chatKey,
        active: 1,
        epoch: 1,
      })
      .execute();
  }
}

async function addMemory(
  owner: r<OwnerFixture>,
  chatId: string,
  memoryId: string,
  ordinal: number,
  content = `Synthetic memory ${memoryId} ${ordinal}`,
): Promise<string> {
  const source: SourceMessageRef = {
    chat: {
      network: "whatsapp",
      accountId: `account-${owner.tenantId}`,
      conversationId: chatId,
    },
    messageId: `message-${memoryId}-${ordinal}`,
  };
  const messageKey = sourcePartKey(source);
  const parentKey = sourceParentKey(source);
  const sourceRefId = `source-${owner.tenantId}-${memoryId}-${ordinal}`;
  const timestamp = `2026-09-29T00:00:${ordinal.toString().padStart(2, "0")}.000Z`;
  await owner.db
    .insertInto("source_refs")
    .values({
      id: sourceRefId,
      message_key: messageKey,
      parent_key: parentKey,
      part_present: 0,
      part_id: null,
      status: "present",
      connection_id: `connection-${owner.tenantId}`,
      network: "whatsapp",
      account_id: `account-${owner.tenantId}`,
      realm_id: null,
      conversation_id: chatId,
      message_id: source.messageId,
      revision_id: `revision-${ordinal}`,
      observed_at: timestamp,
    })
    .execute();
  await owner.db
    .insertInto("source_heads")
    .values({ message_key: messageKey, current_source_ref_id: sourceRefId })
    .execute();
  await owner.db
    .insertInto("source_parent_heads")
    .values({
      parent_key: parentKey,
      status: "active",
      generation: 1,
      revision_id: `revision-${ordinal}`,
      changed_at: timestamp,
    })
    .execute();
  expect(
    await owner.writer.commitMemory({
      jobKey: `job-${owner.tenantId}-${memoryId}-${ordinal}`,
      receiptId: `receipt-${owner.tenantId}-${memoryId}-${ordinal}`,
      fundingGroupId: "group-a",
      workerFence: 0,
      memory: {
        id: memoryId,
        connectionId: `connection-${owner.tenantId}`,
        network: "whatsapp",
        accountId: `account-${owner.tenantId}`,
        realmId: null,
        conversationId: chatId,
        content,
        recordedAt: timestamp,
        sourceStartAt: timestamp,
        sourceEndAt: new Date(Date.parse(timestamp) + 86_400_000).toISOString(),
        extractionVersion: "candidate-v1",
      },
      sourceRefIds: [sourceRefId],
      calendarEntries: [],
    }),
  ).toEqual({
    kind: "committed",
    receiptId: `receipt-${owner.tenantId}-${memoryId}-${ordinal}`,
  });
  return sourceRefId;
}

function assignmentSet(count: number, ownerTenantId = "owner-a") {
  return Array.from({ length: count }, (_, index) => ({
    id: `assignment-${index.toString().padStart(2, "0")}`,
    ownerTenantId,
    chatId: `chat-${index.toString().padStart(2, "0")}`,
  }));
}

test("candidate windows bound total memories and continue after eight chats", async () => {
  const fixture = await openFixture();
  const owner = await addOwner(fixture, "owner-a");
  const assignments = assignmentSet(10);
  await seedGroup(fixture, assignments);
  for (const [index, assignment] of assignments.entries()) {
    await addMemory(owner, assignment.chatId, `memory-${index}-old`, 1);
    await addMemory(owner, assignment.chatId, `memory-${index}-new`, 2);
  }

  const first = await readGroupCandidateWindow(
    fixture.controlDb,
    fixture.resolveTenant,
    "reader-a",
    "group-a",
  );
  expect(first.kind).toBe("candidates");
  if (first.kind !== "candidates") return;
  expect(first.scope).toEqual({
    actorId: "reader-a",
    groupId: "group-a",
    accessRevision: 0,
  });
  expect(
    first.candidates.map((item: r<GroupMemoryCandidate>) => item.assignmentId),
  ).toEqual(
    assignments
      .slice(0, 4)
      .flatMap((item: r<AssignmentFixture>) => [item.id, item.id]),
  );
  expect(
    first.candidates.map((item: r<GroupMemoryCandidate>) => item.memory.id),
  ).toEqual(
    assignments
      .slice(0, 4)
      .flatMap((_: r<AssignmentFixture>, index: number) => [
        `memory-${index}-new`,
        `memory-${index}-old`,
      ]),
  );
  expect(first.coverage).toEqual({
    knownChats: 10,
    readyChats: 10,
    visitedChats: 8,
    readChats: 8,
    unavailableChats: 0,
    unvisitedChats: 2,
    furtherMemoryPages: 4,
    overBudgetChats: 0,
  });
  expect(first.next).toEqual({
    version: 1,
    actorId: "reader-a",
    groupId: "group-a",
    accessRevision: 0,
    afterAssignmentId: "assignment-07",
  } satisfies GroupCandidateCursor);

  const second = await readGroupCandidateWindow(
    fixture.controlDb,
    fixture.resolveTenant,
    "reader-a",
    "group-a",
    first.next,
  );
  expect(second.kind).toBe("candidates");
  if (second.kind !== "candidates") return;
  expect(second.scope).toEqual(first.scope);
  expect(second.candidates).toHaveLength(4);
  expect(
    second.candidates.map((item: r<GroupMemoryCandidate>) => [
      item.assignmentId,
      item.memory.id,
    ]),
  ).toEqual([
    ["assignment-08", "memory-8-new"],
    ["assignment-08", "memory-8-old"],
    ["assignment-09", "memory-9-new"],
    ["assignment-09", "memory-9-old"],
  ]);
  expect(second.next).toBeNull();
});

test("candidate window reports a later ninth memory as incomplete", async () => {
  const fixture = await openFixture();
  const owner = await addOwner(fixture, "owner-a");
  const assignments = assignmentSet(5);
  await seedGroup(fixture, assignments);
  for (const [index, assignment] of assignments.slice(0, 4).entries()) {
    await addMemory(owner, assignment.chatId, `memory-${index}-old`, 1);
    await addMemory(owner, assignment.chatId, `memory-${index}-new`, 2);
  }
  const last = assignments[4];
  if (last === undefined) throw new Error("Last assignment fixture missing");
  await addMemory(owner, last.chatId, "memory-ninth", 1);

  const result = await readGroupCandidateWindow(
    fixture.controlDb,
    fixture.resolveTenant,
    "reader-a",
    "group-a",
  );
  expect(result.kind).toBe("candidates");
  if (result.kind !== "candidates") return;
  expect(result.candidates).toHaveLength(8);
  expect(
    result.candidates.every(
      (item: r<GroupMemoryCandidate>) => item.assignmentId !== last.id,
    ),
  ).toBe(true);
  expect(result.coverage).toMatchObject({
    visitedChats: 5,
    readChats: 5,
    furtherMemoryPages: 1,
  });
});

test("candidate window continues to a ninth assignment", async () => {
  const fixture = await openFixture();
  const owner = await addOwner(fixture, "owner-a");
  const assignments = assignmentSet(9);
  await seedGroup(fixture, assignments);
  for (const assignment of assignments) {
    await addMemory(owner, assignment.chatId, `memory-${assignment.chatId}`, 1);
  }

  const first = await readGroupCandidateWindow(
    fixture.controlDb,
    fixture.resolveTenant,
    "reader-a",
    "group-a",
  );
  expect(first.kind).toBe("candidates");
  if (first.kind !== "candidates") return;
  expect(first.candidates).toHaveLength(8);
  expect(first.next?.afterAssignmentId).toBe("assignment-07");

  const second = await readGroupCandidateWindow(
    fixture.controlDb,
    fixture.resolveTenant,
    "reader-a",
    "group-a",
    first.next,
  );
  expect(second.kind).toBe("candidates");
  if (second.kind !== "candidates") return;
  expect(
    second.candidates.map((item: r<GroupMemoryCandidate>) => item.assignmentId),
  ).toEqual(["assignment-08"]);
});

test("candidate identity keeps duplicate memory ids scoped to separate owners", async () => {
  const fixture = await openFixture();
  const ownerA = await addOwner(fixture, "owner-a");
  const ownerB = await addOwner(fixture, "owner-b");
  const assignments = [
    { id: "assignment-a", ownerTenantId: "owner-a", chatId: "chat-a" },
    { id: "assignment-b", ownerTenantId: "owner-b", chatId: "chat-b" },
  ];
  await seedGroup(fixture, assignments);
  await addMemory(ownerA, "chat-a", "memory-shared", 1);
  await addMemory(ownerB, "chat-b", "memory-shared", 1);

  const result = await readGroupCandidateWindow(
    fixture.controlDb,
    fixture.resolveTenant,
    "reader-a",
    "group-a",
  );
  expect(result.kind).toBe("candidates");
  if (result.kind !== "candidates") return;
  expect(
    result.candidates.map((item: r<GroupMemoryCandidate>) => [
      item.ownerTenantId,
      item.memory.id,
    ]),
  ).toEqual([
    ["owner-a", "memory-shared"],
    ["owner-b", "memory-shared"],
  ]);
});

test("candidate window omits source-invalidated memory and reports transient DB failure", async () => {
  const fixture = await openFixture();
  const owner = await addOwner(fixture, "owner-a");
  const assignments = assignmentSet(2);
  await seedGroup(fixture, assignments);
  const staleSource = await addMemory(owner, "chat-00", "stale-newer", 2);
  await addMemory(owner, "chat-00", "current-older", 1);
  await owner.writer.invalidateSource(
    staleSource,
    "source_edited",
    "2026-09-29T00:01:00.000Z",
  );
  await addMemory(owner, "chat-01", "unavailable-memory", 1);

  let resolverCalls = 0;
  const resolver = async (
    tenantId: r<string>,
    databaseName: r<string>,
  ): Promise<Kysely<TenantSchema>> => {
    if (databaseName === "database-owner-a" && tenantId === "owner-a") {
      resolverCalls += 1;
      if (resolverCalls === 2) {
        throw new Error("Synthetic transient connection failure");
      }
    }
    return fixture.resolveTenant(tenantId, databaseName);
  };
  const result = await readGroupCandidateWindow(
    fixture.controlDb,
    resolver,
    "reader-a",
    "group-a",
  );
  expect(result.kind).toBe("candidates");
  if (result.kind !== "candidates") return;
  expect(
    result.candidates.map((item: r<GroupMemoryCandidate>) => item.memory.id),
  ).toEqual(["current-older"]);
  expect(result.coverage).toEqual({
    knownChats: 2,
    readyChats: 2,
    visitedChats: 2,
    readChats: 1,
    unavailableChats: 1,
    unvisitedChats: 0,
    furtherMemoryPages: 0,
    overBudgetChats: 0,
  });
});

test("candidate window rejects wrong tenant identity and foreign or stale cursors", async () => {
  const fixture = await openFixture();
  const owner = await addOwner(fixture, "owner-a");
  const assignments = assignmentSet(1);
  await seedGroup(fixture, assignments);
  const assignment = assignments[0];
  if (assignment === undefined) throw new Error("Assignment fixture missing");
  await addMemory(owner, assignment.chatId, "memory-a", 1);

  await owner.db
    .updateTable("tenant_identity")
    .set({ tenant_id: "other-tenant" })
    .where("id", "=", 1)
    .execute();
  expect(
    await readGroupCandidateWindow(
      fixture.controlDb,
      fixture.resolveTenant,
      "reader-a",
      "group-a",
    ),
  ).toEqual({ kind: "tenant_identity_mismatch" });

  const foreignCursor: GroupCandidateCursor = {
    version: 1,
    actorId: "other-reader",
    groupId: "group-a",
    accessRevision: 0,
    afterAssignmentId: "assignment-00",
  };
  expect(
    await readGroupCandidateWindow(
      fixture.controlDb,
      fixture.resolveTenant,
      "reader-a",
      "group-a",
      foreignCursor,
    ),
  ).toEqual({ kind: "invalid_cursor" });
  expect(
    await readGroupCandidateWindow(
      fixture.controlDb,
      fixture.resolveTenant,
      "reader-a",
      "group-a",
      {
        version: 1,
        actorId: "reader-a",
        groupId: "group-a",
        accessRevision: 1,
        afterAssignmentId: "assignment-00",
      },
    ),
  ).toEqual({ kind: "access_changed" });
  expect(
    await readGroupCandidateWindow(
      fixture.controlDb,
      fixture.resolveTenant,
      "not-a-member",
      "group-a",
    ),
  ).toEqual({ kind: "not_authorized" });
});

test("candidate fan-out returns access_changed when group access is revoked mid-read", async () => {
  const fixture = await openFixture();
  const owner = await addOwner(fixture, "owner-a");
  const assignments = assignmentSet(2);
  await seedGroup(fixture, assignments);
  const firstAssignment = assignments[0];
  const secondAssignment = assignments[1];
  if (firstAssignment === undefined || secondAssignment === undefined) {
    throw new Error("Assignment fixtures missing");
  }
  await addMemory(owner, firstAssignment.chatId, "memory-a", 1);
  await addMemory(owner, secondAssignment.chatId, "memory-b", 1);

  let revoked = false;
  const resolver = async (
    tenantId: r<string>,
    databaseName: r<string>,
  ): Promise<Kysely<TenantSchema>> => {
    if (!revoked) {
      revoked = true;
      await fixture.controlDb
        .updateTable("memberships")
        .set({ active: 0 })
        .where("group_id", "=", "group-a")
        .where("tenant_id", "=", "reader-a")
        .execute();
      await fixture.controlDb
        .updateTable("paid_groups")
        .set({ access_revision: 1 })
        .where("id", "=", "group-a")
        .execute();
    }
    return fixture.resolveTenant(tenantId, databaseName);
  };
  expect(
    await readGroupCandidateWindow(
      fixture.controlDb,
      resolver,
      "reader-a",
      "group-a",
    ),
  ).toEqual({ kind: "access_changed" });
});

test("candidate fan-out revalidates an empty assignment before returning", async () => {
  const fixture = await openFixture();
  const owner = await addOwner(fixture, "owner-a");
  const assignments = assignmentSet(2);
  const firstAssignment = assignments[0];
  const emptyAssignment = assignments[1];
  if (firstAssignment === undefined || emptyAssignment === undefined) {
    throw new Error("Assignment fixtures missing");
  }
  await seedGroup(fixture, assignments);
  await addMemory(owner, firstAssignment.chatId, "memory-a", 1);

  let revoked = false;
  const resolver = async (
    tenantId: r<string>,
    databaseName: r<string>,
  ): Promise<Kysely<TenantSchema>> => {
    if (!revoked) {
      revoked = true;
      await fixture.controlDb
        .updateTable("chat_assignments")
        .set({ active: 0 })
        .where("id", "=", emptyAssignment.id)
        .execute();
    }
    return fixture.resolveTenant(tenantId, databaseName);
  };
  expect(
    await readGroupCandidateWindow(
      fixture.controlDb,
      resolver,
      "reader-a",
      "group-a",
    ),
  ).toEqual({ kind: "access_changed" });
});

test("candidate window refuses an expired deadline before reading", async () => {
  const fixture = await openFixture();
  let resolverCalls = 0;
  const inFlight = new Set<Promise<void>>();
  expect(
    await readGroupCandidateWindow(
      fixture.controlDb,
      async () => {
        resolverCalls++;
        throw new Error("Expired deadline must not resolve tenant");
      },
      "reader-a",
      "group-a",
      null,
      Date.now() - 1,
      inFlight,
    ),
  ).toEqual({ kind: "deadline" });
  expect(resolverCalls).toBe(0);
  expect(inFlight.size).toBe(0);
});

test("readiness revision invalidates a continuation before a later chat is read", async () => {
  const fixture = await openFixture();
  await addOwner(fixture, "owner-a");
  await addOwner(fixture, "owner-b");
  const assignments = [
    ...assignmentSet(8),
    { id: "assignment-08", ownerTenantId: "owner-b", chatId: "chat-08" },
  ];
  await seedGroup(fixture, assignments);
  await fixture.controlDb
    .updateTable("tenants")
    .set({ ready: 0 })
    .where("tenant_id", "=", "owner-b")
    .execute();
  const first = await readGroupCandidateWindow(
    fixture.controlDb,
    fixture.resolveTenant,
    "reader-a",
    "group-a",
  );
  expect(first.kind).toBe("candidates");
  if (first.kind !== "candidates") return;
  expect(first.next?.afterAssignmentId).toBe("assignment-07");
  expect(first.coverage.readyChats).toBe(8);

  await fixture.controlDb
    .updateTable("tenants")
    .set({ ready: 1 })
    .where("tenant_id", "=", "owner-b")
    .execute();
  await fixture.controlDb
    .updateTable("paid_groups")
    .set({ access_revision: 1 })
    .where("id", "=", "group-a")
    .execute();
  expect(
    await readGroupCandidateWindow(
      fixture.controlDb,
      fixture.resolveTenant,
      "reader-a",
      "group-a",
      first.next,
    ),
  ).toEqual({ kind: "access_changed" });
});

test("late tenant resolution and owner read stay tracked after the outward deadline", async () => {
  const fixture = await openFixture();
  const owner = await addOwner(fixture, "owner-a");
  const assignment = assignmentSet(1)[0];
  if (assignment === undefined) throw new Error("Assignment fixture missing");
  await seedGroup(fixture, [assignment]);
  await addMemory(owner, assignment.chatId, "memory-a", 1);
  const gate = Promise.withResolvers<void>();
  const entered = Promise.withResolvers<void>();
  const inFlight = new Set<Promise<void>>();
  const resolver = async (
    tenantId: r<string>,
    databaseName: r<string>,
  ): Promise<Kysely<TenantSchema>> => {
    entered.resolve();
    await gate.promise;
    return fixture.resolveTenant(tenantId, databaseName);
  };
  vi.useFakeTimers();
  try {
    const resultPromise = readGroupCandidateWindow(
      fixture.controlDb,
      resolver,
      "reader-a",
      "group-a",
      null,
      Date.now() + 100,
      inFlight,
    );
    await entered.promise;
    expect(inFlight.size).toBe(1);
    const [completion] = inFlight;
    expect(completion).toBeDefined();
    vi.advanceTimersByTime(100);
    await expect(resultPromise).resolves.toEqual({ kind: "deadline" });
    expect(inFlight.has(completion!)).toBe(true);
    gate.resolve();
    await completion;
    expect(inFlight.size).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

test("concurrent candidate reads share and drain the in-flight set", async () => {
  const fixture = await openFixture();
  const owner = await addOwner(fixture, "owner-a");
  const assignment = assignmentSet(1)[0];
  if (assignment === undefined) throw new Error("Assignment fixture missing");
  await seedGroup(fixture, [assignment]);
  await addMemory(owner, assignment.chatId, "memory-a", 1);

  const gate = Promise.withResolvers<void>();
  const bothEntered = Promise.withResolvers<void>();
  let resolverCalls = 0;
  const resolver = async (
    tenantId: r<string>,
    databaseName: r<string>,
  ): Promise<Kysely<TenantSchema>> => {
    resolverCalls++;
    if (resolverCalls === 2) bothEntered.resolve();
    await gate.promise;
    return fixture.resolveTenant(tenantId, databaseName);
  };
  const inFlight = new Set<Promise<void>>();
  const first = readGroupCandidateWindow(
    fixture.controlDb,
    resolver,
    "reader-a",
    "group-a",
    null,
    Date.now() + 5_000,
    inFlight,
  );
  const second = readGroupCandidateWindow(
    fixture.controlDb,
    resolver,
    "reader-a",
    "group-a",
    null,
    Date.now() + 5_000,
    inFlight,
  );
  await bothEntered.promise;
  expect(resolverCalls).toBe(2);
  expect(inFlight.size).toBe(2);
  const completions = [...inFlight];
  gate.resolve();
  const results = await Promise.all([first, second]);
  expect(
    results.map((result: r<(typeof results)[number]>) => result.kind),
  ).toEqual(["candidates", "candidates"]);
  await Promise.all(completions);
  expect(inFlight.size).toBe(0);
});

test("resolver rejection becomes unavailable without exposing its error", async () => {
  const fixture = await openFixture();
  const owner = await addOwner(fixture, "owner-a");
  const assignment = assignmentSet(1)[0];
  if (assignment === undefined) throw new Error("Assignment fixture missing");
  await seedGroup(fixture, [assignment]);
  await addMemory(owner, assignment.chatId, "memory-a", 1);
  const inFlight = new Set<Promise<void>>();
  const result = await readGroupCandidateWindow(
    fixture.controlDb,
    async () => {
      throw new Error("private-tenant-resolution-sentinel");
    },
    "reader-a",
    "group-a",
    null,
    Date.now() + 5_000,
    inFlight,
  );
  expect(result).toMatchObject({
    kind: "candidates",
    coverage: { readChats: 0, unavailableChats: 1 },
  });
  expect(JSON.stringify(result)).not.toContain(
    "private-tenant-resolution-sentinel",
  );
  expect(inFlight.size).toBe(0);
});

test("oversize evidence consumes one visit without displacing another chat", async () => {
  const fixture = await openFixture();
  const owner = await addOwner(fixture, "owner-a");
  const assignments = assignmentSet(2);
  await seedGroup(fixture, assignments);
  const first = assignments[0];
  const second = assignments[1];
  if (first === undefined || second === undefined) {
    throw new Error("Assignment fixtures missing");
  }
  await addMemory(owner, first.chatId, "large", 1, "x".repeat(8 * 1024));
  await addMemory(owner, second.chatId, "small", 1);

  const result = await readGroupCandidateWindow(
    fixture.controlDb,
    fixture.resolveTenant,
    "reader-a",
    "group-a",
  );
  expect(result.kind).toBe("candidates");
  if (result.kind !== "candidates") return;
  expect(
    result.candidates.map(
      (item: r<(typeof result.candidates)[number]>) => item.memory.id,
    ),
  ).toEqual(["small"]);
  expect(result.coverage).toMatchObject({
    visitedChats: 2,
    readChats: 2,
    overBudgetChats: 1,
    unvisitedChats: 0,
  });
});
