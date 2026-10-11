// Bound each HTTP request body without limiting the number of requests.
export const BODY_LIMIT_BYTES = 1024 * 1024;

// Readiness must return promptly even when a dependency ignores cancellation.
export const READINESS_TIMEOUT_MS = 1000;

// Fixed second buckets cover quick responses through the readiness deadline.
export const HTTP_DURATION_BUCKETS_SECONDS = [
  0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5,
] as const;

// Bound temporary queued work so producers can retry after capacity frees up.
export const MAX_QUEUED_JOBS = 10000;
// Give transient failures a bounded number of durable execution attempts.
export const JOB_MAX_ATTEMPTS = 8;
// Renew control leases during long handlers while detecting dead replicas promptly.
export const CONTROL_JOB_LEASE_MS = 60000;
// Allow worker jobs longer leases for bounded model and device operations.
export const WORKER_JOB_LEASE_MS = 120000;
// A short initial backoff lets transient dependencies recover without a hot loop.
export const JOB_FAIL_BASE_MS = 5000;
// Bound one retry delay while retaining queued durable work.
export const JOB_FAIL_MAX_MS = 600000;
// Bound active content-free handlers per API replica.
export const CONTROL_JOB_CONCURRENCY = 4;
// Pick up remote enqueues, due retries and expired leases once per second.
export const JOB_SWEEP_MS = 1000;
// Bound each reaper batch; later sweeps continue through the remaining leases.
export const JOB_REAP_BATCH_SIZE = 100;
// Spread competing control claimers across the target architecture's first nine candidates.
export const JOB_CLAIM_MAX_OFFSET = 8;
