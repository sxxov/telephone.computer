import { sql } from "kysely";
import type { ControlDb } from "../client";
import { historyRunIn, requeuedState } from "./assignment-sql";
import { historyOpen } from "./history-gate";
import { liveLease, runLeaseBatch } from "./jobs-lease";
import type {
  CheckpointInput,
  CompleteInput,
  DeferInput,
  FailInput,
  HeartbeatInput,
  Job,
  LeaseRef,
  LeaseResult,
  ReleaseInput,
} from "./jobs-types";

export async function heartbeatJob(
  control: ControlDb,
  input: r<HeartbeatInput>,
): Promise<{ kind: "ok" | "yield" | "lost" }> {
  const update = control.db
    .updateTable("jobs")
    .set({
      lease_expires_at: input.now + input.leaseMs,
      updated_at: input.now,
    })
    .where(liveLease(input))
    // A history job yields when a live window of its chat waits, its run was paused or cancelled, or its Space
    // or member closed history (BP-04): it ends after its current window.
    .returning(
      sql<number>`CASE WHEN kind = 'history' AND (
      EXISTS (SELECT 1 FROM jobs AS waiting WHERE waiting.state = 'queued'
        AND waiting.kind = 'window' AND waiting.tenant_id = jobs.tenant_id
        AND waiting.chat_key = jobs.chat_key)
      OR ${historyRunIn("jobs", ["paused", "cancelled"])}
      OR NOT ${historyOpen("jobs", input.now)}) THEN 1 ELSE 0 END`.as(
        "should_yield",
      ),
    );
  const result = await runLeaseBatch(control, input, input.effects, update);
  if (result.kind === "lost") return result;
  return { kind: result.rows[0]?.should_yield === 1 ? "yield" : "ok" };
}

export async function checkpointJob(
  control: ControlDb,
  input: r<CheckpointInput>,
): Promise<LeaseResult> {
  const update = control.db
    .updateTable("jobs")
    .set({
      progress: input.progress,
      updated_at: input.now,
    })
    .where(liveLease(input));
  const result = await runLeaseBatch(control, input, input.effects, update);
  return { kind: result.kind };
}

export async function completeJob(
  control: ControlDb,
  input: r<CompleteInput>,
): Promise<LeaseResult> {
  const update = control.db
    .updateTable("jobs")
    .set({
      state: "succeeded",
      result_summary: input.resultSummary,
      lease_owner: null,
      lease_expires_at: null,
      updated_at: input.now,
    })
    .where(liveLease(input));
  const result = await runLeaseBatch(control, input, input.effects, update);
  return { kind: result.kind };
}

export async function failJob(
  control: ControlDb,
  input: r<FailInput>,
): Promise<LeaseResult> {
  const final = sql<boolean>`NOT ${input.retryable ? 1 : 0} OR attempt >= max_attempts`;
  const update = control.db
    .updateTable("jobs")
    .set({
      state: sql<
        Job["state"]
      >`CASE WHEN ${final} THEN 'failed_final' ELSE ${requeuedState("jobs")} END`,
      error_code: input.errorCode,
      run_after: input.runAfter,
      lease_owner: null,
      lease_expires_at: null,
      updated_at: input.now,
    })
    .where(liveLease(input));
  const result = await runLeaseBatch(control, input, input.effects, update);
  return { kind: result.kind };
}

/**
 * Returns a leased job to the queue with its claim's attempt given back, to
 * run after `retryAfterMs`: a control job that yields or waits, or a worker
 * job whose tenant waits for its migration (a history job of a cancelled run
 * is cancelled instead).
 */
export async function releaseJob(
  control: ControlDb,
  input: r<ReleaseInput>,
): Promise<LeaseResult> {
  const update = control.db
    .updateTable("jobs")
    .set({
      state: sql<Job["state"]>`${requeuedState("jobs")}`,
      attempt: sql<number>`attempt - 1`,
      run_after: input.now + input.retryAfterMs,
      lease_owner: null,
      lease_expires_at: null,
      updated_at: input.now,
    })
    .where(liveLease(input));
  const result = await runLeaseBatch(control, input, [], update);
  return { kind: result.kind };
}

/**
 * Puts a leased job back in the queue to run after `retryAfterMs` because OpenAI refused it for the project's
 * spend limit (C141, C143): not a failure. The claim's attempt stays counted, so each lease keeps its own usage
 * rows, and the failure budget grows by one so the wait spends none of it. The job's `error_code` says why it
 * waits (`spend_limited`), which is how the stream-ticket route tells a device that the job runs again at
 * `run_after`. The batch carries the attempt's usage, if it spent any.
 */
export async function deferJob(
  control: ControlDb,
  input: r<DeferInput>,
): Promise<LeaseResult> {
  const update = control.db
    .updateTable("jobs")
    .set({
      state: sql<Job["state"]>`${requeuedState("jobs")}`,
      max_attempts: sql<number>`max_attempts + 1`,
      error_code: "spend_limited",
      run_after: input.now + input.retryAfterMs,
      lease_owner: null,
      lease_expires_at: null,
      updated_at: input.now,
    })
    .where(liveLease(input));
  const result = await runLeaseBatch(control, input, input.effects, update);
  return { kind: result.kind };
}

/**
 * A history job that stopped after a checkpoint goes back to the queue to
 * resume from it (or is cancelled with its run). The claim's attempt stays
 * counted, so each lease keeps its own usage rows, and the failure budget
 * grows by one: a yield is not a failure.
 */
export async function yieldJob(
  control: ControlDb,
  input: r<LeaseRef>,
): Promise<LeaseResult> {
  const update = control.db
    .updateTable("jobs")
    .set({
      state: sql<Job["state"]>`${requeuedState("jobs")}`,
      max_attempts: sql<number>`max_attempts + 1`,
      run_after: input.now,
      lease_owner: null,
      lease_expires_at: null,
      updated_at: input.now,
    })
    .where(liveLease(input))
    .where("kind", "=", "history");
  const result = await runLeaseBatch(control, input, [], update);
  return { kind: result.kind };
}
