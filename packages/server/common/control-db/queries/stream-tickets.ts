import { sql } from "kysely";
import type { ControlDb } from "../client";
import type { AssignmentOrder } from "./assignment-sql";
import { historyHold, periodEnd } from "./history-gate";
import {
  isFencingKind,
  mayStream,
  queuePosition,
  ticketDigest,
  workerKinds,
} from "./job-streams";

type IssueInput = {
  /** The raw ticket; only its digest is written. */
  ticket: string;
  jobId: string;
  tenantId: string;
  deviceId: string;
  now: number;
  ttlMs: number;
  /** Expired tickets purged per issue, so the table stays bounded by live tickets. */
  purgeLimit: number;
};
type IssueResult =
  | { kind: "issued"; machineId: string; expiresAt: number }
  | { kind: "queued"; position: number }
  /** A history job its Space's pause or its member's own keeps from a machine (BP-04); `resetsAt` ends the period. */
  | { kind: "history_paused"; reason: "auto" | "manual"; resetsAt: number }
  /**
   * The job waits to run again after OpenAI refused it for the project's spend limit (C143): `runsAt` is when it
   * is given a machine again. Not `queued`: the wait is the job's own, not a place in the queue.
   */
  | { kind: "spend_limited"; runsAt: number }
  | {
      kind:
        | "unknown_job"
        | "job_finished"
        | "upload_lock_required"
        | "not_requesting_device"
        | "device_registration_required";
    };
type RedeemInput = {
  ticket: string;
  jobId: string;
  machineId: string;
  now: number;
};
type RedeemResult =
  { kind: "redeemed"; deviceId: string } | { kind: "invalid_ticket" };

function issueStatements(input: r<IssueInput>, order: r<AssignmentOrder>) {
  const device = sql`${input.deviceId}`;
  const purge = sql`DELETE FROM stream_tickets WHERE ticket_digest IN (
    SELECT ticket_digest FROM stream_tickets WHERE expires_at <= ${input.now}
    ORDER BY expires_at LIMIT ${input.purgeLimit})`;
  // The ticket binds the job's current machine; a job without one cannot be streamed yet.
  const insert = sql<{
    machine_id: string;
    expires_at: number;
  }>`INSERT INTO stream_tickets (ticket_digest, job_id, device_id, machine_id,
      expires_at, used_at, created_at)
    SELECT ${ticketDigest(input.ticket)}, jobs.id, devices.id, worker_machines.machine_id,
      ${input.now + input.ttlMs}, NULL, ${input.now}
    FROM jobs
    JOIN worker_machines ON worker_machines.job_id = jobs.id
      AND worker_machines.state IN ('assigned', 'running')
    JOIN devices ON devices.id = ${input.deviceId}
      AND devices.user_id = ${input.tenantId} AND devices.revoked_at IS NULL
    WHERE jobs.id = ${input.jobId} AND jobs.tenant_id = ${input.tenantId}
      AND jobs.kind IN (${workerKinds}) AND jobs.state IN ('queued', 'leased')
      AND ${mayStream("jobs", device, input.now)}
    RETURNING machine_id, expires_at`;
  const scope = sql<{
    job_state: string | null;
    job_kind: string | null;
    authorized: number;
    position: number | null;
    hold: number;
    resets_at: number;
    error_code: string | null;
    run_after: number | null;
    device_valid: number;
  }>`SELECT job.state AS job_state, job.kind AS job_kind,
      ${mayStream("job", device, input.now)} AS authorized,
      CASE WHEN job.id IS NOT NULL THEN ${queuePosition("job", order)} END AS position,
      CASE WHEN job.id IS NOT NULL THEN ${historyHold("job", input.now)} ELSE 0 END AS hold,
      CASE WHEN job.id IS NOT NULL THEN ${periodEnd(sql.ref<string | null>("job.group_id"), input.now)} END AS resets_at,
      job.error_code AS error_code, job.run_after AS run_after,
      EXISTS (SELECT 1 FROM devices WHERE id = ${input.deviceId}
        AND user_id = ${input.tenantId} AND revoked_at IS NULL) AS device_valid
    FROM (SELECT 1) AS one
    LEFT JOIN jobs AS job ON job.id = ${input.jobId}
      AND job.tenant_id = ${input.tenantId} AND job.kind IN (${workerKinds})`;
  return [purge, insert, scope] as const;
}

function refusal(
  scope: r<Record<string, unknown>> | undefined,
  now: number,
): Exclude<IssueResult, { kind: "issued" }> {
  if (scope?.device_valid !== 1)
    return { kind: "device_registration_required" };
  const state = scope.job_state;
  if (typeof state !== "string") return { kind: "unknown_job" };
  if (state !== "queued" && state !== "leased") return { kind: "job_finished" };
  if (scope.authorized !== 1)
    return {
      kind: isFencingKind(scope.job_kind)
        ? "upload_lock_required"
        : "not_requesting_device",
    };
  // Authorized and live, yet no ticket: the job has no machine yet, because its Space (or member) holds its history
  // back, or because machines are busy.
  if (scope.hold === 1 || scope.hold === 2)
    return {
      kind: "history_paused",
      reason: scope.hold === 1 ? "manual" : "auto",
      resetsAt: Number(scope.resets_at),
    };
  // A job OpenAI's spend limit put back (`deferJob`) is not given a machine before its `run_after`.
  if (
    state === "queued" &&
    scope.error_code === "spend_limited" &&
    Number(scope.run_after) > now
  )
    return { kind: "spend_limited", runsAt: Number(scope.run_after) };
  return { kind: "queued", position: Number(scope.position) };
}

export function createStreamTicketQueries(
  control: ControlDb,
  order: r<AssignmentOrder>,
) {
  return {
    /**
     * Issues a ticket bound to (job, device, machine) to a device that may
     * stream the job, or says why none can be issued yet.
     */
    issue(input: r<IssueInput>, signal: AbortSignal): Promise<IssueResult> {
      if (!Number.isSafeInteger(input.ttlMs) || input.ttlMs < 1)
        throw new RangeError("Stream ticket TTL must be a positive integer");
      return control.withWriteRetry(async () => {
        const [, inserted, scope] = await control.batch(
          issueStatements(input, order),
        );
        const row = inserted?.rows[0];
        if (row === undefined) return refusal(scope?.rows[0], input.now);
        if (typeof row.machine_id !== "string")
          throw new TypeError("Machine id must be TEXT");
        return {
          kind: "issued",
          machineId: row.machine_id,
          expiresAt: Number(row.expires_at),
        };
      }, signal);
    },
    /** One CAS write: an unused, unexpired ticket for this job and machine becomes used. */
    redeem(input: r<RedeemInput>, signal: AbortSignal): Promise<RedeemResult> {
      return control.withWriteRetry(async () => {
        const result = await control.run(
          control.db
            .updateTable("stream_tickets")
            .set({ used_at: input.now })
            .where("ticket_digest", "=", ticketDigest(input.ticket))
            .where("used_at", "is", null)
            .where("expires_at", ">", input.now)
            .where("job_id", "=", input.jobId)
            .where("machine_id", "=", input.machineId)
            .returning("device_id"),
        );
        const deviceId = result.rows[0]?.device_id;
        return typeof deviceId === "string"
          ? { kind: "redeemed", deviceId }
          : { kind: "invalid_ticket" };
      }, signal);
    },
  };
}
