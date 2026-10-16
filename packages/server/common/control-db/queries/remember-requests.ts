import type { RememberStatus } from "@common/contracts/http/memory-remember";
import { sql, type CompiledQuery, type RawBuilder } from "kysely";
import type { ControlDb } from "../client";

// Remember requests (P3-18): one content-free row per tap of Remember this. The device's window job
// carries the request, and the commit that stores the memory finishes it (C22: ids and a status only).

/** When a request counts as expired: opened before this instant. */
type Expiry = r<{ expiresBefore: number }>;

/** The statuses a request still moves from. */
const OPEN = sql`('pending', 'processing')`;

/** Whether the request's window job ended for good, so no commit can finish it. */
const JOB_ENDED = sql`EXISTS (SELECT 1 FROM jobs
  WHERE jobs.id = remember_requests.job_id AND jobs.state IN ('failed_final', 'cancelled'))`;

/** The status a reader sees: an open request that expired or lost its job for good is `failed`. */
function effectiveStatus(expiry: Expiry) {
  return sql<RememberStatus>`CASE WHEN remember_requests.status IN ${OPEN}
    AND (remember_requests.created_at < ${expiry.expiresBefore} OR ${JOB_ENDED})
    THEN 'failed' ELSE remember_requests.status END`;
}

/** The window enqueue's check that its request is the owner's, for this chat, open and unexpired. */
export function rememberRequestOpen(
  input: r<{ requestId: string; userId: string; chatKey: string }> & Expiry,
): RawBuilder<boolean> {
  return sql<boolean>`EXISTS (SELECT 1 FROM remember_requests
    WHERE id = ${input.requestId} AND user_id = ${input.userId}
      AND chat_key = ${input.chatKey} AND status IN ${OPEN}
      AND created_at >= ${input.expiresBefore})`;
}

/**
 * Moves the request to `processing` under the window job that carries it (found by its idempotency key,
 * queued or leased), in the same batch as the job's enqueue. A re-enqueue after a job failed for good
 * points the request at the new job.
 */
export function markRememberProcessing(
  input: r<{ requestId: string; idempotencyKey: string }>,
): RawBuilder<unknown> {
  const job = sql`SELECT id FROM jobs WHERE idempotency_key = ${input.idempotencyKey}
    AND state IN ('queued', 'leased')`;
  return sql`UPDATE remember_requests SET status = 'processing', job_id = (${job})
    WHERE id = ${input.requestId} AND status IN ${OPEN} AND EXISTS (${job})`;
}

/**
 * The request's end, for the commit's control batch (P3-18): `done` with the memory id, or
 * `nothing_to_remember`. Only an open request moves, so a replayed commit changes nothing.
 */
export function finishRememberRequest(
  control: ControlDb,
  input: r<{ requestId: string; memoryId: string | null; now: number }>,
): CompiledQuery {
  return sql`UPDATE remember_requests SET
      status = ${input.memoryId === null ? "nothing_to_remember" : "done"},
      memory_id = ${input.memoryId}, finished_at = ${input.now}
    WHERE id = ${input.requestId} AND status IN ${OPEN}`.compile(control.db);
}

export type RememberRequestRow = {
  id: string;
  chatKey: string;
  sourceMessageId: string;
  status: RememberStatus;
  memoryId: string | null;
};
type Row = {
  id: string;
  chat_key: string;
  source_message_id: string;
  status: RememberStatus;
  memory_id: string | null;
};

function rowOf(row: r<Row>): RememberRequestRow {
  return {
    id: row.id,
    chatKey: row.chat_key,
    sourceMessageId: row.source_message_id,
    status: row.status,
    memoryId: row.memory_id,
  };
}

export type CreateRequest = {
  id: string;
  userId: string;
  chatKey: string;
  sourceMessageId: string;
  now: number;
  expiresBefore: number;
  /** The most requests that wait for the device at once. */
  maxOpen: number;
};
export type CreateResult =
  | { kind: "requested"; id: string }
  | { kind: "existing"; id: string; status: "pending" | "processing" }
  | { kind: "too_many_open" };

