import { migrateControlDb } from "@server/common/control-db/migrate";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import {
  makeControlDb,
  seedControlDb,
} from "../../../support/control-db-fixture";

const tables = [
  "account",
  "auth_nonces",
  "change_entries",
  "change_feeds",
  "chat_progress",
  "chats",
  "devices",
  "entitlements",
  "group_assignments",
  "group_creation_operations",
  "group_invitations",
  "group_invite_links",
  "group_link_joins",
  "group_members",
  "groups",
  "history_run_windows",
  "history_runs",
  "invalidated_memories",
  "job_lease_guards",
  "jobs",
  "pilot_grants",
  "remember_requests",
  "replyable_targets",
  "session",
  "source_accounts",
  "space_gifts",
  "space_usage",
  "store_events",
  "store_subscriptions",
  "stream_tickets",
  "suggestion_cache",
  "suggestion_dependencies",
  "tenant_fleet_canaries",
  "tenant_fleet_rollouts",
  "tenant_migration_claim_guard",
  "tenant_outbox_pending",
  "tenants",
  "upload_locks",
  "usage_commits",
  "usage_ledger",
  "usage_reservations",
  "user",
  "verification",
  "worker_machines",
];

test("baseline migrates an empty file and a second run leaves the schema and ledger unchanged", async () => {
  const fixture = await makeControlDb();
  try {
    const schema = sql<{
      name: string;
      sql: string;
    }>`SELECT name, sql FROM sqlite_schema WHERE type = 'table' ORDER BY name`;
    expect((await schema.execute(fixture.control.db)).rows).toEqual([]);
    expect(await migrateControlDb(fixture.control.db)).toBe(32);
    const migrated = await schema.execute(fixture.control.db);
    expect(
      migrated.rows
        .filter((row) => !row.name.startsWith("control_migrations"))
        .map((row) => row.name),
    ).toEqual(tables);
    const ledger = sql<{
      name: string;
      timestamp: string;
    }>`SELECT name, timestamp FROM control_migrations ORDER BY name`;
    const recorded = (await ledger.execute(fixture.control.db)).rows;
    expect(recorded.map((migration) => migration.name)).toEqual([
      "0001-baseline",
      "0002-job-lease-guard",
      "0003-group-operations",
      "0004-tenant-fleet",
      "0005-session-device",
      "0006-worker-machines",
      "0007-stream-tickets",
      "0008-history-runs",
      "0009-replyable-listing",
      "0010-canonical-chats",
      "0011-change-feed",
      "0012-group-deletion",
      "0013-push-revocation",
      "0014-feed-doorbell",
      "0015-account-deletion",
      "0016-auth-nonces",
      "0017-clear-chat-memories",
      "0018-remember-requests",
      "0019-invite-links-and-icons",
      "0020-device-details",
      "0021-store-billing",
      "0022-store-close",
      "0023-device-setup-summary",
      "0024-setup-summary-per-network",
      "0025-plan-terms",
      "0026-space-usage",
      "0027-change-feed-memories",
      "0028-history-pause",
      "0029-pending-plan",
      "0030-email-invitations",
      "0031-llm-spend-limit",
      "0032-drop-llm-spend-limit",
    ]);
    expect(await migrateControlDb(fixture.control.db)).toBe(0);
    expect((await schema.execute(fixture.control.db)).rows).toEqual(
      migrated.rows,
    );
    expect((await ledger.execute(fixture.control.db)).rows).toEqual(recorded);
  } finally {
    await fixture.cleanup();
  }
});

