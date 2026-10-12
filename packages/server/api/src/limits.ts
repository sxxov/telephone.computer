// Bound each HTTP request body without limiting the number of requests.
export const BODY_LIMIT_BYTES = 1024 * 1024;

// Bound each Platform API call, including token renewal during a tenant pool open.
const TURSO_PLATFORM_REQUEST_TIMEOUT_MS = 15000;
// Expiring SQL tokens limit credential lifetime while the pool renews before expiry.
const TURSO_SQL_TOKEN_TTL_MINUTES = 15;
export const TURSO_PLATFORM_POLICY = {
  requestTimeoutMs: TURSO_PLATFORM_REQUEST_TIMEOUT_MS,
  tokenTtlMinutes: TURSO_SQL_TOKEN_TTL_MINUTES,
};
// Turso database names fit the provider's documented 64-character name limit.
export const TURSO_NAME_MAX_LENGTH = 64;

// Sentry rejects environment names longer than 64 characters.
export const SENTRY_ENVIRONMENT_MAX_LENGTH = 64;
// Bound flushing queued error reports at shutdown so the process still exits promptly.
export const SENTRY_FLUSH_TIMEOUT_MS = 2000;

// Readiness must return promptly even when a dependency ignores cancellation.
export const READINESS_TIMEOUT_MS = 1000;

// Fixed second buckets cover quick responses through the readiness deadline.
export const HTTP_DURATION_BUCKETS_SECONDS = [
  0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5,
] as const;

// Bound temporary queued work so producers can retry after capacity frees up.
const MAX_QUEUED_JOBS = 10000;
// Give transient failures a bounded number of durable execution attempts.
const JOB_MAX_ATTEMPTS = 8;
// Renew control leases during long handlers while detecting dead replicas promptly.
const CONTROL_JOB_LEASE_MS = 60000;
// Allow worker jobs longer leases for bounded model and device operations.
const WORKER_JOB_LEASE_MS = 120000;
// A short initial backoff lets transient dependencies recover without a hot loop.
const JOB_FAIL_BASE_MS = 5000;
// Bound one retry delay while retaining queued durable work.
const JOB_FAIL_MAX_MS = 600000;
// Bound active content-free handlers per API replica.
const CONTROL_JOB_CONCURRENCY = 4;
// Pick up remote enqueues, due retries and expired leases once per second.
const JOB_SWEEP_MS = 1000;
// Bound each reaper batch; later sweeps continue through the remaining leases.
const JOB_REAP_BATCH_SIZE = 100;
// Spread competing control claimers across the target architecture's first nine candidates.
const JOB_CLAIM_MAX_OFFSET = 8;

// Bound one authentication email attempt, including SMTP connection setup.
export const SMTP_SEND_DEADLINE_MS = 30000;
// Meet Better Auth's minimum signing secret length before startup.
export const AUTH_SECRET_MIN_LENGTH = 32;
// Fail unavailable SMTP connection setup promptly within the email attempt.
export const SMTP_CONNECTION_TIMEOUT_MS = 10000;
// Bound waiting for the SMTP server greeting within the email attempt.
export const SMTP_GREETING_TIMEOUT_MS = 10000;
// Bound SMTP hostname resolution within the email attempt.
export const SMTP_DNS_TIMEOUT_MS = 10000;
// Bound one stalled SMTP socket operation; the total attempt deadline still applies.
export const SMTP_SOCKET_TIMEOUT_MS = 30000;

// Give targeted invitations a week to be accepted without retaining live tokens indefinitely.
export const GROUP_INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

// Renew active uploads within thirty seconds while expired holders can be replaced.
export const UPLOAD_LOCK_TTL_MS = 30000;

// Bound tenant database DDL across every API replica, rather than per-process runners.
const FLEET_MIGRATION_CONCURRENCY = 8;
// Admit a page of durable work per sweep; subsequent sweeps retain saturated candidates.
const FLEET_MIGRATION_ENQUEUE_BATCH_SIZE = 100;
// Verify a persisted one-percent cohort before releasing the remaining tenants.
const FLEET_MIGRATION_CANARY_PERCENT = 1;

export const FLEET_MIGRATION_POLICY = {
  concurrency: FLEET_MIGRATION_CONCURRENCY,
  enqueueBatchSize: FLEET_MIGRATION_ENQUEUE_BATCH_SIZE,
  canaryPercent: FLEET_MIGRATION_CANARY_PERCENT,
};

export const CONTROL_RUNTIME_POLICY = {
  maxAttempts: JOB_MAX_ATTEMPTS,
  controlLeaseMs: CONTROL_JOB_LEASE_MS,
  workerLeaseMs: WORKER_JOB_LEASE_MS,
  concurrency: CONTROL_JOB_CONCURRENCY,
  sweepMs: JOB_SWEEP_MS,
  maxQueuedJobs: MAX_QUEUED_JOBS,
  reapBatchSize: JOB_REAP_BATCH_SIZE,
  retryBaseMs: JOB_FAIL_BASE_MS,
  retryMaxMs: JOB_FAIL_MAX_MS,
  claimOffsetMax: JOB_CLAIM_MAX_OFFSET,
};
