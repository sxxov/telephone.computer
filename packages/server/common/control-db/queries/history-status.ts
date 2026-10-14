import { sql, type CompiledQuery, type RawBuilder } from "kysely";
import type { ControlDb } from "../client";
import { historyRunOf, type AssignmentOrder } from "./assignment-sql";
import { queuePosition } from "./job-streams";

type RunState = "active" | "paused" | "cancelled" | "done";
type StatusInput = {
  tenantId: string;
  chatKey: string;
  /** Only runs older than this one (ids are UUIDv7, so they sort by age). */
  before?: string;
  limit: number;
};
type RunStatus = {
  runId: string;
  state: RunState;
  windowsTotal: number;
  windowsCommitted: number;
  coverage: {
    discovered: number;
    fetched: number;
    processed: number;
    failed: number;
    unavailable: number;
  };
  costMicros: number;
  costKnown: boolean;
  nextJob: { jobId: string; queuePosition: number | null } | null;
};
type RawColumn = RawBuilder<unknown>;
type WindowRef = {
  fromSeq: number;
  throughSeq: number;
  messageCount: number;
  digest: string;
};

/** The run's jobs, through the expression index on their payload. */
function runJobs(alias: string, run: string) {
  return sql`${sql.ref(`${alias}.kind`)} = 'history'
    AND ${historyRunOf(alias)} = ${sql.ref(run)}`;
}

function statusStatement(input: r<StatusInput>, order: r<AssignmentOrder>) {
  const failed = sql<number>`(SELECT coalesce(SUM(w.message_count), 0)
    FROM jobs AS job JOIN history_run_windows AS w ON w.history_run_id = run.id
      AND w.state = 'pending'
      AND w.window_index BETWEEN json_extract(job.payload, '$.fromWindow')
        AND json_extract(job.payload, '$.throughWindow')
    WHERE ${runJobs("job", "run.id")} AND job.state = 'failed_final')`;
  // A call whose usage is unknown may have been billed: its reserved cost counts (ai-provider.md).
  const spent = (column: RawColumn) => sql<number>`(SELECT ${column}
    FROM jobs AS job JOIN usage_ledger AS spent ON spent.job_id = job.id
    WHERE ${runJobs("job", "run.id")})`;
  const upcoming = sql<string | null>`(SELECT job.id FROM jobs AS job
    WHERE ${runJobs("job", "run.id")} AND job.state IN ('queued', 'leased')
    ORDER BY json_extract(job.payload, '$.fromWindow') LIMIT 1)`;
  return sql<Record<string, unknown>>`SELECT run.id, run.state,
      run.windows_total, run.windows_committed, run.discovered_messages,
      run.fetched_messages, run.processed_messages, run.unavailable_messages,
      ${failed} AS failed,
      ${spent(sql`coalesce(SUM(spent.cost_micros + CASE WHEN spent.usage_known = 0
        THEN spent.reserved_cost_micros ELSE 0 END), 0)`)} AS cost_micros,
      ${spent(sql`coalesce(MIN(spent.usage_known), 1)`)} AS cost_known,
      next_job.id AS next_job_id,
      CASE WHEN next_job.state = 'queued' AND NOT EXISTS (
        SELECT 1 FROM worker_machines AS held WHERE held.job_id = next_job.id
          AND held.state IN ('assigned', 'running'))
        THEN ${queuePosition("next_job", order)} END AS queue_position
    FROM history_runs AS run
    LEFT JOIN jobs AS next_job ON next_job.id = ${upcoming}
    WHERE run.tenant_id = ${input.tenantId} AND run.chat_key = ${input.chatKey}
      ${input.before === undefined ? sql`` : sql`AND run.id < ${input.before}`}
    ORDER BY run.id DESC LIMIT ${input.limit + 1}`;
}

