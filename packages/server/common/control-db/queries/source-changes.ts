import { sql } from "kysely";
import type { ControlDb } from "../client";
import {
  prepareEnqueue,
  readEnqueueResult,
  type EnqueueInput as PreparedEnqueue,
} from "./jobs";
import { fundingGroup, heldGeneration } from "./windows";

type EnqueueInput = {
  /**
   * A prepared `source_change` job (without its funding group, at upload-lock
   * generation 0) or `source_delete` job; the enqueue batch checks the lock
   * and, for an edit, fills both from the rows it checks.
   */
  prepared: r<PreparedEnqueue>;
  deviceId: string;
  now: number;
};
export type SourceChangeEnqueueResult =
  | { kind: "enqueued" | "existing"; jobId: string }
  | { kind: "upload_lock_required" | "not_entitled" | "capacity_exhausted" };

function enqueueStatements(control: ControlDb, input: r<EnqueueInput>) {
  const { job } = input.prepared;
  if (
    (job.kind !== "source_change" && job.kind !== "source_delete") ||
    job.tenant_id === null ||
    job.chat_key === null
  )
    throw new TypeError(
      "A source change enqueue needs a source job for one chat",
    );
  const generation = heldGeneration(
    job.tenant_id,
    job.chat_key,
    input.deviceId,
    input.now,
  );
  // A delete needs no funding: it only invalidates (C06). An edit's re-extraction is paid (C46).
  const edit = job.kind === "source_change";
  const group = edit
    ? fundingGroup(job.tenant_id, job.chat_key)
    : sql<string | null>`NULL`;
  const [insert, existing] = prepareEnqueue(
    control,
    input.prepared,
    edit
      ? sql<boolean>`${generation} IS NOT NULL AND ${group} IS NOT NULL`
      : sql<boolean>`${generation} IS NOT NULL`,
  );
  // As for windows: the same batch funds the new edit job and records the holder's lock generation.
  const bind = sql`UPDATE jobs SET group_id = coalesce(jobs.group_id, ${group}),
      payload = json_set(jobs.payload, '$.uploadLockGeneration', ${generation}),
      updated_at = ${input.now}
    WHERE jobs.idempotency_key = ${job.idempotency_key}
      AND jobs.kind = 'source_change' AND jobs.state IN ('queued', 'leased')
      AND ${generation} IS NOT NULL AND ${group} IS NOT NULL
      AND (jobs.group_id IS NULL
        OR json_extract(jobs.payload, '$.uploadLockGeneration') < ${generation})`;
  const scope = sql`SELECT ${generation} AS generation, ${group} AS group_id`;
  return { statements: [insert!, bind, existing!, scope] as const, edit };
}

export function createSourceChangeQueries(control: ControlDb) {
  return {
    /**
     * Enqueues a source change in one batch, idempotent on its key: only for
     * the device holding the chat's upload lock; an edit also needs the
     * chat's funding group, and records the lock generation in its payload.
     */
    enqueue(
      input: r<EnqueueInput>,
      signal: AbortSignal,
    ): Promise<SourceChangeEnqueueResult> {
      return control.withWriteRetry(async () => {
        const { statements, edit } = enqueueStatements(control, input);
        const [inserted, , existing, scope] = await control.batch(statements);
        const state = scope?.rows[0];
        if (typeof state?.generation !== "number")
          return { kind: "upload_lock_required" };
        if (edit && typeof state.group_id !== "string")
          return { kind: "not_entitled" };
        const result = readEnqueueResult(input.prepared, [
          inserted!,
          existing!,
        ]);
        if (result.kind === "capacity_exhausted") return result;
        return {
          kind: result.kind === "enqueued" ? "enqueued" : "existing",
          jobId: result.jobId,
        };
      }, signal);
    },
  };
}