export function createRememberQueries(control: ControlDb) {
  return {
    /**
     * Records a request for the message in one batch: an open request that expired or lost its job
     * for good is closed first, then the new one is inserted unless the message already has an open
     * request or `maxOpen` wait for the device. The batch's last read tells which of the three.
     */
    create(
      input: r<CreateRequest>,
      signal: AbortSignal,
    ): Promise<CreateResult> {
      const message = sql`user_id = ${input.userId} AND chat_key = ${input.chatKey}
        AND source_message_id = ${input.sourceMessageId}`;
      return control.withWriteRetry(async () => {
        const results = await control.batch([
          sql`UPDATE remember_requests SET status = 'failed', finished_at = ${input.now}
            WHERE ${message} AND status IN ${OPEN}
              AND (created_at < ${input.expiresBefore} OR ${JOB_ENDED})`,
          sql`INSERT INTO remember_requests
              (id, user_id, chat_key, source_message_id, status, created_at)
            SELECT ${input.id}, ${input.userId}, ${input.chatKey}, ${input.sourceMessageId},
              'pending', ${input.now}
            WHERE NOT EXISTS (SELECT 1 FROM remember_requests WHERE ${message} AND status IN ${OPEN})
              AND (SELECT COUNT(*) FROM remember_requests
                WHERE user_id = ${input.userId} AND status = 'pending'
                  AND created_at >= ${input.expiresBefore}) < ${input.maxOpen}`,
          sql`SELECT id, status FROM remember_requests WHERE ${message} AND status IN ${OPEN}`,
        ]);
        const open = results[2]!.rows[0] as
          { id: string; status: "pending" | "processing" } | undefined;
        if (open === undefined) return { kind: "too_many_open" as const };
        return open.id === input.id
          ? { kind: "requested" as const, id: open.id }
          : { kind: "existing" as const, id: open.id, status: open.status };
      }, signal);
    },

    /** Whether the user registered this chat: only its owner may ask to remember its messages. */
    async ownsChat(userId: string, chatKey: string): Promise<boolean> {
      const chat = await control.db
        .selectFrom("chats")
        .select("id")
        .where("owner_tenant_id", "=", userId)
        .where("chat_key", "=", chatKey)
        .executeTakeFirst();
      return chat !== undefined;
    },

    /** One of the user's requests, or null for any other id. */
    async read(
      userId: string,
      requestId: string,
      expiry: Expiry,
    ): Promise<RememberRequestRow | null> {
      const { rows } = await sql<Row>`SELECT id, chat_key, source_message_id,
          ${effectiveStatus(expiry)} AS status, memory_id
        FROM remember_requests WHERE id = ${requestId} AND user_id = ${userId}`.execute(
        control.db,
      );
      return rows[0] === undefined ? null : rowOf(rows[0]);
    },

    /** The user's requests no window carries yet, oldest first, for the device to upload. */
    async pending(
      userId: string,
      expiry: Expiry,
      limit: number,
    ): Promise<RememberRequestRow[]> {
      const { rows } =
        await sql<Row>`SELECT id, chat_key, source_message_id, status, memory_id
        FROM remember_requests
        WHERE user_id = ${userId} AND status = 'pending' AND created_at >= ${expiry.expiresBefore}
        ORDER BY created_at, id LIMIT ${limit}`.execute(control.db);
      return rows.map(rowOf);
    },

    /**
     * The open request a window carries: the owner's, for this chat, unexpired. Its message id
     * goes into the job's payload; null when it is none of those.
     */
    async open(
      input: r<{ requestId: string; userId: string; chatKey: string }> & Expiry,
    ): Promise<{ sourceMessageId: string } | null> {
      const { rows } = await sql<{
        source_message_id: string;
      }>`SELECT source_message_id
        FROM remember_requests
        WHERE id = ${input.requestId} AND user_id = ${input.userId}
          AND chat_key = ${input.chatKey} AND status IN ${OPEN}
          AND created_at >= ${input.expiresBefore}`.execute(control.db);
      return rows[0] === undefined
        ? null
        : { sourceMessageId: rows[0].source_message_id };
    },
  };
}
