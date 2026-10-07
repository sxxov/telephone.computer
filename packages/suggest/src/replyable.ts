import { ReplyabilityClassification } from "@telephone/contracts/suggestions";
import { OpaqueId, type CanonicalChatRef } from "@telephone/contracts/source";
import { sql, type Kysely, type Transaction } from "kysely";

import type { TenantSchema } from "../../storage/src/tenant.js";

export interface ReplyableCursor {
  sourceTimestamp: string;
  messageKey: string;
  chat: CanonicalChatRef;
  from: string;
  to: string;
}

export interface ReplyableMessage {
  messageKey: string;
  sourceRefId: string | null;
  sourceTimestamp: string;
  classificationRevision: string;
}

export interface ReplyablePage {
  messages: ReplyableMessage[];
  next: ReplyableCursor | null;
  coverage: "unknown";
}

export interface ReplyabilityAdmission {
  tenantId: string;
  workerFence: number;
}

export async function recordReplyabilityInTransaction(
  trx: wr<Transaction<TenantSchema>>,
  admission: r<ReplyabilityAdmission>,
  proposed: r<ReplyabilityClassification>,
): Promise<
  | "recorded"
  | "stale_fence"
  | "tenant_mismatch"
  | "stale_source"
  | "source_time_unknown"
> {
  const tenantId = OpaqueId.assert(admission.tenantId);
  const workerFence = admission.workerFence;
  if (!Number.isSafeInteger(workerFence) || workerFence < 0) {
    throw new Error("Invalid replyability worker fence");
  }
  const { sourceRefId, classificationRevision, replyable } =
    ReplyabilityClassification.assert(proposed);

  const fence = await trx
    .updateTable("worker_fence")
    .set({ generation: workerFence })
    .where("id", "=", 1)
    .where("generation", "=", workerFence)
    .where(
      sql<boolean>`NOT EXISTS (SELECT 1 FROM ingest_fence_terminals WHERE generation=${workerFence})`,
    )
    .executeTakeFirst();
  if (fence.numUpdatedRows !== 1n) return "stale_fence";
  const identity = await trx
    .selectFrom("tenant_identity")
    .select("tenant_id")
    .where("id", "=", 1)
    .executeTakeFirst();
  if (identity?.tenant_id !== tenantId) return "tenant_mismatch";
  const source = await trx
    .selectFrom("source_refs as source")
    .innerJoin("source_heads as head", "head.message_key", "source.message_key")
    .innerJoin(
      "source_parent_heads as parent",
      "parent.parent_key",
      "source.parent_key",
    )
    .select([
      "source.parent_key",
      "source.status",
      "parent.status as parent_status",
      "parent.original_message_at",
      "head.current_source_ref_id",
    ])
    .where("source.id", "=", sourceRefId)
    .executeTakeFirst();
  if (
    source?.current_source_ref_id !== sourceRefId ||
    source.status !== "present" ||
    source.parent_status !== "active"
  ) {
    return "stale_source";
  }
  if (source.original_message_at === null) return "source_time_unknown";
  await sql`INSERT INTO replyable_messages
      (message_key, classified_source_ref_id, source_timestamp,
        classification_revision, replyable, classified_at)
      VALUES (${source.parent_key}, ${sourceRefId}, ${source.original_message_at},
        ${classificationRevision}, ${replyable ? 1 : 0},
        ${new Date().toISOString()})
      ON CONFLICT(message_key) DO UPDATE SET
        classified_source_ref_id = excluded.classified_source_ref_id,
        source_timestamp = excluded.source_timestamp,
        classification_revision = excluded.classification_revision,
        replyable = MAX(replyable_messages.replyable, excluded.replyable),
        classified_at = excluded.classified_at`.execute(trx);
  return "recorded";
}

export async function recordReplyability(
  db: wr<Kysely<TenantSchema>>,
  admission: r<ReplyabilityAdmission>,
  proposed: r<ReplyabilityClassification>,
): Promise<
  | "recorded"
  | "stale_fence"
  | "tenant_mismatch"
  | "stale_source"
  | "source_time_unknown"
> {
  const capturedAdmission = { ...admission };
  const captured = { ...proposed };
  return db
    .transaction()
    .execute((trx: wr<Transaction<TenantSchema>>) =>
      recordReplyabilityInTransaction(trx, capturedAdmission, captured),
    );
}

interface ReplyableRow {
  message_key: string;
  current_source_ref_id: string | null;
  source_timestamp: string;
  classification_revision: string;
}

export async function listReplyable(
  db: r<Kysely<TenantSchema>>,
  chat: r<CanonicalChatRef>,
  from: string,
  to: string,
  limit: number,
  cursor: r<ReplyableCursor> | null = null,
): Promise<ReplyablePage> {
  const start = new Date(from).toISOString();
  const end = new Date(to).toISOString();
  if (start >= end || !Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error("Invalid replyable range or page limit");
  }
  if (
    cursor !== null &&
    (cursor.chat.network !== chat.network ||
      cursor.chat.accountId !== chat.accountId ||
      (cursor.chat.realmId ?? null) !== (chat.realmId ?? null) ||
      cursor.chat.conversationId !== chat.conversationId ||
      cursor.from !== start ||
      cursor.to !== end)
  ) {
    throw new Error("Replyable cursor belongs to another query");
  }
  const rows = await sql<ReplyableRow>`
    SELECT item.message_key,
      CASE WHEN parent.status = 'active' AND current.status = 'present'
        THEN head.current_source_ref_id ELSE NULL END AS current_source_ref_id,
      item.source_timestamp, item.classification_revision
    FROM replyable_messages AS item
    JOIN source_refs AS source ON source.id = item.classified_source_ref_id
    LEFT JOIN source_parent_heads AS parent ON parent.parent_key = source.parent_key
    LEFT JOIN source_heads AS head ON head.message_key = source.message_key
    LEFT JOIN source_refs AS current ON current.id = head.current_source_ref_id
    WHERE item.replyable = 1
      AND parent.original_message_at = item.source_timestamp
      AND source.network = ${chat.network}
      AND source.account_id = ${chat.accountId}
      AND source.realm_id IS ${chat.realmId ?? null}
      AND source.conversation_id = ${chat.conversationId}
      AND item.source_timestamp >= ${start}
      AND item.source_timestamp < ${end}
      AND (${cursor === null} OR item.source_timestamp < ${cursor?.sourceTimestamp ?? ""}
        OR (item.source_timestamp = ${cursor?.sourceTimestamp ?? ""}
          AND item.message_key < ${cursor?.messageKey ?? ""}))
    ORDER BY item.source_timestamp DESC, item.message_key DESC
    LIMIT ${limit + 1}
  `.execute(db);
  const selected = rows.rows.slice(0, limit);
  const last = selected.at(-1);
  return {
    messages: selected.map((row: r<ReplyableRow>) => ({
      messageKey: row.message_key,
      sourceRefId: row.current_source_ref_id,
      sourceTimestamp: row.source_timestamp,
      classificationRevision: row.classification_revision,
    })),
    next:
      rows.rows.length > limit && last !== undefined
        ? {
            sourceTimestamp: last.source_timestamp,
            messageKey: last.message_key,
            chat,
            from: start,
            to: end,
          }
        : null,
    coverage: "unknown",
  };
}
