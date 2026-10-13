import {
  ORIGINAL_REVISION,
  type SourceChangeRejection,
} from "@common/contracts/http/internal/commit";
import { digest } from "@server/common/platform/digest";
import { insertReceipt } from "@server/common/tenant-db/queries/receipts";
import {
  deleteSource,
  type SourceDelete,
} from "@server/common/tenant-db/queries/source-changes";
import type { TenantStatement } from "@server/common/tenant-db/queries/statements";

// A delete's receipt key: one per (chat, message, kind, revision, delete event), so a replay is a no-op.
const SOURCE_DELETE_DOMAIN = "source_delete.v1";

/** One stored revision of a message, as `readSourceRevisions` returns it. */
export type StoredRevision = {
  revision: string;
  status: "present" | "edited" | "deleted";
  /** '' for a tombstone of a revision that was never stored. */
  sent_at: string;
};
export type SourceChangeCheck =
  { kind: "apply" } | { kind: "rejected"; code: SourceChangeRejection };

const rejected = (code: SourceChangeRejection): SourceChangeCheck => ({
  kind: "rejected",
  code,
});

/**
 * The legacy source-change rules (`legacy/packages/storage/src/source-change.ts`)
 * over the message's stored revisions, for a change naming `revision`:
 *
 * - `parent_deleted`: the message was deleted. A deleted message is never
 *   cited again, so after a part delete the rest of it is not either, and
 *   later edits and deletes of it are refused.
 * - `head_conflict`: the change names a revision a later one already
 *   replaced, or names the original while an edit is current.
 * - `source_time_conflict` (edits): the new revision moves the message's
 *   sent time; every revision keeps the original's.
 *
 * Revision order is commit order: the original first, then each edit as its
 * commit makes it current.
 */
export function checkSourceChange(
  stored: readonly r<StoredRevision>[],
  change: r<{ revision: string; sentAt?: string }>,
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
  const sentAt = change.sentAt;
  if (
    sentAt !== undefined &&
    stored.some((row) => row.sent_at !== "" && row.sent_at !== sentAt)
  )
    return rejected("source_time_conflict");
  return { kind: "apply" };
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
