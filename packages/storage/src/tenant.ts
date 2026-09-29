import { Kysely, sql, type Transaction } from "kysely";
import { LibsqlDialect } from "kysely-libsql";

import {
  commitConditionalSourceChange,
  type ConditionalSourceChange,
  type SourceChangeResult,
} from "./source-change.js";

export interface TenantSchema {
  tenant_identity: {
    id: number;
    tenant_id: string;
    database_name: string;
    created_at: string;
  };
  replyable_messages: {
    message_key: string;
    classified_source_ref_id: string;
    source_timestamp: string;
    classification_revision: string;
    replyable: 0 | 1;
    classified_at: string;
  };
  worker_fence: {
    id: number;
    generation: number;
  };
  source_refs: {
    id: string;
    message_key: string;
    parent_key: string;
    part_present: 0 | 1;
    part_id: string | null;
    status: "present" | "deleted";
    connection_id: string;
    network: string;
    account_id: string;
    realm_id: string | null;
    conversation_id: string;
    message_id: string;
    revision_id: string | null;
    observed_at: string;
  };
  source_heads: {
    message_key: string;
    current_source_ref_id: string;
  };
  source_parent_heads: {
    parent_key: string;
    status: "active" | "deleted";
    generation: number;
    revision_id: string | null;
    changed_at: string;
    original_message_at: string | null;
  };
  source_change_intents: {
    id: string;
    parent_key: string;
    kind: "upsert" | "delete_part" | "delete_message";
    operation_payload: string;
    result_ref_id: string | null;
    parent_generation: number;
    invalidated_memories: number;
    created_at: string;
    processed_at: string | null;
  };
  memory_events: {
    id: string;
    connection_id: string;
    network: string;
    account_id: string;
    realm_id: string | null;
    conversation_id: string;
    content: string;
    recorded_at: string;
    effective_at: string;
    extraction_version: string;
  };
  memory_citations: {
    memory_id: string;
    source_ref_id: string;
  };
  memory_supersessions: {
    old_memory_id: string;
    new_memory_id: string;
  };
  memory_invalidations: {
    id: string;
    memory_id: string;
    source_ref_id: string;
    reason: "source_deleted" | "source_edited";
    invalidated_at: string;
  };
  memory_active: {
    memory_id: string;
  };
  processing_receipts: {
    job_key: string;
    receipt_id: string;
    funding_group_id: string;
    worker_fence: number;
    memory_id: string | null;
    committed_at: string | null;
  };
}

export interface CommitMemoryInput {
  jobKey: string;
  receiptId: string;
  fundingGroupId: string;
  workerFence: number;
  memory: {
    id: string;
    connectionId: string;
    network: string;
    accountId: string;
    realmId: string | null;
    conversationId: string;
    content: string;
    recordedAt: string;
    effectiveAt: string;
    extractionVersion: string;
  };
  sourceRefIds: readonly string[];
  supersedesIds?: readonly string[];
}

export type CommitMemoryResult =
  | { kind: "committed"; receiptId: string }
  | { kind: "duplicate"; receiptId: string }
  | { kind: "stale_fence" }
  | { kind: "stale_source" }
  | { kind: "chat_mismatch" }
  | { kind: "invalid_supersession" };

export async function openTenantDatabase(
  trustedUrl: string,
  trustedAuthToken: string | undefined = undefined,
): Promise<Kysely<TenantSchema>> {
  const db = new Kysely<TenantSchema>({
    dialect: new LibsqlDialect({
      url: trustedUrl,
      ...(trustedAuthToken === undefined
        ? {}
        : { authToken: trustedAuthToken }),
    }),
  });
  try {
    await sql`PRAGMA foreign_keys = ON`.execute(db);
    await sql`PRAGMA busy_timeout = 250`.execute(db);
    return db;
  } catch (error: unknown) {
    await db.destroy();
    throw error;
  }
}

