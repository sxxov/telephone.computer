import { sql, type RawBuilder } from "kysely";
import type { ControlDb } from "../client";
import { CONTROL_INSERT_MAX_ROWS } from "../limits";
import { historyRunOf } from "./assignment-sql";
import type { EnqueueInput } from "./jobs-types";
import { memberPaused } from "./history-gate";
import {
  calendarMonth,
  ensureUsage,
  hasRoom,
  readHistoryRoom,
  reserve,
  type UsagePeriod,
} from "./space-usage";
import { fundingGroup, heldGeneration } from "./windows";

type PlannedWindow = {
  fromSeq: number;
  throughSeq: number;
  messageCount: number;
  digest: string;
};
type StartInput = {
  /** The id a new run gets (UUIDv7); unused when the plan already has a run. */
  runId: string;
  tenantId: string;
  chatKey: string;
  deviceId: string;
  /** Digest of the window list: the same plan posted again finds the same run. */
  planDigest: string;
  discovered: number;
  fetched: number;
  /** Fetched messages another device already uploaded: processed from the start (M3b). */
  committed?: number;
  windows: readonly r<PlannedWindow>[];
  /**
   * The new run's `history` jobs, prepared with upload-lock generation 0 and
   * no funding group; the batch fills both from the rows it checks.
   */
  jobs: readonly r<EnqueueInput["job"]>[];
  maxQueuedJobs: number;
  /**
   * Queue room a start leaves to everything but history (live windows,
   * source changes, suggestions, control jobs), so history never makes them
   * answer `capacity_exhausted`.
   */
  liveQueueReserve: number;
  now: number;
};
type RunJob = { jobId: string; fromWindow: number; throughWindow: number };
export type StartRunResult =
  | { kind: "created" | "existing"; runId: string; jobs: RunJob[] }
  | { kind: "upload_lock_required" | "not_entitled" | "capacity_exhausted" }
  /** The funding Space has no import gift or monthly messages left; `resetsAt` is the end of its period (C134). */
  | { kind: "quota_exhausted"; resetsAt: number }
  /** The Space's history paused itself, or the member paused their own (BP-04); `resetsAt` is the end of the period. */
  | { kind: "history_paused"; reason: "auto" | "manual"; resetsAt: number };
type Action = "pause" | "resume" | "cancel";
type RunState = "active" | "paused" | "cancelled" | "done";
export type ControlRunResult =
  { kind: "updated" | "run_ended"; state: RunState } | { kind: "not_found" };

function pages<T>(rows: readonly T[]): T[][] {
  const result: T[][] = [];
  for (let start = 0; start < rows.length; start += CONTROL_INSERT_MAX_ROWS)
    result.push(rows.slice(start, start + CONTROL_INSERT_MAX_ROWS));
  return result;
}

/** The plan's live run (not cancelled), if one exists. */
function planRun(input: r<StartInput>) {
  return sql<string | null>`(SELECT id FROM history_runs
    WHERE tenant_id = ${input.tenantId} AND chat_key = ${input.chatKey}
      AND plan_digest = ${input.planDigest} AND state <> 'cancelled')`;
}

/** The run was inserted by this batch. */
function inserted(runId: string) {
  return sql<boolean>`EXISTS (SELECT 1 FROM history_runs WHERE id = ${runId})`;
}

function insertRun(
  input: r<StartInput>,
  generation: r<RawBuilder<number | null>>,
  group: r<RawBuilder<string | null>>,
  month: r<UsagePeriod>,
) {
  // All of the run's jobs fit history's share of the queue, or nothing is created (target §4.5).
  // A leased history job counts too: a yield or a crash puts it back in the queue.
  return sql`INSERT INTO history_runs (id, tenant_id, chat_key, state,
      windows_total, windows_committed, created_at, updated_at, plan_digest,
      discovered_messages, fetched_messages, processed_messages)
    SELECT ${input.runId}, ${input.tenantId}, ${input.chatKey}, 'active',
      ${input.windows.length}, 0, ${input.now}, ${input.now}, ${input.planDigest},
      ${input.discovered}, ${input.fetched}, ${input.committed ?? 0}
    WHERE ${generation} IS NOT NULL AND ${group} IS NOT NULL
      AND ${planRun(input)} IS NULL AND ${hasRoom(group, month, true)}
      AND NOT ${memberPaused(group, input.tenantId)}
      AND (SELECT COUNT(*) FROM jobs WHERE state = 'queued'
          OR (state = 'leased' AND kind = 'history')) + ${input.jobs.length}
        <= ${input.maxQueuedJobs - input.liveQueueReserve}
    RETURNING id`;
}

