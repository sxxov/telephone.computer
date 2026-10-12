import { type } from "arktype";
import { Unauthenticated } from "./errors";

/** Job ids are UUIDv7 tokens minted by the API. */
export const JobId = type("string > 0")
  .atMostLength(128)
  .matching(/^[A-Za-z0-9_.:/-]+$/);

/** 32 random bytes in base64url; the API stores only its digest. */
export const StreamTicket = type("string").matching(/^[A-Za-z0-9_-]{43}$/);

export const StreamTicketParams = type({ "+": "reject", jobId: JobId });
export const IssueStreamTicket = type({ "+": "reject" });

export const IssueStreamTicketResult = type({
  "+": "reject",
  kind: "'issued'",
  ticket: StreamTicket,
  expiresAt: type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER),
})
  .or({ "+": "reject", kind: "'worker_pending'" })
  .or({ "+": "reject", kind: "'job_finished'" })
  .or({ "+": "reject", kind: "'unknown_job'" })
  .or({ "+": "reject", kind: "'device_registration_required'" })
  .or(Unauthenticated);
export type IssueStreamTicketResult = typeof IssueStreamTicketResult.infer;

export const InvalidStreamTicketRequest = type({
  "+": "reject",
  kind: "'invalid_request'",
});
export type InvalidStreamTicketRequest =
  typeof InvalidStreamTicketRequest.infer;
