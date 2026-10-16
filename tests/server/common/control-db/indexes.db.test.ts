import { migrateControlDb } from "@server/common/control-db/migrate";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import {
  makeControlDb,
  seedControlDb,
} from "../../../support/control-db-fixture";

test("required partial and dependency indexes expose the right columns", async () => {
  const fixture = await makeControlDb();
  try {
    await migrateControlDb(fixture.control.db);
    for (const [table, name, unique, partial, columns] of [
      ["jobs", "jobs_idempotency_unique", 1, 1, ["idempotency_key"]],
      ["jobs", "jobs_leased_chat_unique", 1, 1, ["tenant_id", "chat_key"]],
      ["jobs", "jobs_queued_apply_outbox_unique", 1, 1, ["tenant_id"]],
      ["jobs", "jobs_queued_priority", 0, 1, ["priority", "created_at"]],
      ["jobs", "jobs_leased_expiry", 0, 1, ["lease_expires_at"]],
      ["worker_machines", "worker_machines_job_unique", 1, 1, ["job_id"]],
      [
        "worker_machines",
        "worker_machines_live",
        0,
        1,
        ["state", "updated_at"],
      ],
      [
        "group_assignments",
        "group_assignments_chat_unique",
        1,
        1,
        ["group_id", "owner_tenant_id", "chat_key"],
      ],
      [
        "group_assignments",
        "group_assignments_select_all_unique",
        1,
        1,
        ["group_id", "owner_tenant_id"],
      ],
      [
        "pilot_grants",
        "pilot_grants_available",
        0,
        1,
        ["tenant_id", "issued_at", "id"],
      ],
      [
        "suggestion_dependencies",
        "suggestion_dependencies_memory",
        0,
        0,
        ["owner_tenant_id", "memory_id"],
      ],
      [
        "suggestion_dependencies",
        "suggestion_dependencies_chat",
        0,
        0,
        ["owner_tenant_id", "chat_key"],
      ],
    ] as const) {
      const indexes = await sql<{
        name: string;
        unique: number;
        partial: number;
      }>`PRAGMA index_list(${sql.lit(table)})`.execute(fixture.control.db);
      expect(indexes.rows.find((index) => index.name === name)).toMatchObject({
        name,
        unique,
        partial,
      });
      const info = await sql<{
        name: string;
      }>`PRAGMA index_info(${sql.lit(name)})`.execute(fixture.control.db);
      expect(info.rows).toHaveLength(columns.length);
      for (const [index, expectedName] of columns.entries())
        expect(info.rows[index]?.name).toBe(expectedName);
    }
  } finally {
    await fixture.cleanup();
  }
});

test("job idempotency excludes cancelled and final failures but retains successful work", async () => {
  const fixture = await makeControlDb();
  try {
    await migrateControlDb(fixture.control.db);
    const insert = (id: string, state: string) => sql`INSERT INTO jobs
      (id, kind, idempotency_key, state, priority, max_attempts, run_after, created_at, updated_at)
      VALUES (${id}, 'embed_backfill', 'same-work', ${state}, 0, 8, 1, 1, 1)`;
    await fixture.control.run(insert("job-1", "succeeded"));
    await expect(
      fixture.control.run(insert("job-2", "queued")),
    ).rejects.toThrow("UNIQUE constraint failed");
    await fixture.control.run(
      sql`UPDATE jobs SET state = 'failed_final' WHERE id = 'job-1'`,
    );
    await fixture.control.run(insert("job-2", "queued"));
    await fixture.control.run(
      sql`UPDATE jobs SET state = 'cancelled' WHERE id = 'job-2'`,
    );
    await fixture.control.run(insert("job-3", "queued"));
    expect(
      (await fixture.control.run(sql`SELECT count(*) AS count FROM jobs`))
        .rows[0]?.count,
    ).toBe(3);
  } finally {
    await fixture.cleanup();
  }
});

test("leased fencing and queued apply-outbox uniqueness allow work outside their predicates", async () => {
  const fixture = await makeControlDb();
  try {
    await migrateControlDb(fixture.control.db);
    const insert = (
      id: string,
      kind: string,
      state: string,
    ) => sql`INSERT INTO jobs
      (id, kind, tenant_id, chat_key, idempotency_key, state, priority, max_attempts, run_after, created_at, updated_at)
      VALUES (${id}, ${kind}, 'owner-1', 'chat-1', ${id}, ${state}, 0, 8, 1, 1, 1)`;
    await fixture.control.run(insert("window-1", "window", "leased"));
    await expect(
      fixture.control.run(insert("history-1", "history", "leased")),
    ).rejects.toThrow("UNIQUE constraint failed");
    await expect(
      fixture.control.run(insert("change-1", "source_change", "leased")),
    ).rejects.toThrow("UNIQUE constraint failed");
    await fixture.control.run(insert("suggest-1", "suggest", "leased"));
    await fixture.control.run(insert("history-1", "history", "queued"));
    await fixture.control.run(insert("outbox-1", "apply_outbox", "queued"));
    await expect(
      fixture.control.run(insert("outbox-2", "apply_outbox", "queued")),
    ).rejects.toThrow("UNIQUE constraint failed");
    await fixture.control.run(insert("outbox-2", "apply_outbox", "leased"));
  } finally {
    await fixture.cleanup();
  }
});

test("assignment uniqueness is scoped to each mode and chat identity", async () => {
  const fixture = await makeControlDb();
  try {
    await migrateControlDb(fixture.control.db);
    await seedControlDb(fixture.control);
    const insert = (
      id: string,
      mode: string,
      chat: string | null,
    ) => sql`INSERT INTO group_assignments
      (id, group_id, owner_tenant_id, mode, chat_key, created_at) VALUES (${id}, 'group-1', 'owner-1', ${mode}, ${chat}, 1)`;
    await fixture.control.run(insert("assignment-1", "chat", "chat-1"));
    await expect(
      fixture.control.run(insert("assignment-2", "chat", "chat-1")),
    ).rejects.toThrow("UNIQUE constraint failed");
    await fixture.control.run(insert("assignment-2", "chat", "chat-2"));
    await fixture.control.run(insert("assignment-3", "select_all", null));
    await expect(
      fixture.control.run(insert("assignment-4", "select_all", null)),
    ).rejects.toThrow("UNIQUE constraint failed");
  } finally {
    await fixture.cleanup();
  }
});

test("removing a cached suggestion cascades only its dependencies", async () => {
  const fixture = await makeControlDb();
  try {
    await migrateControlDb(fixture.control.db);
    await seedControlDb(fixture.control);
    await fixture.control.batch([
      sql`INSERT INTO suggestion_cache (id, group_id, target_key, model_rev, prompt_rev, access_epoch, options, coverage, created_at, generation)
        VALUES ('suggestion-1', 'group-1', 'target-1', 'model-1', 'prompt-1', 0, '[]', '{}', 1, 'job-1')`,
      sql`INSERT INTO suggestion_dependencies (suggestion_id, owner_tenant_id, chat_key, memory_id)
        VALUES ('suggestion-1', 'owner-1', 'chat-1', 'memory-1')`,
    ]);
    await fixture.control.run(
      sql`DELETE FROM suggestion_cache WHERE id = 'suggestion-1'`,
    );
    expect(
      (
        await fixture.control.run(
          sql`SELECT count(*) AS count FROM suggestion_dependencies`,
        )
      ).rows[0]?.count,
    ).toBe(0);
    expect(
      (await fixture.control.run(sql`SELECT count(*) AS count FROM groups`))
        .rows[0]?.count,
    ).toBe(1);
  } finally {
    await fixture.cleanup();
  }
});
