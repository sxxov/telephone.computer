import type { Kysely } from "kysely";
import type { TenantSchema } from "../schema";
import { sourceRefId } from "./sources";
import type { TenantStatement, TenantValue } from "./statements";

// The citation trigger (migration 0002) raises this when a commit cites a deleted or replaced revision.
const SOURCE_CHANGED = /\btenant_source_changed\b/;
const CONSTRAINT_CODES: ReadonlySet<unknown> = new Set([
  "SQLITE_CONSTRAINT",
  "SQLITE_CONSTRAINT_TRIGGER",
]);

/** One message of one chat; its revisions are its `source_messages` rows. */
type Message = { chatKey: string; sourceMessageId: string };
/** Which of the message's revisions a change reaches: a condition on `source_messages` columns. */
type Affected = { where: string; args: readonly TenantValue[] };

/** Every stored revision of one message: a handful, one per edit. */
export function readSourceRevisions(
  db: Kysely<TenantSchema>,
  message: r<Message>,
) {
  return db
    .selectFrom("source_messages")
    .select(["revision", "status", "sent_at"])
    .where("chat_key", "=", message.chatKey)
    .where("source_message_id", "=", message.sourceMessageId)
    .execute();
}

/** `affected` over the alias `source`, with the message's own columns first. */
function sourceScope(message: r<Message>, affected: r<Affected>) {
  return {
    where: `source.chat_key = ? AND source.source_message_id = ? AND ${affected.where.replaceAll("{source}", "source.")}`,
    args: [message.chatKey, message.sourceMessageId, ...affected.args],
  };
}

/**
 * Invalidates the memories citing the affected revisions, takes them out of
 * the active projection and writes their outbox rows, all computed in SQL
 * from `memory_citations` (C33: only the memories citing them). The first
 * statement is the invalidation insert.
 */
function invalidateAffected(
  prefix: string,
  message: r<Message>,
  affected: r<Affected>,
  change: r<{ reason: "source_edited" | "source_deleted"; at: number }>,
): TenantStatement[] {
  const scope = sourceScope(message, affected);
  const citing = `FROM memory_citations AS citation
    JOIN source_messages AS source ON source.id = citation.source_ref_id
    WHERE ${scope.where}`;
  return [
    {
      sql: `INSERT INTO memory_invalidations (id, memory_id, source_ref_id, reason, invalidated_at)
        SELECT citation.memory_id || ':' || citation.source_ref_id || ':' || ?,
          citation.memory_id, citation.source_ref_id, ?, ?
        ${citing}
        ON CONFLICT DO NOTHING`,
      args: [change.reason, change.reason, change.at, ...scope.args],
    },
    {
      sql: `DELETE FROM memory_active WHERE memory_id IN (SELECT citation.memory_id ${citing})`,
      args: scope.args,
    },
    {
      sql: `INSERT INTO outbox (id, kind, memory_id, chat_key, created_at)
        SELECT ? || ':i:' || invalidation.id, 'memory_invalidated',
          invalidation.memory_id, memory.chat_key, ?
        FROM memory_invalidations AS invalidation
        JOIN memories AS memory ON memory.id = invalidation.memory_id
        JOIN source_messages AS source ON source.id = invalidation.source_ref_id
        WHERE invalidation.reason = ? AND invalidation.invalidated_at = ?
          AND ${scope.where}`,
      args: [prefix, change.at, change.reason, change.at, ...scope.args],
    },
  ];
}

/** Sets `status` on the affected revisions of the message. */
function markAffected(
  message: r<Message>,
  affected: r<Affected>,
  status: "edited" | "deleted",
): TenantStatement {
  return {
    sql: `UPDATE source_messages SET status = ?
      WHERE chat_key = ? AND source_message_id = ? AND ${affected.where.replaceAll("{source}", "")}`,
    args: [status, message.chatKey, message.sourceMessageId, ...affected.args],
  };
}

/**
 * Makes a newly listed revision the message's current one (target §4.3): the
 * memories citing the revision it replaces are invalidated as
 * `source_edited`, with outbox rows, and that revision becomes `edited`. It
 * runs in the commit batch after the sources are inserted, and only while
 * the new revision is current: a stale or deleted one changes nothing, and
 * the citation trigger refuses a commit citing it.
 */
export function replaceRevisions(
  prefix: string,
  message: r<Message & { revision: string }>,
  at: number,
): TenantStatement[] {
  const current = sourceRefId(
    message.chatKey,
    message.sourceMessageId,
    message.revision,
  );
  const replaced: Affected = {
    where: `{source}status = 'present' AND {source}id <> ?
      AND EXISTS (SELECT 1 FROM source_messages AS head WHERE head.id = ? AND head.status = 'present')`,
    args: [current, current],
  };
  return [
    ...invalidateAffected(prefix, message, replaced, {
      reason: "source_edited",
      at,
    }),
    markAffected(message, replaced, "edited"),
  ];
}

export type SourceDelete = Message & {
  change: "delete_part" | "delete_message";
  /** The revision the device last knew; it gets a `deleted` tombstone even if it was never committed. */
  revision: string;
  /** The delete event's digest: the tombstone's digest when that revision was never stored. */
  digest: string;
};

/** One column of the message's latest stored revision, or '' when none was stored. */
function latest(column: "sent_at" | "sender_ref") {
  return `coalesce((SELECT ${column} FROM source_messages
    WHERE chat_key = ? AND source_message_id = ? ORDER BY sent_at DESC LIMIT 1), '')`;
}

/**
 * A delete's tenant statements (target §4.3): memories citing the affected
 * revisions are invalidated as `source_deleted` with outbox rows (every
 * revision for `delete_message`, else the current one), then the named
 * revision gets a tombstone row if it was never stored, and it and the
 * affected ones become `deleted`. A window that read the message before the
 * delete then cannot cite it (migration 0002). Nothing is regenerated (C06).
 * The first statement is the invalidation insert.
 */
export function deleteSource(
  prefix: string,
  change: r<SourceDelete>,
  at: number,
): TenantStatement[] {
  const named = sourceRefId(
    change.chatKey,
    change.sourceMessageId,
    change.revision,
  );
  const message = [change.chatKey, change.sourceMessageId];
  const affected: Affected =
    change.change === "delete_message"
      ? { where: "{source}status <> 'deleted'", args: [] }
      : { where: "{source}status = 'present'", args: [] };
  return [
    ...invalidateAffected(prefix, change, affected, {
      reason: "source_deleted",
      at,
    }),
    {
      sql: `INSERT INTO source_messages (id, chat_key, source_message_id, revision,
          sent_at, sender_ref, status, content_digest)
        SELECT ?, ?, ?, ?, ${latest("sent_at")}, ${latest("sender_ref")}, 'deleted', ?
        WHERE 1 ON CONFLICT DO NOTHING`,
      args: [
        named,
        ...message,
        change.revision,
        ...message,
        ...message,
        change.digest,
      ],
    },
    markAffected(
      change,
      {
        where: `(id = ? OR ${affected.where.replaceAll("{source}", "")})`,
        args: [named, ...affected.args],
      },
      "deleted",
    ),
  ];
}

/**
 * Whether a commit batch failed because it cited a revision that was deleted
 * or replaced after its window was read (the trigger of migration 0002).
 */
export function isSourceChanged(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  if (
    "code" in error &&
    CONSTRAINT_CODES.has(error.code) &&
    "message" in error &&
    typeof error.message === "string" &&
    SOURCE_CHANGED.test(error.message)
  )
    return true;
  return (
    "cause" in error && error.cause !== error && isSourceChanged(error.cause)
  );
}
