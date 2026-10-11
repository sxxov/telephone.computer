import { SourceNetwork } from "@common/contracts/source";
import { type } from "arktype";
import { migrateControlDb } from "@server/common/control-db/migrate";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import {
  makeControlDb,
  seedControlDb,
} from "../../../support/control-db-fixture";

type InvalidCheck = readonly [
  table: string,
  column: string,
  value: string | number | null,
];

const invalidChecks: readonly InvalidCheck[] = [
  ["tenants", "state", "unknown"],
  ["devices", "id", ""],
  ["devices", "id", "x".repeat(257)],
  ["devices", "installation_id", ""],
  ["devices", "installation_id", "x".repeat(257)],
  ["source_accounts", "id", ""],
  ["source_accounts", "id", "x".repeat(257)],
  ["source_accounts", "account_id", ""],
  ["source_accounts", "account_id", "x".repeat(257)],
  ["source_accounts", "network", "unknown"],
  ["chats", "network", "unknown"],
  ["groups", "status", "unknown"],
  ["groups", "name", ""],
  ["groups", "owner_tenant_id", ""],
  ["group_members", "role", "unknown"],
  ["group_assignments", "mode", "unknown"],
  ["group_assignments", "chat_key", null],
  ["entitlements", "active", 2],
  ["jobs", "kind", "unknown"],
  ["jobs", "state", "unknown"],
  ["history_runs", "state", "unknown"],
  ["replyable_targets", "network", "unknown"],
  ["worker_machines", "state", "unknown"],
  ["usage_ledger", "usage_known", 2],
  ["suggestion_cache", "options", "{"],
  ["suggestion_cache", "options", "{}"],
  ["suggestion_cache", "coverage", "{"],
  ["suggestion_cache", "coverage", "[]"],
  ...["payload", "progress", "result_summary"].flatMap((column) =>
    ["{", "[]", "null", JSON.stringify({ token: "x".repeat(4096) })].map(
      (value): InvalidCheck => ["jobs", column, value],
    ),
  ),
];

async function seedCheckedRows(
  control: Awaited<ReturnType<typeof makeControlDb>>["control"],
) {
  await seedControlDb(control);
  await control.batch([
    sql`INSERT INTO tenants (user_id, db_name, state) VALUES ('owner-1', 'tenant-1', 'ready')`,
    sql`INSERT INTO devices (id, user_id, installation_id, created_at) VALUES ('device-1', 'owner-1', 'installation-1', 1)`,
    sql`INSERT INTO source_accounts (id, user_id, network, account_id) VALUES ('account-1', 'owner-1', 'whatsapp', 'source-1')`,
    sql`INSERT INTO chats (id, owner_tenant_id, chat_key, network, account_id, conversation_id)
      VALUES ('chat-1', 'owner-1', 'chat-1', 'whatsapp', 'source-1', 'conversation-1')`,
    sql`INSERT INTO group_members (group_id, tenant_id, joined_at) VALUES ('group-1', 'owner-1', 1)`,
    sql`INSERT INTO group_assignments (id, group_id, owner_tenant_id, mode, chat_key, created_at)
      VALUES ('assignment-1', 'group-1', 'owner-1', 'chat', 'chat-1', 1)`,
    sql`INSERT INTO entitlements (group_id, grant_id, active, activated_at) VALUES ('group-1', 'grant-1', 1, 1)`,
    sql`INSERT INTO jobs (id, kind, idempotency_key, priority, max_attempts, run_after, created_at, updated_at)
      VALUES ('job-1', 'window', 'work-1', 0, 8, 1, 1, 1)`,
    sql`INSERT INTO history_runs (id, tenant_id, chat_key, state, windows_total, windows_committed, created_at, updated_at)
      VALUES ('history-1', 'owner-1', 'chat-1', 'active', 1, 0, 1, 1)`,
    sql`INSERT INTO replyable_targets (target_key, network, canonical_chat_id, source_message_id, sent_at, classified_at)
      VALUES ('target-1', 'whatsapp', 'chat-1', 'message-1', 1, 1)`,
    sql`INSERT INTO worker_machines (machine_id, state, image_digest, created_at) VALUES ('machine-1', 'idle', 'digest-1', 1)`,
    sql`INSERT INTO usage_ledger (job_id, task, model, usage_known, reserved_cost_micros, attempt, created_at)
      VALUES ('job-1', 'extract', 'model-1', 1, 0, 1, 1)`,
    sql`INSERT INTO suggestion_cache (id, group_id, target_key, model_rev, prompt_rev, access_epoch, options, coverage, created_at, generation)
      VALUES ('suggestion-1', 'group-1', 'target-1', 'model-1', 'prompt-1', 0, '[]', '{}', 1, 'job-1')`,
  ]);
}

test.each(invalidChecks)(
  "CHECK rejects invalid %s.%s",
  async (table, column, value) => {
    const fixture = await makeControlDb();
    try {
      await migrateControlDb(fixture.control.db);
      await seedCheckedRows(fixture.control);
      await expect(
        fixture.control.run(
          sql`UPDATE ${sql.table(table)} SET ${sql.ref(column)} = ${value}`,
        ),
      ).rejects.toThrow(/CHECK constraint failed|malformed JSON/);
    } finally {
      await fixture.cleanup();
    }
  },
);

test("select-all assignments reject a chat key", async () => {
  const fixture = await makeControlDb();
  try {
    await migrateControlDb(fixture.control.db);
    await seedCheckedRows(fixture.control);
    await expect(
      fixture.control.run(
        sql`UPDATE group_assignments SET mode = 'select_all', chat_key = 'chat-1'`,
      ),
    ).rejects.toThrow("CHECK constraint failed");
  } finally {
    await fixture.cleanup();
  }
});

test("every current network is accepted by migrated network columns and unknown networks fail", async () => {
  const fixture = await makeControlDb();
  try {
    await migrateControlDb(fixture.control.db);
    await seedControlDb(fixture.control);
    const networks = type({ enum: "string[]" }).assert(
      SourceNetwork.toJsonSchema(),
    ).enum;
    expect(networks.length).toBeGreaterThan(0);
    for (const network of networks) {
      await fixture.control
        .run(sql`INSERT INTO source_accounts (id, user_id, network, account_id)
        VALUES (${network}, 'owner-1', ${network}, ${network})`);
      await fixture.control
        .run(sql`INSERT INTO chats (id, owner_tenant_id, chat_key, network, account_id, conversation_id)
        VALUES (${network}, 'owner-1', ${network}, ${network}, ${network}, ${network})`);
      await fixture.control
        .run(sql`INSERT INTO replyable_targets (target_key, network, canonical_chat_id, source_message_id, sent_at, classified_at)
        VALUES (${network}, ${network}, ${network}, 'message-1', 1, 1)`);
    }
    for (const table of ["source_accounts", "chats", "replyable_targets"]) {
      const result = await fixture.control.run(
        sql`SELECT count(*) AS count FROM ${sql.table(table)}`,
      );
      expect(result.rows[0]?.count).toBe(networks.length);
      await expect(
        fixture.control.run(
          sql`UPDATE ${sql.table(table)} SET network = 'unknown'`,
        ),
      ).rejects.toThrow("CHECK constraint failed");
    }
  } finally {
    await fixture.cleanup();
  }
});
