import type {
  CommitJob,
  SourceChangeRejection,
} from "@common/contracts/http/internal/commit";
import type { Job } from "@server/common/control-db/queries/jobs";
import { SourceChangePayload } from "@server/common/jobs/kinds";
import type { CommitPlanInput } from "@server/common/memory/commit-plan";
import { checkSourceEdit } from "@server/common/memory/source-change";
import { readSourceRevisions } from "@server/common/tenant-db/queries/source-changes";
import type { TenantSchema } from "@server/common/tenant-db/schema";
import type { Kysely } from "kysely";

/** A `source_change` job's edit: its stored payload, validated when it was enqueued. */
function editOf(job: r<Job>): SourceChangePayload | undefined {
  if (job.kind !== "source_change") return undefined;
  // The payload was validated at enqueue; this re-reads the stored JSON column.
  return SourceChangePayload.assert(JSON.parse(job.payload));
}

/** The edit an edit job's commit makes current (P2-13); undefined for other kinds. */
export function commitEdit(job: r<Job>): CommitPlanInput["edit"] {
  const edit = editOf(job);
  return edit === undefined
    ? undefined
    : {
        sourceMessageId: edit.sourceMessageId,
        revision: edit.revision,
        revisionOrder: edit.revisionOrder,
        digest: edit.digest,
      };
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
 * The edit rules for an edit job's commit (`checkSourceEdit`), over the
 * message's stored revisions; null when the commit may proceed or the job
 * is not an edit. An edit older than the current revision is
 * `stale_revision`, so a late older edit never becomes current (P2-13). The
 * commit batch rechecks what matters in SQL: the revision is recorded only
 * while no revision of equal or higher order is stored, and the citation
 * trigger refuses citing a deleted or older revision.
 */
export async function refusedEdit(
  db: Kysely<TenantSchema>,
  job: r<Job>,
  body: r<CommitJob>,
): Promise<SourceChangeRejection | null> {
  const edit = editOf(job);
  if (edit === undefined) return null;
  const stored = await readSourceRevisions(db, edit);
  const check = checkSourceEdit(stored, {
    revision: edit.revision,
    revisionOrder: edit.revisionOrder,
    // `sameEdit` checked the listing exists.
    sentAt: editedSource(edit, body)!.sentAt,
  });
  return check.kind === "rejected" ? check.code : null;
}
