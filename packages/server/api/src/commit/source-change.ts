import type {
  CommitJob,
  SourceChangeRejection,
} from "@common/contracts/http/internal/commit";
import type { Job } from "@server/common/control-db/queries/jobs";
import { SourceChangePayload } from "@server/common/jobs/kinds";
import { checkSourceChange } from "@server/common/memory/source-change";
import { readSourceRevisions } from "@server/common/tenant-db/queries/source-changes";
import type { TenantSchema } from "@server/common/tenant-db/schema";
import type { Kysely } from "kysely";

/** A `source_change` job's edit: its stored payload, validated when it was enqueued. */
function editOf(job: r<Job>): SourceChangePayload | undefined {
  if (job.kind !== "source_change") return undefined;
  // The payload was validated at enqueue; this re-reads the stored JSON column.
  return SourceChangePayload.assert(JSON.parse(job.payload));
}

/** The commit's listing of the edited message at the edit's revision. */
function editedSource(edit: r<SourceChangePayload>, body: r<CommitJob>) {
  return body.sourceMessages.find(
    (source) =>
      source.sourceMessageId === edit.sourceMessageId &&
      source.revision === edit.revision,
  );
}

/**
 * Whether an edit job's commit is the window it was enqueued with and lists
 * the edited message at the new revision, so the commit applies the edit.
 * True for other kinds.
 */
export function sameEdit(job: r<Job>, body: r<CommitJob>): boolean {
  const edit = editOf(job);
  if (edit === undefined) return true;
  return (
    body.progress === undefined &&
    edit.fromSeq === body.windowRef.fromSeq &&
    edit.throughSeq === body.windowRef.throughSeq &&
    edit.messageCount === body.windowRef.messageCount &&
    edit.digest === body.windowRef.digest &&
    editedSource(edit, body) !== undefined
  );
}

/**
 * The legacy rules for an edit job's commit (`checkSourceChange`), over the
 * message's stored revisions; null when the commit may proceed or the job
 * is not an edit. The commit batch rechecks what matters in SQL: the new
 * revision replaces the current one only while it is current, and the
 * citation trigger refuses citing a deleted or replaced revision.
 */
export async function refusedEdit(
  db: Kysely<TenantSchema>,
  job: r<Job>,
  body: r<CommitJob>,
): Promise<SourceChangeRejection | null> {
  const edit = editOf(job);
  if (edit === undefined) return null;
  const stored = await readSourceRevisions(db, edit);
  const check = checkSourceChange(stored, {
    revision: edit.revision,
    // `sameEdit` checked the listing exists.
    sentAt: editedSource(edit, body)!.sentAt,
  });
  return check.kind === "rejected" ? check.code : null;
}
