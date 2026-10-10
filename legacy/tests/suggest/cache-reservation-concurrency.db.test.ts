import { makeTempDir } from "../../../tests/support/tmp.js";
import { afterEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import { type Kysely, type Transaction } from "kysely";

import {
  reserveSuggestionInTransaction,
  type ResolvedSuggestionTarget,
} from "../../packages/suggest/src/cache.js";
import {
  openControlDatabase,
  type ControlSchema,
} from "../../packages/storage/src/control.js";
import { migrateControl } from "../../packages/storage/src/migrate.js";

const databases: Kysely<ControlSchema>[] = [];
const directories: string[] = [];

afterEach(async () => {
  for (const db of databases) await db.destroy();
  for (const directory of directories)
    rmSync(directory, { recursive: true, force: true });
  databases.length = 0;
  directories.length = 0;
});

const target: ResolvedSuggestionTarget = {
  groupId: "group-race",
  targetKey: "v1:whatsapp:shared-chat:message-race",
  mappings: [
    {
      ownerTenantId: "owner-race",
      chatKey: "chat-race",
      sourceRefId: "source-race",
    },
  ],
  sourceRevision: "source-revision-1",
  contextRevision: "context-v1",
  memoryRevision: "memory-v1",
  modelRevision: "model-v1",
  promptRevision: "prompt-v1",
  replyLanguage: "en",
};

async function fixture(): Promise<{
  first: Kysely<ControlSchema>;
  second: Kysely<ControlSchema>;
}> {
  const directory = await makeTempDir("telephone-cache-race-");
  directories.push(directory);
  const url = `file:${join(directory, "control.db")}`;
  const first = await openControlDatabase(url);
  databases.push(first);
  await migrateControl(first);
  const second = await openControlDatabase(url);
  databases.push(second);
  await migrateControl(second);

  const at = "2026-10-03T00:00:00.000Z";
  await first
    .insertInto("tenants")
    .values({
      tenant_id: "owner-race",
      database_name: "owner-race-db",
      schema_version: 1,
      ready: 1,
      updated_at: at,
    })
    .execute();
  await first
    .insertInto("paid_groups")
    .values({
      id: "group-race",
      status: "active",
      name: "Race fixture",
      owner_tenant_id: "owner-race",
      access_revision: 0,
      source_cache_revision: 0,
      created_at: at,
    })
    .execute();
  await first
    .insertInto("pilot_creation_grants")
    .values({
      id: "grant-race",
      tenant_id: "owner-race",
      issued_at: at,
      consumed_group_id: "group-race",
    })
    .execute();
  await first
    .insertInto("group_entitlements")
    .values({
      group_id: "group-race",
      grant_id: "grant-race",
      active: 1,
      activated_at: at,
    })
    .execute();
  await first
    .insertInto("memberships")
    .values([
      {
        group_id: "group-race",
        tenant_id: "owner-race",
        active: 1,
        role: "owner",
      },
      {
        group_id: "group-race",
        tenant_id: "member-race-a",
        active: 1,
        role: "member",
      },
      {
        group_id: "group-race",
        tenant_id: "member-race-b",
        active: 1,
        role: "member",
      },
    ])
    .execute();
  await first
    .insertInto("owner_chat_bindings")
    .values({
      owner_tenant_id: "owner-race",
      chat_key: "chat-race",
      network: "whatsapp",
      account_id: "account-race",
      realm_id: null,
      conversation_id: "conversation-race",
    })
    .execute();
  await first
    .insertInto("chat_assignments")
    .values({
      id: "assignment-race",
      group_id: "group-race",
      owner_tenant_id: "owner-race",
      chat_key: "chat-race",
      active: 1,
      epoch: 1,
    })
    .execute();
  await first
    .insertInto("first_funding_claims")
    .values({
      claim_id: "a".repeat(64),
      owner_tenant_id: "owner-race",
      work_key: "b".repeat(64),
      group_id: "group-race",
      assignment_id: "assignment-race",
      assignment_epoch: 1,
      access_revision: 0,
      rule_revision: 0,
      owner_connection_id: "connection-race",
      chat_key: "chat-race",
      request_operation_id: "operation-race",
      reservation_id: "reservation-race",
      resource_payload: "fixture-resource",
      worker_fence: 1,
      created_at: at,
    })
    .execute();

  return { first, second };
}

test("independent control handles race the actual suggestion reservation kernel", async () => {
  const { first, second } = await fixture();
  const reserve = (db: r<Kysely<ControlSchema>>, actorTenantId: r<string>) =>
    db.transaction().execute(async (trx: wr<Transaction<ControlSchema>>) => {
      const prior = await trx
        .selectFrom("group_work_attempts")
        .select("attempt_id")
        .where("owner_tenant_id", "=", "owner-race")
        .where("work_key", "=", "b".repeat(64))
        .where("group_id", "=", target.groupId)
        .where("assignment_id", "=", "assignment-race")
        .where("assignment_epoch", "=", 1)
        .where("access_revision", "=", 0)
        .where("rule_revision", "=", 0)
        .where("target_key", "=", target.targetKey)
        .executeTakeFirst();
      if (prior !== undefined) return { kind: "existing" as const };

      const reserved = await reserveSuggestionInTransaction(
        trx,
        actorTenantId,
        target,
      );
      if (reserved.kind !== "reserved") return reserved;
      const generationHex = reserved.reservation.generation
        .toString(16)
        .padStart(64, "0");
      await trx
        .insertInto("group_work_attempts")
        .values({
          attempt_id: generationHex,
          owner_tenant_id: "owner-race",
          work_key: "b".repeat(64),
          group_id: target.groupId,
          assignment_id: "assignment-race",
          assignment_epoch: 1,
          access_revision: 0,
          rule_revision: 0,
          funding_claim_id: "a".repeat(64),
          target_key: target.targetKey,
          cache_revision: 0,
          source_cache_revision: 0,
          source_revision: target.sourceRevision,
          context_revision: target.contextRevision,
          memory_revision: target.memoryRevision,
          model_revision: target.modelRevision,
          prompt_revision: target.promptRevision,
          reply_language: target.replyLanguage,
          provider: "openai",
          input_digest: "c".repeat(64),
          reserved_at: "2026-10-03T00:00:00.000Z",
          deadline_at: "2026-10-03T00:01:00.000Z",
          state: "reserved",
          input_tokens: null,
          output_tokens: null,
          total_tokens: null,
          result_kind: null,
          settled_at: null,
        })
        .execute();
      return reserved;
    });

  const outcomes = await Promise.allSettled([
    reserve(first, "member-race-a"),
    reserve(second, "member-race-b"),
  ]);
  type ReservationOutcome = Awaited<ReturnType<typeof reserve>>;
  const reservations = outcomes.flatMap(
    (outcome: r<PromiseSettledResult<ReservationOutcome>>) =>
      outcome.status === "fulfilled" && outcome.value.kind === "reserved"
        ? [outcome.value.reservation]
        : [],
  );

  expect(reservations).toHaveLength(1);
  if (reservations.length === 1) expect(reservations[0]?.generation).toBe(1);
  expect(
    await first
      .selectFrom("suggestion_slot_generations")
      .select("generation")
      .where("group_id", "=", target.groupId)
      .where("target_key", "=", target.targetKey)
      .executeTakeFirst(),
  ).toEqual({ generation: 1 });

  const rejected = outcomes.find(
    (outcome: r<PromiseSettledResult<ReservationOutcome>>) =>
      outcome.status === "rejected",
  );
  if (rejected?.status === "rejected") {
    const error = rejected.reason;
    const detail =
      error instanceof Error
        ? `${error.name}: ${error.message}`
        : String(error);
    expect(detail).toBe("LibsqlError: SQLITE_BUSY: database is locked");
  } else {
    expect(
      outcomes.filter(
        (outcome: r<PromiseSettledResult<ReservationOutcome>>) =>
          outcome.status === "fulfilled" && outcome.value.kind === "reserved",
      ),
    ).toHaveLength(1);
  }
});
