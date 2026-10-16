import { SourceNetwork } from "@common/contracts/source";
import type { ControlDb } from "@server/common/control-db/client";
import { type } from "arktype";
import assert from "node:assert/strict";
import { sql, type RawBuilder } from "kysely";
import { seedControlDb } from "../../tests/support/control-db-fixture";
import { describeError } from "./report";

type InvalidCheck = readonly [string, string, string | number | null];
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

const requiredIndexes = [
  ["jobs", "jobs_idempotency_unique", 1, 1, ["idempotency_key"]],
  ["jobs", "jobs_leased_chat_unique", 1, 1, ["tenant_id", "chat_key"]],
  ["jobs", "jobs_queued_apply_outbox_unique", 1, 1, ["tenant_id"]],
  ["jobs", "jobs_queued_priority", 0, 1, ["priority", "created_at"]],
  ["jobs", "jobs_leased_expiry", 0, 1, ["lease_expires_at"]],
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
] as const;

async function expectConstraint(
  control: ControlDb,
  query: RawBuilder<unknown>,
  kind: "check" | "unique",
) {
  try {
    await control.run(query);
  } catch (error) {
    const observation = describeError(error);
    const actual = observation.chain.some((cause) => {
      const constraint =
        typeof cause.code === "string" &&
        (cause.code.startsWith("SQLITE_CONSTRAINT") ||
          cause.code === "Constraint" ||
          cause.code === "GenericFailure");
      const expectedMessage =
        kind === "check"
          ? /CHECK constraint failed/i
          : /UNIQUE constraint failed/i;
      return (
        (constraint && expectedMessage.test(cause.message)) ||
        (kind === "check" &&
          cause.code === "SQLITE_ERROR" &&
          /malformed JSON/i.test(cause.message)) ||
        (kind === "check" &&
          cause.code === "GenericFailure" &&
          cause.message === "step failed: Parse error: malformed JSON")
      );
    });
    if (!actual) throw error;
    return observation;
  }
  throw new Error(`Expected native ${kind} constraint rejection`);
}

async function baselineChecks(control: ControlDb) {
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
  const rejected = [];
  for (const [table, column, value] of invalidChecks) {
    const error = await expectConstraint(
      control,
      sql`UPDATE ${sql.table(table)} SET ${sql.ref(column)} = ${value}`,
      "check",
    );
    rejected.push({ table, column, error });
  }
  const selectAll = await expectConstraint(
    control,
    sql`UPDATE group_assignments SET mode = 'select_all', chat_key = 'chat-1'`,
    "check",
  );
  return { invalidUpdatesChecked: rejected.length, rejected, selectAll };
}

async function baselineNetworks(control: ControlDb) {
  await seedControlDb(control);
  const networks = type({ enum: "string[]" }).assert(
    SourceNetwork.toJsonSchema(),
  ).enum;
  assert.ok(networks.length > 0);
  await control.batch(
    networks.flatMap((network) => [
      sql`INSERT INTO source_accounts (id, user_id, network, account_id)
      VALUES (${network}, 'owner-1', ${network}, ${network})`,
      sql`INSERT INTO chats (id, owner_tenant_id, chat_key, network, account_id, conversation_id)
      VALUES (${network}, 'owner-1', ${network}, ${network}, ${network}, ${network})`,
      sql`INSERT INTO replyable_targets (target_key, network, canonical_chat_id, source_message_id, sent_at, classified_at)
      VALUES (${network}, ${network}, ${network}, 'message-1', 1, 1)`,
    ]),
  );
  const rejected = [];
  for (const table of ["source_accounts", "chats", "replyable_targets"]) {
    const count = await control.run(
      sql`SELECT count(*) AS count FROM ${sql.table(table)}`,
    );
    assert.equal(Number(count.rows[0]?.count), networks.length);
    rejected.push({
      table,
      error: await expectConstraint(
        control,
        sql`UPDATE ${sql.table(table)} SET network = 'unknown'`,
        "check",
      ),
    });
  }
  return { networks, acceptedColumns: rejected.length, rejected };
}

async function baselineIndexMetadata(control: ControlDb) {
  for (const [table, name, unique, partial, columns] of requiredIndexes) {
    const indexes = await sql<{
      name: string;
      unique: number;
      partial: number;
    }>`PRAGMA index_list(${sql.lit(table)})`.execute(control.db);
    const actual = indexes.rows.find((index) => index.name === name);
    assert.ok(actual, `Missing baseline index ${name}`);
    assert.equal(Number(actual.unique), unique);
    assert.equal(Number(actual.partial), partial);
    const info = await sql<{
      name: string;
    }>`PRAGMA index_info(${sql.lit(name)})`.execute(control.db);
    assert.deepEqual(
      info.rows.map((column) => column.name),
      columns,
    );
  }
  return { indexesChecked: requiredIndexes.length };
}

