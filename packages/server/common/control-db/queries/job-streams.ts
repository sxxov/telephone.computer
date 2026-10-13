import { digest } from "@server/common/platform/digest";
import { sql, type RawBuilder } from "kysely";
import type { ControlDb } from "../client";
import { kindRank, runActive, type AssignmentOrder } from "./assignment-sql";

const WORKER_KINDS = [
  "window",
  "history",
  "source_change",
  "suggest",
  "refine",
];
const FENCING_KINDS = ["window", "history", "source_change"];

type RouteInput = { ticket: string; jobId: string; now: number };
/** Where a ticket's stream goes, or why it goes nowhere yet. */
export type StreamPlacement =
  | { kind: "routable"; machineId: string; deviceId: string }
  | { kind: "queued"; position: number }
  | {
      kind:
        | "worker_starting"
        | "invalid_ticket"
        | "job_finished"
        | "upload_lock_required"
        | "not_requesting_device";
    };

function list(values: readonly string[]) {
  return sql.join(values.map((value) => sql.lit(value)));
}

export const workerKinds = list(WORKER_KINDS);

export function isFencingKind(kind: unknown): boolean {
  return typeof kind === "string" && FENCING_KINDS.includes(kind);
}

export function ticketDigest(ticket: string): string {
  return digest("stream_ticket.v1", ticket);
}

/**
 * Whether a device may stream a job: for a fencing job it holds the chat's
 * upload lock at the generation recorded in the job's payload; for `suggest`
 * and `refine` it is the device that asked for the job.
 */
export function mayStream(
  job: string,
  device: r<RawBuilder<unknown>>,
  now: number,
): RawBuilder<boolean> {
  const row = sql.ref(job);
  return sql<boolean>`CASE WHEN ${row}.kind IN (${list(FENCING_KINDS)})
    THEN EXISTS (SELECT 1 FROM upload_locks AS held
      WHERE held.tenant_id = ${row}.tenant_id AND held.chat_key = ${row}.chat_key
        AND held.device_id = ${device} AND held.expires_at > ${now}
        AND held.generation = json_extract(${row}.payload, '$.uploadLockGeneration'))
    ELSE coalesce(json_extract(${row}.payload, '$.requestingDeviceId') = ${device}, 0) END`;
}

/**
 * A queued job's place among queued worker jobs without a machine, in the
 * machine manager's assignment order (kind, priority, then age); 1 is next.
 * History jobs of runs that are not active are not ahead of anyone. Among
 * history jobs the count is by age, an upper bound: the per-tenant
 * round-robin can move a job up.
 */
export function queuePosition(
  job: string,
  order: r<AssignmentOrder>,
): RawBuilder<number> {
  const row = sql.ref(job);
  const ahead = kindRank("ahead", order);
  const own = kindRank(job, order);
  return sql<number>`(SELECT COUNT(*) + 1 FROM jobs AS ahead
    WHERE ahead.state = 'queued' AND ahead.kind IN (${workerKinds})
      AND ${runActive("ahead")}
      AND (${ahead} < ${own} OR (${ahead} = ${own}
        AND (ahead.priority < ${row}.priority OR (ahead.priority = ${row}.priority
        AND (ahead.created_at < ${row}.created_at
          OR (ahead.created_at = ${row}.created_at AND ahead.id < ${row}.id))))))
      AND NOT EXISTS (SELECT 1 FROM worker_machines AS held
        WHERE held.job_id = ahead.id AND held.state IN ('assigned', 'running')))`;
}

function routeStatement(input: r<RouteInput>, order: r<AssignmentOrder>) {
  return sql<
    Record<string, unknown>
  >`SELECT ticket.device_id, ticket.machine_id AS ticket_machine,
      job.state AS job_state, job.kind AS job_kind, job.lease_owner,
      EXISTS (SELECT 1 FROM devices WHERE devices.id = ticket.device_id
        AND devices.revoked_at IS NULL) AS device_valid,
      ${mayStream("job", sql.ref("ticket.device_id"), input.now)} AS authorized,
      machine.machine_id, machine.state AS machine_state,
      CASE WHEN machine.machine_id IS NULL THEN ${queuePosition("job", order)} END AS position
    FROM stream_tickets AS ticket
    JOIN jobs AS job ON job.id = ticket.job_id
    LEFT JOIN worker_machines AS machine ON machine.job_id = job.id
      AND machine.state IN ('assigned', 'running')
    WHERE ticket.ticket_digest = ${ticketDigest(input.ticket)}
      AND ticket.job_id = ${input.jobId} AND ticket.used_at IS NULL
      AND ticket.expires_at > ${input.now}`;
}

/** Refusals that hold whatever the job's machine is doing. */
function refusal(row: r<Record<string, unknown>>): StreamPlacement | null {
  if (row.device_valid !== 1) return { kind: "invalid_ticket" };
  if (row.job_state !== "queued" && row.job_state !== "leased")
    return { kind: "job_finished" };
  if (row.authorized !== 1)
    return {
      kind: isFencingKind(row.job_kind)
        ? "upload_lock_required"
        : "not_requesting_device",
    };
  return null;
}

function placement(
  row: r<Record<string, unknown>> | undefined,
): StreamPlacement {
  if (row === undefined) return { kind: "invalid_ticket" };
  const refused = refusal(row);
  if (refused !== null) return refused;
  if (row.machine_id === null)
    return { kind: "queued", position: Number(row.position) };
  // The ticket names the machine it was issued for; a new machine needs a new ticket.
  if (row.machine_id !== row.ticket_machine) return { kind: "invalid_ticket" };
  if (
    row.machine_state !== "running" ||
    row.job_state !== "leased" ||
    row.lease_owner !== row.machine_id ||
    typeof row.machine_id !== "string" ||
    typeof row.device_id !== "string"
  )
    return { kind: "worker_starting" };
  return {
    kind: "routable",
    machineId: row.machine_id,
    deviceId: row.device_id,
  };
}

export function createJobStreamQueries(
  control: ControlDb,
  order: r<AssignmentOrder>,
) {
  return {
    /**
     * Reads where an unspent ticket's stream goes: one read, no write. The
     * worker spends the ticket when it takes the device.
     */
    async route(input: r<RouteInput>): Promise<StreamPlacement> {
      const result = await control.run(routeStatement(input, order));
      return placement(result.rows[0]);
    },
  };
}