test("migrated sessions retain nullable device binding and reject an unknown device", async () => {
  const fixture = await makeControlDb();
  try {
    await migrateControlDb(fixture.control.db);
    await seedControlDb(fixture.control);
    await fixture.control.run(
      fixture.control.db.insertInto("session").values({
        id: "migration-session",
        userId: "owner-1",
        token: "synthetic-migration-session",
        createdAt: "2026-10-11T00:00:00.000Z",
        updatedAt: "2026-10-11T00:00:00.000Z",
        expiresAt: "2026-10-12T00:00:00.000Z",
        ipAddress: null,
        userAgent: null,
      }),
    );
    expect(
      (
        await fixture.control.db
          .selectFrom("session")
          .select("device_id")
          .executeTakeFirstOrThrow()
      ).device_id,
    ).toBeNull();
    await fixture.control.run(
      fixture.control.db.insertInto("devices").values({
        id: "migration-device",
        user_id: "owner-1",
        installation_id: "migration-installation",
        created_at: 1000,
        revoked_at: null,
      }),
    );
    await fixture.control.run(
      fixture.control.db
        .updateTable("session")
        .set({ device_id: "migration-device" })
        .where("id", "=", "migration-session"),
    );
    await expect(
      fixture.control.run(
        fixture.control.db
          .updateTable("session")
          .set({ device_id: "missing-device" })
          .where("id", "=", "migration-session"),
      ),
    ).rejects.toMatchObject({ code: "SQLITE_CONSTRAINT_FOREIGNKEY" });
    expect(
      (
        await fixture.control.db
          .selectFrom("session")
          .select("device_id")
          .executeTakeFirstOrThrow()
      ).device_id,
    ).toBe("migration-device");
  } finally {
    await fixture.cleanup();
  }
});

test("a failed baseline rolls back earlier tables and preserves the preexisting table", async () => {
  const fixture = await makeControlDb();
  try {
    await sql`CREATE TABLE groups (id TEXT PRIMARY KEY)`.execute(
      fixture.control.db,
    );
    await sql`INSERT INTO groups (id) VALUES ('preexisting')`.execute(
      fixture.control.db,
    );
    await expect(migrateControlDb(fixture.control.db)).rejects.toMatchObject({
      code: "control_db_migration_failed",
    });
    const remaining = await sql<{ name: string }>`SELECT name FROM sqlite_schema
      WHERE type = 'table' AND name NOT LIKE 'control_migrations%' ORDER BY name`.execute(
      fixture.control.db,
    );
    expect(remaining.rows).toEqual([{ name: "groups" }]);
    expect(
      (
        await sql<{ id: string }>`SELECT id FROM groups`.execute(
          fixture.control.db,
        )
      ).rows,
    ).toEqual([{ id: "preexisting" }]);
    expect(
      (
        await sql`SELECT name FROM control_migrations`.execute(
          fixture.control.db,
        )
      ).rows,
    ).toEqual([]);
  } finally {
    await fixture.cleanup();
  }
});

test("file clients configure WAL, the default busy timeout and foreign keys", async () => {
  const fixture = await makeControlDb();
  try {
    expect(
      (
        await sql<{ journal_mode: string }>`PRAGMA journal_mode`.execute(
          fixture.control.db,
        )
      ).rows,
    ).toEqual([{ journal_mode: "wal" }]);
    expect(
      (
        await sql<{ timeout: number }>`PRAGMA busy_timeout`.execute(
          fixture.control.db,
        )
      ).rows,
    ).toEqual([{ timeout: 5000 }]);
    expect(
      (
        await sql<{ foreign_keys: number }>`PRAGMA foreign_keys`.execute(
          fixture.control.db,
        )
      ).rows,
    ).toEqual([{ foreign_keys: 1 }]);
    await migrateControlDb(fixture.control.db);
    await expect(
      fixture.control.batch([
        fixture.control.db
          .insertInto("group_members")
          .values({ group_id: "missing", tenant_id: "owner-1", joined_at: 1 }),
      ]),
    ).rejects.toMatchObject({ code: "SQLITE_CONSTRAINT_FOREIGNKEY" });
  } finally {
    await fixture.cleanup();
  }
});

test("file clients apply an explicit zero busy timeout", async () => {
  const fixture = await makeControlDb(0);
  try {
    expect(
      (
        await sql<{ timeout: number }>`PRAGMA busy_timeout`.execute(
          fixture.control.db,
        )
      ).rows,
    ).toEqual([{ timeout: 0 }]);
  } finally {
    await fixture.cleanup();
  }
});
