import { sql } from "kysely";
import type { ControlDb } from "../client";
import {
  prepareEnqueue,
  readEnqueueResult,
  type EnqueueInput as PreparedEnqueue,
} from "./jobs";
import {
  calendarMonth,
  ensureUsage,
  exhaustedUntil,
  hasRoom,
  readRoom,
  reserve,
} from "./space-usage";
import { fundingGroup, heldGeneration } from "./windows";

type EnqueueInput = {
  /**
   * A prepared `source_change` job (without its funding group, at upload-lock
   * generation 0) or `source_delete` job; the enqueue batch checks the lock
   * and, for an edit, fills both from the rows it checks.
   */
  prepared: r<PreparedEnqueue>;
  deviceId: string;
  /** An edit's window message count: what its re-extraction reserves from the Space's quota (C134). */
  messages: number;
  now: number;
};
export type SourceChangeEnqueueResult =
  | { kind: "enqueued" | "existing"; jobId: string }
  | { kind: "upload_lock_required" }
  | { kind: "unfunded" }
  /** The funding Space has no messages left; `resetsAt` is the end of its period (C134). */
  | { kind: "quota_exhausted"; resetsAt: number }
  | { kind: "capacity_exhausted" };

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
  const month = calendarMonth(input.now);
  const [insert, existing] = prepareEnqueue(
    control,
    input.prepared,
    edit
      ? sql<boolean>`${generation} IS NOT NULL AND ${group} IS NOT NULL
        AND ${hasRoom(group, month, false)}`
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
  // A newer edit makes the message's older queued edits pointless: they are cancelled (P2-13).
  const cancel = sql`UPDATE jobs SET state = 'cancelled', updated_at = ${input.now}
    WHERE jobs.kind = 'source_change' AND jobs.state = 'queued'
      AND jobs.tenant_id = ${job.tenant_id} AND jobs.chat_key = ${job.chat_key}
      AND ${edit ? 1 : 0} = 1 AND ${generation} IS NOT NULL
      AND json_extract(jobs.payload, '$.sourceMessageId')
        = json_extract(${job.payload}, '$.sourceMessageId')
      AND json_extract(jobs.payload, '$.revisionOrder')
        < json_extract(${job.payload}, '$.revisionOrder')`;
  const scope = sql`SELECT ${generation} AS generation, ${group} AS group_id`;
  // An edit's re-extraction is paid work: the Space's period row first, so the insert's room check sees its quota,
  // and the reservation after the insert. A delete is free.
  const statements = edit
    ? [
        cancel,
        ensureUsage(
          group,
          month,
          input.now,
          sql<boolean>`${generation} IS NOT NULL`,
        ),
        readRoom(group, month, false),
        insert!,
        bind,
        existing!,
        scope,
        ...reserve({
          owner: job.id,
          kind: "job",
          group,
          month,
          history: false,
          messages: input.messages,
          now: input.now,
        }),
      ]
    : [cancel, insert!, bind, existing!, scope];
  return { statements, edit };
}

export function createSourceChangeQueries(control: ControlDb) {
  return {
    /**
     * Enqueues a source change in one batch, idempotent on its key: only for
     * the device holding the chat's upload lock. An edit job also needs the
     * chat's funding group (`unfunded` otherwise), records the lock
     * generation in its payload, and cancels the message's queued edits of
     * lower revision order.
     */
    enqueue(
      input: r<EnqueueInput>,
      signal: AbortSignal,
    ): Promise<SourceChangeEnqueueResult> {
      return control.withWriteRetry(async () => {
        const { statements, edit } = enqueueStatements(control, input);
        const results = await control.batch(statements);
        // Statement positions: an edit has the usage statements in front of the insert.
        const [room, inserted, existing, scope] = edit
          ? [results[2], results[3], results[5], results[6]]
          : [undefined, results[1], results[3], results[4]];
        const state = scope?.rows[0];
        if (typeof state?.generation !== "number")
          return { kind: "upload_lock_required" };
        if (edit && typeof state.group_id !== "string")
          return { kind: "unfunded" };
        const result = readEnqueueResult(input.prepared, [
          inserted!,
          existing!,
        ]);
        if (result.kind === "capacity_exhausted") {
          // Nothing was enqueued and no job was waiting: the Space had no messages, or the queue was full.
          const resetsAt = exhaustedUntil(room?.rows[0]);
          return resetsAt === null
            ? result
            : { kind: "quota_exhausted", resetsAt };
        }
        return {
          kind: result.kind === "enqueued" ? "enqueued" : "existing",
          jobId: result.jobId,
        };
      }, signal);
    },
  };
}
