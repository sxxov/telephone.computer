import type { ControlDb } from "../client";
import { claimJob, claimJobById, enqueueJob } from "./jobs-claim";
import { enqueueJobs } from "./jobs-enqueue";
import { readJobLease } from "./jobs-lease";
import { jobStatistics, reapJobs } from "./jobs-reap";
import {
  checkpointJob,
  completeJob,
  deferJob,
  failJob,
  heartbeatJob,
  releaseJob,
  yieldJob,
} from "./jobs-transitions";
import type {
  CheckpointInput,
  ClaimByIdInput,
  ClaimInput,
  CompleteInput,
  DeferInput,
  EnqueueInput,
  EnqueueManyInput,
  FailInput,
  HeartbeatInput,
  LeaseRef,
  ReapInput,
  ReleaseInput,
} from "./jobs-types";

export { prepareEnqueue, readEnqueueResult } from "./jobs-enqueue";
export type {
  Job,
  JobKind,
  JobEffects,
  LeaseRef,
  EnqueueInput,
  EnqueueResult,
} from "./jobs-types";

export function createJobQueries(control: ControlDb) {
  return {
    enqueue: (input: r<EnqueueInput>) => enqueueJob(control, input),
    enqueueMany: (input: r<EnqueueManyInput>) => enqueueJobs(control, input),
    claim: (input: r<ClaimInput>) => claimJob(control, input),
    claimById: (input: r<ClaimByIdInput>) => claimJobById(control, input),
    readLease: (input: r<LeaseRef>) => readJobLease(control, input),
    heartbeat: (input: r<HeartbeatInput>) => heartbeatJob(control, input),
    checkpoint: (input: r<CheckpointInput>) => checkpointJob(control, input),
    complete: (input: r<CompleteInput>) => completeJob(control, input),
    fail: (input: r<FailInput>) => failJob(control, input),
    defer: (input: r<DeferInput>) => deferJob(control, input),
    release: (input: r<ReleaseInput>) => releaseJob(control, input),
    yield: (input: r<LeaseRef>) => yieldJob(control, input),
    reap: (input: r<ReapInput>) => reapJobs(control, input),
    statistics: (now: number) => jobStatistics(control, now),
  };
}
