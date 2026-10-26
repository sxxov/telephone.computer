import { type } from "arktype";
import { HistoryPaused, LlmBudgetReached, Unauthenticated } from "./errors";

/** Job ids are UUIDv7 tokens minted by the API. */
export const JobId = type("string > 0")
  .atMostLength(128)
  .matching(/^[A-Za-z0-9_.:/-]+$/);

/** 32 random bytes in base64url; the API stores only its digest. */
export const StreamTicket = type("string").matching(/^[A-Za-z0-9_-]{43}$/);

export const StreamTicketParams = type({ "+": "reject", jobId: JobId });
export const IssueStreamTicket = type({ "+": "reject" });

/** A job's place among the queued worker jobs waiting for a machine; 1 is next. */
const Queued = type({
  "+": "reject",
  kind: "'queued'",
  position: type("number.integer >= 1").atMost(Number.MAX_SAFE_INTEGER),
});

/**
 * `upload_lock_required`: a `window`, `history` or `source_change` job is
 * streamed only by the device holding the chat's upload lock at the
 * generation the job was enqueued under. `not_requesting_device`: a `suggest`
 * or `refine` job is streamed only by the device that asked for it. `queued`
 * comes with `Retry-After`: the job has no machine yet. `history_paused` (BP-04) is a
 * `history` job with no machine that its Space's history pause (or the member's own)
 * keeps from getting one: the device waits for the change feed instead of asking again;
 * a job that already has a machine finishes its current window. `llm_budget_reached` (C141, C143)
 * is a job that OpenAI refused for its spend limit and that waits to run again: the job row says so, and
 * `Retry-After` is the time until it is given a machine. The device waits that long without counting a try, and
 * asks again for the same job, however many times the limit refuses it; `queued` stays for a job waiting its turn.
 */
export const IssueStreamTicketResult = type({
  "+": "reject",
  kind: "'issued'",
  ticket: StreamTicket,
  expiresAt: type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER),
})
  .or(Queued)
  .or(HistoryPaused)
  .or(LlmBudgetReached)
  .or({ "+": "reject", kind: "'job_finished'" })
  .or({ "+": "reject", kind: "'unknown_job'" })
  .or({ "+": "reject", kind: "'upload_lock_required'" })
  .or({ "+": "reject", kind: "'not_requesting_device'" })
  .or({ "+": "reject", kind: "'device_registration_required'" })
  .or(Unauthenticated);
export type IssueStreamTicketResult = typeof IssueStreamTicketResult.infer;

export const InvalidStreamTicketRequest = type({
  "+": "reject",
  kind: "'invalid_request'",
});
export type InvalidStreamTicketRequest =
  typeof InvalidStreamTicketRequest.infer;

/**
 * `GET /v2/jobs/{jobId}/stream` is a WebSocket upgrade that carries only
 * `Authorization: Bearer <ticket>`: no session cookie or token, because the
 * request itself reaches the job's worker. When the worker can take the
 * device, the upgrade completes there; otherwise the API answers one of these.
 * `queued` and `worker_starting` come with `Retry-After`, longer for later
 * queue positions, and the device retries the same ticket with bounded
 * attempts. `invalid_ticket` (spent, expired, another job's, or bound to a
 * machine the job no longer has): the device asks for a new ticket.
 */
export const JobStreamRefusal = Queued.or({
  "+": "reject",
  kind: "'worker_starting'",
})
  .or({ "+": "reject", kind: "'invalid_ticket'" })
  .or({ "+": "reject", kind: "'job_finished'" })
  .or({ "+": "reject", kind: "'upload_lock_required'" })
  .or({ "+": "reject", kind: "'not_requesting_device'" })
  .or({ "+": "reject", kind: "'invalid_request'" });
export type JobStreamRefusal = typeof JobStreamRefusal.infer;