function runStatus(row: r<Record<string, unknown>>): RunStatus {
  // libSQL erases result types; the statement returns these TEXT and INTEGER columns.
  const count = (key: string) => Number(row[key] ?? 0);
  return {
    runId: row.id as string,
    state: row.state as RunState,
    windowsTotal: count("windows_total"),
    windowsCommitted: count("windows_committed"),
    coverage: {
      discovered: count("discovered_messages"),
      fetched: count("fetched_messages"),
      processed: count("processed_messages"),
      failed: count("failed"),
      unavailable: count("unavailable_messages"),
    },
    costMicros: count("cost_micros"),
    costKnown: count("cost_known") === 1,
    nextJob:
      typeof row.next_job_id === "string"
        ? {
            jobId: row.next_job_id,
            queuePosition:
              row.queue_position === null ? null : count("queue_position"),
          }
        : null,
  };
}

/**
 * The window's outcome in the job's control batch: the run counts it once
 * (a replayed commit finds it no longer pending), and the run is done when
 * no window is left pending.
 */
export function historyWindowDone(
  control: ControlDb,
  input: r<{
    runId: string;
    windowIndex: number;
    outcome: "committed" | "unavailable";
    now: number;
  }>,
): CompiledQuery[] {
  const pending = (column: RawColumn) => sql<number>`(SELECT ${column}
    FROM history_run_windows WHERE history_run_id = ${input.runId}
      AND window_index = ${input.windowIndex} AND state = 'pending')`;
  const committed = input.outcome === "committed";
  const count = pending(sql`COUNT(*)`);
  const messages = pending(sql`coalesce(SUM(message_count), 0)`);
  const counters = sql`UPDATE history_runs SET
      windows_committed = windows_committed + ${committed ? count : sql`0`},
      processed_messages = processed_messages + ${committed ? messages : sql`0`},
      unavailable_messages = unavailable_messages + ${committed ? sql`0` : messages},
      updated_at = ${input.now}
    WHERE id = ${input.runId}`;
  const window = control.db
    .updateTable("history_run_windows")
    .set({ state: input.outcome })
    .where("history_run_id", "=", input.runId)
    .where("window_index", "=", input.windowIndex)
    .where("state", "=", "pending");
  const done = sql`UPDATE history_runs SET state = 'done', updated_at = ${input.now}
    WHERE id = ${input.runId} AND state IN ('active', 'paused')
      AND NOT EXISTS (SELECT 1 FROM history_run_windows
        WHERE history_run_id = ${input.runId} AND state = 'pending')`;
  return [
    counters.compile(control.db),
    window.compile(),
    done.compile(control.db),
  ];
}

export function createHistoryStatusQueries(
  control: ControlDb,
  order: r<AssignmentOrder>,
) {
  return {
    /** One page of a chat's runs, newest first, and whether older runs remain. */
    async status(input: r<StatusInput>) {
      const rows = (await control.run(statusStatement(input, order))).rows;
      const runs = rows.slice(0, input.limit).map(runStatus);
      return {
        runs,
        ...(rows.length > input.limit ? { next: runs.at(-1)!.runId } : {}),
      };
    },
    /** A history job's windows, in order: what its worker asks the device for. */
    windows(runId: string, fromWindow: number, throughWindow: number) {
      return control.db
        .selectFrom("history_run_windows")
        .select([
          "window_index",
          "from_seq",
          "through_seq",
          "message_count",
          "digest",
        ])
        .where("history_run_id", "=", runId)
        .where("window_index", ">=", fromWindow)
        .where("window_index", "<=", throughWindow)
        .orderBy("window_index")
        .execute();
    },
    /** The index of the job's window a commit names, or null when it names none of them. */
    async windowIndex(
      runId: string,
      range: r<{ fromWindow: number; throughWindow: number }>,
      window: r<WindowRef>,
    ): Promise<number | null> {
      const row = await control.db
        .selectFrom("history_run_windows")
        .select("window_index")
        .where("history_run_id", "=", runId)
        .where("window_index", ">=", range.fromWindow)
        .where("window_index", "<=", range.throughWindow)
        .where("from_seq", "=", window.fromSeq)
        .where("through_seq", "=", window.throughSeq)
        .where("message_count", "=", window.messageCount)
        .where("digest", "=", window.digest)
        .executeTakeFirst();
      return row?.window_index ?? null;
    },
  };
}