function insertWindows(input: r<StartInput>) {
  const rows = input.windows.map((window, index) => ({ window, index }));
  return pages(rows).map(
    (page) => sql`INSERT INTO history_run_windows (history_run_id,
        window_index, from_seq, through_seq, message_count, digest)
      SELECT ${input.runId}, column1, column2, column3, column4, column5
      FROM (VALUES ${sql.join(
        page.map(
          ({ window, index }) =>
            sql`(${index}, ${window.fromSeq}, ${window.throughSeq},
              ${window.messageCount}, ${window.digest})`,
        ),
      )})
      WHERE ${inserted(input.runId)}`,
  );
}

function insertJobs(
  input: r<StartInput>,
  generation: r<RawBuilder<number | null>>,
  group: r<RawBuilder<string | null>>,
) {
  return pages(input.jobs).map(
    (page) => sql`INSERT INTO jobs (id, kind, tenant_id, chat_key, group_id,
        idempotency_key, priority, max_attempts, run_after, payload,
        created_at, updated_at)
      SELECT column1, column2, column3, column4, ${group}, column5, column6,
        column7, column8,
        json_set(column9, '$.uploadLockGeneration', ${generation}),
        column10, column11
      FROM (VALUES ${sql.join(
        page.map(
          (job) =>
            sql`(${job.id}, ${job.kind}, ${job.tenant_id}, ${job.chat_key},
              ${job.idempotency_key}, ${job.priority}, ${job.max_attempts},
              ${job.run_after}, ${job.payload}, ${job.created_at}, ${job.updated_at})`,
        ),
      )})
      WHERE ${inserted(input.runId)}`,
  );
}

/**
 * A plan posted again under a newer upload-lock generation moves the run's
 * unfinished jobs to it, so the device holding the lock now can stream them.
 */
function rebind(
  input: r<StartInput>,
  generation: r<RawBuilder<number | null>>,
  group: r<RawBuilder<string | null>>,
) {
  return sql`UPDATE jobs SET group_id = coalesce(group_id, ${group}),
      payload = json_set(payload, '$.uploadLockGeneration', ${generation}),
      updated_at = ${input.now}
    WHERE kind = 'history' AND ${historyRunOf("jobs")} = ${planRun(input)}
      AND state IN ('queued', 'leased')
      AND ${generation} IS NOT NULL AND ${group} IS NOT NULL
      AND json_extract(payload, '$.uploadLockGeneration') < ${generation}`;
}

function startStatements(input: r<StartInput>) {
  const generation = heldGeneration(
    input.tenantId,
    input.chatKey,
    input.deviceId,
    input.now,
  );
  const group = fundingGroup(input.tenantId, input.chatKey);
  const month = calendarMonth(input.now);
  const scope = sql`SELECT ${generation} AS generation, ${group} AS group_id,
    ${planRun(input)} AS existing`;
  const jobs = sql`SELECT id, json_extract(payload, '$.fromWindow') AS from_window,
      json_extract(payload, '$.throughWindow') AS through_window
    FROM jobs WHERE kind = 'history'
      AND ${historyRunOf("jobs")} = coalesce(${planRun(input)}, ${input.runId})
    ORDER BY from_window`;
  // The Space's period row first, so the insert's room check sees its quota. The whole run reserves what is left of
  // the gift and the quota, up to its messages, once its rows exist; each committed window settles its own.
  return [
    ensureUsage(
      group,
      month,
      input.now,
      sql<boolean>`${generation} IS NOT NULL`,
    ),
    scope,
    readHistoryRoom(group, month, input.tenantId),
    insertRun(input, generation, group, month),
    ...insertWindows(input),
    ...insertJobs(input, generation, group),
    rebind(input, generation, group),
    ...reserve({
      owner: input.runId,
      kind: "run",
      group,
      month,
      history: true,
      messages: input.windows.reduce(
        (sum, window) => sum + window.messageCount,
        0,
      ),
      now: input.now,
    }),
    jobs,
  ];
}

function runJobs(rows: r<readonly Record<string, unknown>[]>): RunJob[] {
  // libSQL batch erases result types; this statement returns an id and two integers.
  return rows.map((row) => ({
    jobId: row.id as string,
    fromWindow: Number(row.from_window),
    throughWindow: Number(row.through_window),
  }));
}

