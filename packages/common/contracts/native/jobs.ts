import { type } from "arktype";
import {
  MAX_REFINE_DRAFT_LENGTH,
  MAX_REFINE_INSTRUCTION_LENGTH,
} from "../limits";
import { JobId } from "../http/stream";
import { OpaqueId } from "../source";
import { NativeConnection } from "./read-model";

// Target jobs (target §3, §4.2), which the app asks the sync service to
// stream: a `suggest` job regenerating a target's options (P3-06), or a
// `refine` job revising the composer draft (P3-07). The API named the job
// for this device; the sync service streams the target window from the
// local database, a refine job's draft, and answers the worker's context
// calls. The app holds no streaming logic: it reads how the stream stands,
// again after each sync status change hint.

const DraftRevision = type("number.integer >= 0").atMost(
  Number.MAX_SAFE_INTEGER,
);

/**
 * The composer draft a refine job revises, at the draft revision the job was
 * asked for, and the user's instruction. Both stay on the device and in the
 * job's worker (ws/refine.ts `draft`).
 */
export const JobDraft = type({
  "+": "reject",
  draftRevision: DraftRevision,
  text: type("string").atMostLength(MAX_REFINE_DRAFT_LENGTH),
  instruction: type("string").atMostLength(MAX_REFINE_INSTRUCTION_LENGTH),
});
export type JobDraft = typeof JobDraft.infer;

/**
 * Streams a job the API enqueued for this device, or reads the stream
 * already started for it: asking again for the same job starts nothing new.
 * The chat is named by account and conversation; the target is the replyable
 * message the job is for. A `refine` job carries its draft, a `suggest` job
 * none.
 */
export const StreamJobRequest = type({
  "+": "reject",
  ...NativeConnection,
  jobId: JobId,
  kind: "'suggest' | 'refine'",
  accountId: OpaqueId,
  conversationId: OpaqueId,
  targetMessageId: OpaqueId,
  draft: JobDraft.or("null"),
});
export type StreamJobRequest = typeof StreamJobRequest.infer;

export const ReadJobStreamRequest = type({
  "+": "reject",
  ...NativeConnection,
  jobId: JobId,
});
export type ReadJobStreamRequest = typeof ReadJobStreamRequest.infer;

/** A refine job's answer (ws/refine.ts `refined`), for the draft revision it was asked for. */
export const RefinedDraft = type({
  draftRevision: DraftRevision,
  text: type("string > 0").atMostLength(MAX_REFINE_DRAFT_LENGTH),
});
export type RefinedDraft = typeof RefinedDraft.infer;

/**
 * How a job's stream stands. `streaming` until it ends; `done` once the job
 * ended (a suggest job's options are then cached, so the app reads them
 * again; a refine job carries its `refined` answer); `failed` with the code
 * the worker, the API or the device gave; `unknown` for a job this service
 * was never asked to stream, or has forgotten since it started.
 */
export const JobStreamState = type({
  state: "'streaming' | 'done' | 'failed' | 'unknown'",
  code: type(/^[a-z_]{1,64}$/).or("null"),
  refined: RefinedDraft.or("null"),
});
export type JobStreamState = typeof JobStreamState.infer;