export async function claimTenantIdentity(
  db: wr<Kysely<TenantSchema>>,
  tenantId: string,
  databaseName: string,
): Promise<void> {
  if (tenantId.length === 0 || databaseName.length === 0) {
    throw new Error("Tenant identity requires nonempty identifiers");
  }
  await db.transaction().execute(async (trx: wr<Transaction<TenantSchema>>) => {
    await sql`INSERT OR IGNORE INTO tenant_identity
      (id, tenant_id, database_name, created_at)
      VALUES (1, ${tenantId}, ${databaseName}, ${new Date().toISOString()})`.execute(
      trx,
    );
    const identity = await trx
      .selectFrom("tenant_identity")
      .select(["tenant_id", "database_name"])
      .where("id", "=", 1)
      .executeTakeFirstOrThrow();
    if (
      identity.tenant_id !== tenantId ||
      identity.database_name !== databaseName
    ) {
      throw new Error("Tenant database identity mismatch");
    }
  });
}

async function commitMemory(
  db: wr<Kysely<TenantSchema>>,
  input: r<CommitMemoryInput>,
): Promise<CommitMemoryResult> {
  if (input.sourceRefIds.length === 0) {
    throw new Error("Memory commit requires a citation");
  }
  const supersedesIds = input.supersedesIds ?? [];
  if (
    supersedesIds.length > 100 ||
    new Set(supersedesIds).size !== supersedesIds.length ||
    supersedesIds.includes(input.memory.id)
  ) {
    return { kind: "invalid_supersession" };
  }

  const prior = await db
    .selectFrom("processing_receipts")
    .select(["receipt_id", "memory_id"])
    .where("job_key", "=", input.jobKey)
    .executeTakeFirst();
  if (prior?.memory_id !== undefined && prior.memory_id !== null) {
    return { kind: "duplicate", receiptId: prior.receipt_id };
  }

  return db
    .transaction()
    .execute(async (trx: wr<Transaction<TenantSchema>>) => {
      const fence = await trx
        .updateTable("worker_fence")
        .set({ generation: input.workerFence })
        .where("id", "=", 1)
        .where("generation", "=", input.workerFence)
        .executeTakeFirst();
      const committed = await trx
        .selectFrom("processing_receipts")
        .select(["receipt_id", "memory_id"])
        .where("job_key", "=", input.jobKey)
        .executeTakeFirst();
      if (committed?.memory_id !== undefined && committed.memory_id !== null) {
        return { kind: "duplicate", receiptId: committed.receipt_id };
      }
      if (fence.numUpdatedRows !== 1n) return { kind: "stale_fence" };

      for (const sourceRefId of input.sourceRefIds) {
        const source = await trx
          .selectFrom("source_refs")
          .innerJoin(
            "source_heads",
            "source_heads.current_source_ref_id",
            "source_refs.id",
          )
          .innerJoin(
            "source_parent_heads",
            "source_parent_heads.parent_key",
            "source_refs.parent_key",
          )
          .select([
            "source_refs.connection_id",
            "source_refs.network",
            "source_refs.account_id",
            "source_refs.realm_id",
            "source_refs.conversation_id",
          ])
          .where("source_refs.id", "=", sourceRefId)
          .where("source_refs.status", "=", "present")
          .where("source_parent_heads.status", "=", "active")
          .executeTakeFirst();
        if (source === undefined) return { kind: "stale_source" };
        if (
          source.connection_id !== input.memory.connectionId ||
          source.network !== input.memory.network ||
          source.account_id !== input.memory.accountId ||
          source.realm_id !== input.memory.realmId ||
          source.conversation_id !== input.memory.conversationId
        ) {
          return { kind: "chat_mismatch" };
        }
      }

      for (const oldMemoryId of supersedesIds) {
        const old = await trx
          .selectFrom("memory_events")
          .select(["network", "account_id", "realm_id", "conversation_id"])
          .where("id", "=", oldMemoryId)
          .executeTakeFirst();
        if (
          old === undefined ||
          old.network !== input.memory.network ||
          old.account_id !== input.memory.accountId ||
          old.realm_id !== input.memory.realmId ||
          old.conversation_id !== input.memory.conversationId
        ) {
          return { kind: "invalid_supersession" };
        }
      }

      const claim = await sql`INSERT OR IGNORE INTO processing_receipts
      (job_key, receipt_id, funding_group_id, worker_fence, memory_id, committed_at)
      VALUES (${input.jobKey}, ${input.receiptId}, ${input.fundingGroupId},
        ${input.workerFence}, NULL, NULL)`.execute(trx);
      if (claim.numAffectedRows !== 1n) {
        const existing = await trx
          .selectFrom("processing_receipts")
          .select(["receipt_id", "memory_id"])
          .where("job_key", "=", input.jobKey)
          .executeTakeFirst();
        if (existing?.memory_id !== undefined && existing.memory_id !== null) {
          return { kind: "duplicate", receiptId: existing.receipt_id };
        }
        throw new Error("Receipt claim conflict");
      }

      await trx
        .insertInto("memory_events")
        .values({
          id: input.memory.id,
          connection_id: input.memory.connectionId,
          network: input.memory.network,
          account_id: input.memory.accountId,
          realm_id: input.memory.realmId,
          conversation_id: input.memory.conversationId,
          content: input.memory.content,
          recorded_at: input.memory.recordedAt,
          effective_at: input.memory.effectiveAt,
          extraction_version: input.memory.extractionVersion,
        })
        .execute();
      for (const sourceRefId of input.sourceRefIds) {
        await trx
          .insertInto("memory_citations")
          .values({ memory_id: input.memory.id, source_ref_id: sourceRefId })
          .execute();
      }
      for (const oldMemoryId of supersedesIds) {
        await trx
          .insertInto("memory_supersessions")
          .values({
            old_memory_id: oldMemoryId,
            new_memory_id: input.memory.id,
          })
          .execute();
        await trx
          .deleteFrom("memory_active")
          .where("memory_id", "=", oldMemoryId)
          .execute();
      }
      await trx
        .insertInto("memory_active")
        .values({ memory_id: input.memory.id })
        .execute();
      await trx
        .updateTable("processing_receipts")
        .set({
          memory_id: input.memory.id,
          committed_at: input.memory.recordedAt,
        })
        .where("job_key", "=", input.jobKey)
        .execute();

      return { kind: "committed", receiptId: input.receiptId };
    });
}

