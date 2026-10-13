import {
  ORIGINAL_REVISION,
  type SourceChangeRejection,
} from "@common/contracts/http/internal/commit";
import { digest } from "@server/common/platform/digest";
import { insertReceipt } from "@server/common/tenant-db/queries/receipts";
import {
  deleteSource,
  recordEdit,
  type SourceDelete,
  type SourceEdit,
} from "@server/common/tenant-db/queries/source-changes";
import type { TenantStatement } from "@server/common/tenant-db/queries/statements";

// A delete's receipt key: one per (chat, message, kind, revision, delete event), so a replay is a no-op.
const SOURCE_DELETE_DOMAIN = "source_delete.v1";
// An edit report's receipt key: one per (chat, message, revision, order, report digest).
const SOURCE_EDIT_DOMAIN = "source_edit.v1";

/** One stored revision of a message, as `readSourceRevisions` returns it. */
export type StoredRevision = {
  revision: string;
  status: "present" | "edited" | "deleted";
  /** '' for a tombstone of a revision that was never stored. */
  sent_at: string;
  /** The device's order of an edit's revision; null for the original and until an edit report names it. */
  revision_order: number | null;
};
export type SourceChangeCheck =
  { kind: "apply" } | { kind: "rejected"; code: SourceChangeRejection };

const rejected = (code: SourceChangeRejection): SourceChangeCheck => ({
  kind: "rejected",
  code,
});

/**
 * The legacy source-change rules (`legacy/packages/storage/src/source-change.ts`)
 * for a delete, over the message's stored revisions:
 *
 * - `parent_deleted`: the message was deleted. A deleted message is never
 *   cited again, so after a part delete the rest of it is not either, and
 *   later edits and deletes of it are refused.
 * - `head_conflict`: the delete names a revision a later one already
 *   replaced, or names the original while an edit is current.
 */
export function checkSourceChange(
  stored: readonly r<StoredRevision>[],
  change: r<{ revision: string }>,
): SourceChangeCheck {
  if (stored.some((row) => row.status === "deleted"))
    return rejected("parent_deleted");
  const named = stored.find((row) => row.revision === change.revision);
  if (
    named?.status === "edited" ||
    (change.revision === ORIGINAL_REVISION &&
      stored.some(
        (row) => row.status === "present" && row.revision !== ORIGINAL_REVISION,
      ))
  )
    return rejected("head_conflict");
  return { kind: "apply" };
}

/** A stored revision's order: the original is 0, an edit its recorded order (null until reported). */
function orderOf(row: r<StoredRevision>): number | null {
  return row.revision === ORIGINAL_REVISION ? 0 : row.revision_order;
}

/**
 * The rules for an edit (its report, and its `source_change` commit), over
 * the message's stored revisions:
 *
 * - `parent_deleted`: the message was deleted.
 * - `stale_revision` (P2-13): the edit's revision was already replaced, or
 *   another revision has an equal or higher order, so a late older edit
 *   never becomes current.
 * - `source_time_conflict` (commits, which know the sent time): the new
 *   revision moves the message's sent time; every revision keeps the
 *   original's.
 */
export function checkSourceEdit(
  stored: readonly r<StoredRevision>[],
  edit: r<{ revision: string; revisionOrder: number; sentAt?: string }>,
): SourceChangeCheck {
  if (stored.some((row) => row.status === "deleted"))
    return rejected("parent_deleted");
  if (
    stored.some((row) =>
      row.revision === edit.revision
        ? row.status === "edited"
        : (orderOf(row) ?? -1) >= edit.revisionOrder,
    )
  )
    return rejected("stale_revision");
  const sentAt = edit.sentAt;
  if (
    sentAt !== undefined &&
    stored.some((row) => row.sent_at !== "" && row.sent_at !== sentAt)
  )
    return rejected("source_time_conflict");
  return { kind: "apply" };
}

/**
 * An edit report's tenant batch (P2-13, M11): its receipt, then the new
 * revision recorded as current and every memory citing a revision of lower
 * order invalidated, with outbox rows (`recordEdit`). It runs whether or not
 * a group funds the re-extraction; a replay is a no-op.
 */
export function planSourceEdit(
  edit: r<SourceEdit>,
  now: number,
  prefix: string,
): {
  receiptKey: string;
  statements: readonly TenantStatement[];
  /** The statement whose changed rows count the new invalidations. */
  invalidationIndex: number;
} {
  const receiptKey = digest(SOURCE_EDIT_DOMAIN, [
    edit.chatKey,
    edit.sourceMessageId,
    edit.revision,
    edit.revisionOrder,
    edit.digest,
  ]);
  return {
    receiptKey,
    statements: [
      insertReceipt(receiptKey, edit.digest, now),
      ...recordEdit(prefix, edit, now),
    ],
    // After the receipt and the revision's record.
    invalidationIndex: 2,
  };
}

/**
 * One delete's tenant batch (target §4.3): its receipt, then the
 * invalidations, outbox rows and tombstone of `deleteSource`. There is no
 * commit guard: a delete takes no fence, and the citation trigger refuses
 * any later commit citing the deleted message instead.
 */
export function planSourceDelete(
  change: r<SourceDelete>,
  now: number,
  prefix: string,
): {
  receiptKey: string;
  statements: readonly TenantStatement[];
  /** The statement whose changed rows count the new invalidations. */
  invalidationIndex: number;
} {
  const receiptKey = digest(SOURCE_DELETE_DOMAIN, [
    change.chatKey,
    change.sourceMessageId,
    change.change,
    change.revision,
    change.digest,
  ]);
  return {
    receiptKey,
    statements: [
      insertReceipt(receiptKey, change.digest, now),
      ...deleteSource(prefix, change, now),
    ],
    invalidationIndex: 1,
  };
}
