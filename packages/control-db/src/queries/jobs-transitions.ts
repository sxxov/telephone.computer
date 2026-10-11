import { sql } from "kysely";
import type { ControlDb } from "../client";
import { liveLease, runLeaseBatch } from "./jobs-lease";
import type {
  CheckpointInput,
  CompleteInput,
  FailInput,
  HeartbeatInput,
  Job,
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
    .returning(
      sql<number>`CASE WHEN kind = 'history'
    AND EXISTS (SELECT 1 FROM jobs AS waiting WHERE waiting.state = 'queued'
      AND waiting.kind = 'window' AND waiting.tenant_id = jobs.tenant_id
      AND waiting.chat_key = jobs.chat_key) THEN 1 ELSE 0 END`.as(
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
      payload: sql<string>`CASE WHEN kind = 'send_email' THEN '{}' ELSE payload END`,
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
      >`CASE WHEN ${final} THEN 'failed_final' ELSE 'queued' END`,
      error_code: input.errorCode,
      run_after: input.runAfter,
      lease_owner: null,
      lease_expires_at: null,
      updated_at: input.now,
      payload: sql<string>`CASE WHEN kind = 'send_email' AND (${final}) THEN '{}' ELSE payload END`,
    })
    .where(liveLease(input));
  const result = await runLeaseBatch(control, input, [], update);
  return { kind: result.kind };
}

export async function releaseJob(
  control: ControlDb,
  input: r<ReleaseInput>,
): Promise<LeaseResult> {
  const update = control.db
    .updateTable("jobs")
    .set({
      state: "queued",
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