async function invalidateSource(
  db: wr<Kysely<TenantSchema>>,
  sourceRefId: string,
  reason: "source_deleted" | "source_edited",
  invalidatedAt: string,
): Promise<number> {
  return db
    .transaction()
    .execute(async (trx: wr<Transaction<TenantSchema>>) => {
      const citations = await trx
        .selectFrom("memory_citations")
        .select("memory_id")
        .where("source_ref_id", "=", sourceRefId)
        .execute();

      let inserted = 0;
      for (const citation of citations) {
        const result = await sql`INSERT OR IGNORE INTO memory_invalidations
        (id, memory_id, source_ref_id, reason, invalidated_at)
        VALUES (${crypto.randomUUID()}, ${citation.memory_id}, ${sourceRefId},
          ${reason}, ${invalidatedAt})`.execute(trx);
        if (result.numAffectedRows === 1n) inserted++;
        await trx
          .deleteFrom("memory_active")
          .where("memory_id", "=", citation.memory_id)
          .execute();
      }

      return inserted;
    });
}

export class TenantWriter {
  #db: Kysely<TenantSchema>;
  #tail: Promise<void> = Promise.resolve();
  #closing = false;
  #closePromise?: Promise<void>;

  constructor(db: wr<Kysely<TenantSchema>>) {
    this.#db = db;
  }

  commitMemory(input: r<CommitMemoryInput>): Promise<CommitMemoryResult> {
    return this.#enqueue(() => commitMemory(this.#db, input));
  }

  commitSourceChange(
    input: r<ConditionalSourceChange>,
  ): Promise<SourceChangeResult> {
    return this.#enqueue(() => commitConditionalSourceChange(this.#db, input));
  }

  invalidateSource(
    sourceRefId: string,
    reason: "source_deleted" | "source_edited",
    invalidatedAt: string,
  ): Promise<number> {
    return this.#enqueue(() =>
      invalidateSource(this.#db, sourceRefId, reason, invalidatedAt),
    );
  }

  close(): Promise<void> {
    if (this.#closePromise !== undefined) return this.#closePromise;
    this.#closing = true;
    this.#closePromise = this.#tail.then(() => this.#db.destroy());
    return this.#closePromise;
  }

  #enqueue<T>(operation: r<() => Promise<T>>): Promise<T> {
    if (this.#closing) {
      return Promise.reject(new Error("Tenant writer is closed"));
    }
    const result = this.#tail.then(operation);
    this.#tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}