/**
 * Why a start created nothing, from `readHistoryRoom`'s row: the Space has neither gift nor quota left, the member
 * paused their own history, history spent its allowance, or (none of these) the queue had no room.
 */
function refusal(row: r<Record<string, unknown>> | undefined): StartRunResult {
  if (row === undefined || row.ends_at === null)
    return { kind: "capacity_exhausted" };
  // libSQL batch erases result types; `readHistoryRoom` returns these integer columns.
  const resetsAt = Number(row.ends_at);
  if (Number(row.quota_left) <= 0 && Number(row.gift_left) <= 0)
    return { kind: "quota_exhausted", resetsAt };
  if (Number(row.paused) === 1)
    return { kind: "history_paused", reason: "manual", resetsAt };
  if (Number(row.room) <= 0)
    return { kind: "history_paused", reason: "auto", resetsAt };
  return { kind: "capacity_exhausted" };
}

/** The run, its windows and its jobs in one batch: everything or nothing. */
async function startRun(
  control: ControlDb,
  input: r<StartInput>,
  signal: AbortSignal,
): Promise<StartRunResult> {
  if (input.jobs.length === 0 || input.windows.length === 0)
    throw new RangeError("A history run needs windows and jobs");
  return control.withWriteRetry(async () => {
    const results = await control.batch(startStatements(input));
    const scope = results[1]?.rows[0];
    const jobs = runJobs(results.at(-1)?.rows ?? []);
    if (typeof scope?.group_id !== "string") return { kind: "not_entitled" };
    if (typeof scope.generation !== "number")
      return { kind: "upload_lock_required" };
    if (typeof scope.existing === "string")
      return { kind: "existing", runId: scope.existing, jobs };
    // Nothing was created: the Space had no messages left, history was paused, or the queue had no room.
    if ((results[3]?.rows.length ?? 0) === 0)
      return refusal(results[2]?.rows[0]);
    return { kind: "created", runId: input.runId, jobs };
  }, signal);
}

const TRANSITIONS: Readonly<
  Record<Action, { from: readonly RunState[]; to: RunState }>
> = {
  pause: { from: ["active"], to: "paused" },
  resume: { from: ["paused"], to: "active" },
  cancel: { from: ["active", "paused"], to: "cancelled" },
};

/**
 * Pause, resume or cancel one of the tenant's runs. Cancel also cancels the
 * run's queued jobs in the same batch; a leased job yields after its window.
 */
async function controlRun(
  control: ControlDb,
  input: r<{ tenantId: string; runId: string; action: Action; now: number }>,
  signal: AbortSignal,
): Promise<ControlRunResult> {
  const transition = TRANSITIONS[input.action];
  const change = control.db
    .updateTable("history_runs")
    .set({ state: transition.to, updated_at: input.now })
    .where("id", "=", input.runId)
    .where("tenant_id", "=", input.tenantId)
    .where("state", "in", transition.from);
  const cancelJobs = sql`UPDATE jobs SET state = 'cancelled', updated_at = ${input.now}
    WHERE kind = 'history' AND ${historyRunOf("jobs")} = ${input.runId}
      AND state = 'queued' AND tenant_id = ${input.tenantId}
      AND EXISTS (SELECT 1 FROM history_runs WHERE id = ${input.runId}
        AND state = 'cancelled')`;
  const read = control.db
    .selectFrom("history_runs")
    .select("state")
    .where("id", "=", input.runId)
    .where("tenant_id", "=", input.tenantId);
  return control.withWriteRetry(async () => {
    const results = await control.batch([
      change,
      ...(input.action === "cancel" ? [cancelJobs] : []),
      read,
    ]);
    // libSQL batch erases result types; the read returns the run's state column.
    const state = results.at(-1)?.rows[0]?.state as RunState | undefined;
    if (state === undefined) return { kind: "not_found" };
    return { kind: state === transition.to ? "updated" : "run_ended", state };
  }, signal);
}

export function createHistoryRunQueries(control: ControlDb) {
  return {
    /**
     * Starts a device-planned run for the device holding the chat's upload
     * lock: the run, its windows and its jobs, funded by the chat's funding
     * group (C48). The same plan posted again returns its run.
     */
    start: (input: r<StartInput>, signal: AbortSignal) =>
      startRun(control, input, signal),
    control: (
      input: r<{
        tenantId: string;
        runId: string;
        action: Action;
        now: number;
      }>,
      signal: AbortSignal,
    ) => controlRun(control, input, signal),
  };
}
