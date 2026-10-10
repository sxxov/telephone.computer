import { makeTempDir } from "../../../tests/support/tmp.js";
import { afterEach, describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import { Kysely } from "kysely";
import { sql } from "kysely";
import {
  sourceParentKey,
  sourcePartKey,
  type SourceMessageRef,
} from "../../../packages/contracts/src/source.js";

import {
  openControlDatabase,
  readGroupSuggestion,
  revokeAssignment,
  type ControlSchema,
} from "../../packages/storage/src/control.js";
import {
  openTenantDatabase,
  TenantWriter,
  type CommitMemoryInput,
  type TenantSchema,
} from "../../packages/storage/src/tenant.js";
import {
  migrateControl,
  migrateTenant,
} from "../../packages/storage/src/migrate.js";

const controlDatabases: Kysely<ControlSchema>[] = [];
const tenantWriters: TenantWriter[] = [];
const tempDirectories: string[] = [];

afterEach(async () => {
  for (const db of controlDatabases) await db.destroy();
  for (const writer of tenantWriters) await writer.close();
  for (const directory of tempDirectories) {
    rmSync(directory, { recursive: true, force: true });
  }
  controlDatabases.length = 0;
  tenantWriters.length = 0;
  tempDirectories.length = 0;
});

async function temporaryDirectory(): Promise<string> {
  const directory = await makeTempDir("telephone-isolation-");
  tempDirectories.push(directory);
  return directory;
}

async function controlDatabase(
  directory: r<string>,
): Promise<Kysely<ControlSchema>> {
  const db = await openControlDatabase(`file:${join(directory, "control.db")}`);
  controlDatabases.push(db);
  await migrateControl(db);
  return db;
}

async function tenantDatabase(
  directory: r<string>,
  filename: r<string>,
): Promise<{ db: Kysely<TenantSchema>; writer: TenantWriter }> {
  const db = await openTenantDatabase(`file:${join(directory, filename)}`);
  try {
    await migrateTenant(db);
  } catch (error: unknown) {
    await db.destroy();
    throw error;
  }
  const writer = new TenantWriter(db);
  tenantWriters.push(writer);
  return { db, writer };
}

async function seedGroupScope(db: r<Kysely<ControlSchema>>): Promise<void> {
  await db
    .insertInto("paid_groups")
    .values([
      {
        id: "group-a",
        status: "active",
        name: "Group A",
        owner_tenant_id: "owner-a",
        created_at: "2026-09-28T00:00:00.000Z",
      },
      {
        id: "group-b",
        status: "active",
        name: "Group B",
        owner_tenant_id: "owner-b",
        created_at: "2026-09-28T00:00:00.000Z",
      },
    ])
    .execute();
  await db
    .insertInto("tenants")
    .values([
      {
        tenant_id: "owner-a",
        database_name: "synthetic-owner-a",
        schema_version: 2,
        ready: 1,
        updated_at: "2026-09-28T00:00:00.000Z",
      },
      {
        tenant_id: "owner-b",
        database_name: "synthetic-owner-b",
        schema_version: 2,
        ready: 1,
        updated_at: "2026-09-28T00:00:00.000Z",
      },
    ])
    .execute();
  await db
    .insertInto("pilot_creation_grants")
    .values([
      {
        id: "pilot-a",
        tenant_id: "owner-a",
        issued_at: "2026-09-28T00:00:00.000Z",
        consumed_group_id: "group-a",
      },
      {
        id: "pilot-b",
        tenant_id: "owner-b",
        issued_at: "2026-09-28T00:00:00.000Z",
        consumed_group_id: "group-b",
      },
    ])
    .execute();
  await db
    .insertInto("group_entitlements")
    .values([
      {
        group_id: "group-a",
        grant_id: "pilot-a",
        active: 1,
        activated_at: "2026-09-28T00:00:00.000Z",
      },
      {
        group_id: "group-b",
        grant_id: "pilot-b",
        active: 1,
        activated_at: "2026-09-28T00:00:00.000Z",
      },
    ])
    .execute();
  await db
    .insertInto("memberships")
    .values([
      { group_id: "group-a", tenant_id: "owner-a", active: 1, role: "owner" },
      { group_id: "group-a", tenant_id: "member-a", active: 1, role: "member" },
      { group_id: "group-b", tenant_id: "owner-b", active: 1, role: "owner" },
      { group_id: "group-b", tenant_id: "member-b", active: 1, role: "member" },
    ])
    .execute();
  await db
    .insertInto("chat_assignments")
    .values([
      {
        id: "assignment-a",
        group_id: "group-a",
        owner_tenant_id: "owner-a",
        chat_key: "chat-a",
        active: 1,
        epoch: 3,
      },
      {
        id: "assignment-b",
        group_id: "group-b",
        owner_tenant_id: "owner-b",
        chat_key: "chat-b",
        active: 1,
        epoch: 5,
      },
    ])
    .execute();
  await db
    .insertInto("group_suggestions")
    .values([
      {
        id: "suggestion-a",
        group_id: "group-a",
        assignment_id: "assignment-a",
        target_key: "chat-a:message-a",
        text: "Group A synthetic suggestion",
        assignment_epoch: 3,
      },
      {
        id: "suggestion-b",
        group_id: "group-b",
        assignment_id: "assignment-b",
        target_key: "chat-b:message-b",
        text: "Group B synthetic suggestion",
        assignment_epoch: 5,
      },
    ])
    .execute();
  await db
    .insertInto("suggestion_dependencies")
    .values([
      {
        suggestion_id: "suggestion-a",
        owner_tenant_id: "owner-a",
        memory_id: "memory-a",
      },
      {
        suggestion_id: "suggestion-b",
        owner_tenant_id: "owner-b",
        memory_id: "memory-b",
      },
    ])
    .execute();
}

describe("owner and paid-group isolation", () => {
  test("owner memories remain in separate tenant databases", async () => {
    const directory = await temporaryDirectory();
    const { db: ownerA } = await tenantDatabase(directory, "owner-a.db");
    const { db: ownerB } = await tenantDatabase(directory, "owner-b.db");

    await ownerA
      .insertInto("memory_events")
      .values({
        id: "memory-a",
        connection_id: "connection-a",
        network: "whatsapp",
        account_id: "account-a",
        realm_id: null,
        conversation_id: "chat-a",
        content: "Owner A synthetic memory",
        recorded_at: "2026-09-28T00:00:00.000Z",
        source_start_at: "2026-09-27T00:00:00.000Z",
        source_end_at: "2026-09-28T00:00:00.000Z",
        extraction_version: "synthetic-v1",
      })
      .execute();

    expect(
      await ownerA.selectFrom("memory_events").selectAll().execute(),
    ).toHaveLength(1);
    expect(
      await ownerB.selectFrom("memory_events").selectAll().execute(),
    ).toEqual([]);
  });

  test("separate owner writers commit the same job key independently", async () => {
    const directory = await temporaryDirectory();
    const { db: ownerA, writer: writerA } = await tenantDatabase(
      directory,
      "owner-a.db",
    );
    const { db: ownerB, writer: writerB } = await tenantDatabase(
      directory,
      "owner-b.db",
    );
    for (const db of [ownerA, ownerB]) {
      const source: SourceMessageRef = {
        chat: {
          network: "whatsapp",
          accountId: "account-a",
          conversationId: "chat-a",
        },
        messageId: "message-a",
      };
      const messageKey = sourcePartKey(source);
      const parentKey = sourceParentKey(source);
      await db
        .insertInto("source_refs")
        .values({
          id: "source-a",
          message_key: messageKey,
          connection_id: "connection-a",
          network: "whatsapp",
          account_id: "account-a",
          realm_id: null,
          conversation_id: "chat-a",
          message_id: "message-a",
          revision_id: "source-a",
          observed_at: "2026-09-28T00:00:00.000Z",
          parent_key: parentKey,
          part_present: 0,
          part_id: null,
          status: "present",
        })
        .execute();
      await db
        .insertInto("source_heads")
        .values({ message_key: messageKey, current_source_ref_id: "source-a" })
        .execute();
      await sql`INSERT INTO source_parent_heads (parent_key, status, generation, revision_id, changed_at)
        VALUES (${parentKey}, 'active', 1, 'source-a', '2026-09-28T00:00:00.000Z')`.execute(
        db,
      );
    }

    const input: CommitMemoryInput = {
      jobKey: "same-job-key",
      receiptId: "receipt-a",
      fundingGroupId: "paid-group-a",
      workerFence: 0,
      memory: {
        id: "memory-a",
        connectionId: "connection-a",
        network: "whatsapp",
        accountId: "account-a",
        realmId: null,
        conversationId: "chat-a",
        content: "Synthetic owner memory",
        recordedAt: "2026-09-28T00:01:00.000Z",
        sourceStartAt: "2026-09-27T00:00:00.000Z",
        sourceEndAt: "2026-09-28T00:00:00.000Z",
        extractionVersion: "synthetic-v1",
      },
      sourceRefIds: ["source-a"],
      calendarEntries: [],
    };
    expect(
      await Promise.all([
        writerA.commitMemory(input),
        writerB.commitMemory({ ...input, receiptId: "receipt-b" }),
      ]),
    ).toEqual([
      { kind: "committed", receiptId: "receipt-a" },
      { kind: "committed", receiptId: "receipt-b" },
    ]);
    expect(
      await ownerA.selectFrom("memory_events").selectAll().execute(),
    ).toHaveLength(1);
    expect(
      await ownerB.selectFrom("memory_events").selectAll().execute(),
    ).toHaveLength(1);
  });

  test("active membership and assignment scope group-owned suggestion reads", async () => {
    const db = await controlDatabase(await temporaryDirectory());
    await seedGroupScope(db);

    expect(
      await readGroupSuggestion(db, "group-a", "member-a", "chat-a:message-a"),
    ).toBe("Group A synthetic suggestion");
    expect(
      await readGroupSuggestion(db, "group-a", "member-b", "chat-a:message-a"),
    ).toBeNull();
    expect(
      await readGroupSuggestion(db, "group-b", "member-a", "chat-b:message-b"),
    ).toBeNull();
    expect(
      await readGroupSuggestion(db, "group-a", "member-a", "chat-b:message-b"),
    ).toBeNull();

    await db
      .updateTable("memberships")
      .set({ active: 0 })
      .where("group_id", "=", "group-a")
      .where("tenant_id", "=", "owner-a")
      .execute();
    expect(
      await readGroupSuggestion(db, "group-a", "member-a", "chat-a:message-a"),
    ).toBeNull();

    await db
      .updateTable("memberships")
      .set({ active: 1 })
      .where("group_id", "=", "group-a")
      .where("tenant_id", "=", "owner-a")
      .execute();
    await db
      .updateTable("memberships")
      .set({ active: 0 })
      .where("group_id", "=", "group-a")
      .where("tenant_id", "=", "member-a")
      .execute();
    expect(
      await readGroupSuggestion(db, "group-a", "member-a", "chat-a:message-a"),
    ).toBeNull();
  });

  test("assignment revocation advances its epoch and cascades cached dependencies", async () => {
    const db = await controlDatabase(await temporaryDirectory());
    await seedGroupScope(db);

    await revokeAssignment(db, "assignment-a");

    expect(
      await readGroupSuggestion(db, "group-a", "member-a", "chat-a:message-a"),
    ).toBeNull();
    expect(
      await db
        .selectFrom("chat_assignments")
        .select(["active", "epoch"])
        .where("id", "=", "assignment-a")
        .executeTakeFirst(),
    ).toEqual({ active: 0, epoch: 4 });
    expect(
      await db
        .selectFrom("group_suggestions")
        .selectAll()
        .where("assignment_id", "=", "assignment-a")
        .execute(),
    ).toEqual([]);
    expect(
      await db
        .selectFrom("suggestion_dependencies")
        .selectAll()
        .where("suggestion_id", "=", "suggestion-a")
        .execute(),
    ).toEqual([]);
    expect(
      await readGroupSuggestion(db, "group-b", "member-b", "chat-b:message-b"),
    ).toBe("Group B synthetic suggestion");
  });
});
