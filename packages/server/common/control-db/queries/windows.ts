import { sql } from "kysely";
import type { ControlDb } from "../client";
import {
  prepareEnqueue,
  readEnqueueResult,
  type EnqueueInput as PreparedEnqueue,
} from "./jobs";
import {
  createRememberQueries,
  markRememberProcessing,
  rememberRequestOpen,
} from "./remember-requests";
import {
  calendarMonth,
  ensureUsage,
  exhaustedUntil,
  hasRoom,
  readRoom,
  reserve,
} from "./space-usage";

type EnqueueInput = {
  /**
   * A prepared `window` job without its funding group and with upload-lock
   * generation 0; the enqueue batch fills both from the rows it checks.
   */
  prepared: r<PreparedEnqueue>;
  deviceId: string;
  /** The window's message count: what the Space's quota reserves for it (C134). */
  messages: number;
  now: number;
  /**
   * The remember request the window carries (P3-18): the job is enqueued only while the owner's
   * request for this chat is open and unexpired, and the request moves to `processing` under it.
   */
  remember?: { requestId: string; expiresBefore: number };
};
export type WindowEnqueueResult =
  | { kind: "enqueued" | "existing"; jobId: string }
  | {
      kind:
        | "upload_lock_required"
        | "not_entitled"
        | "capacity_exhausted"
        | "remember_unavailable";
    }
  /** The funding Space has no messages left; `resetsAt` is the end of its period (C134). */
  | { kind: "quota_exhausted"; resetsAt: number };

/** The generation of the chat's upload lock while this device holds it. */
export function heldGeneration(
  tenantId: string,
  chatKey: string,
  deviceId: string,
  now: number,
) {
  return sql<number | null>`(SELECT generation FROM upload_locks
    WHERE tenant_id = ${tenantId} AND chat_key = ${chatKey}
      AND device_id = ${deviceId} AND expires_at > ${now})`;
}

/**
 * The funding group (C48): of the active, entitled groups the owner belongs to
 * and has assigned the chat to (directly or by Select All), the one with the
 * oldest assignment.
 */
export function fundingGroup(tenantId: string, chatKey: string) {
  return sql<string | null>`(SELECT assignment.group_id
    FROM group_assignments AS assignment
    JOIN groups ON groups.id = assignment.group_id AND groups.status = 'active'
    WHERE assignment.owner_tenant_id = ${tenantId}
      AND (assignment.mode = 'select_all' OR assignment.chat_key = ${chatKey})
      AND EXISTS (SELECT 1 FROM entitlements
        WHERE entitlements.group_id = groups.id AND entitlements.active = 1)
      AND EXISTS (SELECT 1 FROM group_members
        WHERE group_members.group_id = groups.id
          AND group_members.tenant_id = ${tenantId})
    ORDER BY assignment.created_at, assignment.id LIMIT 1)`;
}

function enqueueStatements(control: ControlDb, input: r<EnqueueInput>) {
  const { job } = input.prepared;
  if (job.kind !== "window" || job.tenant_id === null || job.chat_key === null)
    throw new TypeError("A window enqueue needs a window job for one chat");
  const generation = heldGeneration(
    job.tenant_id,
    job.chat_key,
    input.deviceId,
    input.now,
  );
  const group = fundingGroup(job.tenant_id, job.chat_key);
  const remember =
    input.remember === undefined
      ? undefined
      : rememberRequestOpen({
          ...input.remember,
          userId: job.tenant_id,
          chatKey: job.chat_key,
        });
  const month = calendarMonth(input.now);
  const [insert, existing] = prepareEnqueue(
    control,
    input.prepared,
    sql<boolean>`${generation} IS NOT NULL AND ${group} IS NOT NULL AND ${remember ?? sql<boolean>`1`}
      AND ${hasRoom(group, month, false)}`,
  );
  // Same transaction as the insert, so no reader sees the new job unfunded or at
  // generation 0. A job already enqueued for this window by an older lock
  // generation moves to the holder's, so the holder can stream it; its
  // funding group stays (C48: the first requesting group funds the job).
  const bind = sql`UPDATE jobs SET group_id = coalesce(jobs.group_id, ${group}),
      payload = json_set(jobs.payload, '$.uploadLockGeneration', ${generation}),
      updated_at = ${input.now}
    WHERE jobs.idempotency_key = ${job.idempotency_key}
      AND jobs.state IN ('queued', 'leased')
      AND ${generation} IS NOT NULL AND ${group} IS NOT NULL
      AND (jobs.group_id IS NULL
        OR json_extract(jobs.payload, '$.uploadLockGeneration') < ${generation})`;
  const scope = sql`SELECT ${generation} AS generation, ${group} AS group_id,
    ${remember ?? sql<boolean>`1`} AS remember_open`;
  const processing =
    input.remember === undefined
      ? sql`SELECT 1`
      : markRememberProcessing({
          requestId: input.remember.requestId,
          idempotencyKey: job.idempotency_key,
        });
  // The Space's period row first, so the insert's room check sees its quota; the reservation after the insert.
  return [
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
    processing,
    ...reserve({
      owner: job.id,
      kind: "job",
      group,
      month,
      history: false,
      messages: input.messages,
      now: input.now,
    }),
  ] as const;
}

export function createWindowQueries(control: ControlDb) {
  const remember = createRememberQueries(control);
  return {
    /** The open request a window carries, or null (P3-18). */
    openRemember(input: Parameters<typeof remember.open>[0]) {
      return remember.open(input);
    },
    /**
     * Whether the device holds the chat's upload lock now, and whether the
     * owner's tenant DB is provisioned (before that it holds no source
     * messages): one read for the source status route (M3b).
     */
    async statusScope(
      input: r<{
        tenantId: string;
        chatKey: string;
        deviceId: string;
        now: number;
      }>,
    ) {
      const { rows } = await sql<{
        generation: number | null;
        ready: number;
      }>`SELECT ${heldGeneration(input.tenantId, input.chatKey, input.deviceId, input.now)} AS generation,
        EXISTS (SELECT 1 FROM tenants
          WHERE user_id = ${input.tenantId} AND state = 'ready') AS ready`.execute(
        control.db,
      );
      const row = rows[0];
      return {
        holder: typeof row?.generation === "number",
        tenantReady: Boolean(row?.ready),
      };
    },
    /**
     * Enqueues a live window job in one batch, idempotent on its key: only for
     * the device holding the chat's upload lock, funded by the chat's funding
     * group, and recording the lock generation in its payload.
     */
    enqueue(
      input: r<EnqueueInput>,
      signal: AbortSignal,
    ): Promise<WindowEnqueueResult> {
      return control.withWriteRetry(async () => {
        const [, room, inserted, , existing, scope] = await control.batch(
          enqueueStatements(control, input),
        );
        const state = scope?.rows[0];
        if (input.remember !== undefined && !state?.remember_open)
          return { kind: "remember_unavailable" };
        if (typeof state?.group_id !== "string")
          return { kind: "not_entitled" };
        if (typeof state.generation !== "number")
          return { kind: "upload_lock_required" };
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