async function baselineIdempotency(control: ControlDb) {
  const insert = (id: string, state: string) => sql`INSERT INTO jobs
    (id, kind, idempotency_key, state, priority, max_attempts, run_after, created_at, updated_at)
    VALUES (${id}, 'embed_backfill', 'same-work', ${state}, 0, 8, 1, 1, 1)`;
  await control.run(insert("job-1", "succeeded"));
  const duplicate = await expectConstraint(
    control,
    insert("job-2", "queued"),
    "unique",
  );
  await control.run(
    sql`UPDATE jobs SET state = 'failed_final' WHERE id = 'job-1'`,
  );
  await control.run(insert("job-2", "queued"));
  await control.run(
    sql`UPDATE jobs SET state = 'cancelled' WHERE id = 'job-2'`,
  );
  await control.run(insert("job-3", "queued"));
  const count = await control.run(sql`SELECT count(*) AS count FROM jobs`);
  assert.equal(Number(count.rows[0]?.count), 3);
  return { duplicate, retainedRows: Number(count.rows[0]?.count) };
}

async function baselineFencingIndexes(control: ControlDb) {
  const insert = (
    id: string,
    kind: string,
    state: string,
  ) => sql`INSERT INTO jobs
    (id, kind, tenant_id, chat_key, idempotency_key, state, priority, max_attempts, run_after, created_at, updated_at)
    VALUES (${id}, ${kind}, 'owner-1', 'chat-1', ${id}, ${state}, 0, 8, 1, 1, 1)`;
  await control.run(insert("window-1", "window", "leased"));
  const history = await expectConstraint(
    control,
    insert("history-1", "history", "leased"),
    "unique",
  );
  const change = await expectConstraint(
    control,
    insert("change-1", "source_change", "leased"),
    "unique",
  );
  await control.batch([
    insert("suggest-1", "suggest", "leased"),
    insert("history-1", "history", "queued"),
    insert("outbox-1", "apply_outbox", "queued"),
  ]);
  const outbox = await expectConstraint(
    control,
    insert("outbox-2", "apply_outbox", "queued"),
    "unique",
  );
  await control.run(insert("outbox-2", "apply_outbox", "leased"));
  return { history, change, outbox };
}

async function baselineAssignments(control: ControlDb) {
  await seedControlDb(control);
  const insert = (
    id: string,
    mode: string,
    chat: string | null,
  ) => sql`INSERT INTO group_assignments
    (id, group_id, owner_tenant_id, mode, chat_key, created_at)
    VALUES (${id}, 'group-1', 'owner-1', ${mode}, ${chat}, 1)`;
  await control.run(insert("assignment-1", "chat", "chat-1"));
  const chat = await expectConstraint(
    control,
    insert("assignment-2", "chat", "chat-1"),
    "unique",
  );
  await control.batch([
    insert("assignment-2", "chat", "chat-2"),
    insert("assignment-3", "select_all", null),
  ]);
  const all = await expectConstraint(
    control,
    insert("assignment-4", "select_all", null),
    "unique",
  );
  return { chat, all };
}

async function baselineCascade(control: ControlDb) {
  await seedControlDb(control);
  await control.batch([
    sql`INSERT INTO suggestion_cache (id, group_id, target_key, model_rev, prompt_rev, access_epoch, options, coverage, created_at, generation)
      VALUES ('suggestion-1', 'group-1', 'target-1', 'model-1', 'prompt-1', 0, '[]', '{}', 1, 'job-1')`,
    sql`INSERT INTO suggestion_dependencies (suggestion_id, owner_tenant_id, chat_key, memory_id)
      VALUES ('suggestion-1', 'owner-1', 'chat-1', 'memory-1')`,
  ]);
  await control.run(
    sql`DELETE FROM suggestion_cache WHERE id = 'suggestion-1'`,
  );
  const dependencies = await control.run(
    sql`SELECT count(*) AS count FROM suggestion_dependencies`,
  );
  const groups = await control.run(sql`SELECT count(*) AS count FROM groups`);
  assert.equal(Number(dependencies.rows[0]?.count), 0);
  assert.equal(Number(groups.rows[0]?.count), 1);
  return {
    dependenciesRemaining: Number(dependencies.rows[0]?.count),
    groupsRemaining: Number(groups.rows[0]?.count),
  };
}

export const baselineCases = [
  { name: "baseline_checks", run: baselineChecks },
  { name: "baseline_networks", run: baselineNetworks },
  { name: "baseline_index_metadata", run: baselineIndexMetadata },
  { name: "baseline_idempotency", run: baselineIdempotency },
  { name: "baseline_fencing_indexes", run: baselineFencingIndexes },
  { name: "baseline_assignments", run: baselineAssignments },
  { name: "baseline_cascade", run: baselineCascade },
] as const;
