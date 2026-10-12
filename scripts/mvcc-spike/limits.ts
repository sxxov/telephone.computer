// Match the card's independent-connection comparison at small and large contention levels.
export const MVCC_WRITERS = [4, 16, 64] as const;
// Keep each comparison bounded while producing up to 2,048 public job claims.
export const MVCC_CLAIMS_PER_WRITER = 32;
// Several native processes are enough to probe the documented shared-file limitation.
export const MVCC_PROCESS_COUNT = 3;
// Bound each native writer's metadata batches and its cleanup obligations.
export const MVCC_BATCHES_PER_PROCESS = 32;
// Kill an isolated native probe that cannot finish instead of polling or waiting indefinitely.
export const MVCC_PROBE_TIMEOUT_MS = 30_000;
// Bound each explicit spike stage without adding a CI latency threshold.
export const MVCC_STAGE_TIMEOUT_MS = 60_000;
// Publish one seed so claim offsets and write-retry jitter can be reproduced.
export const MVCC_SEED = 1022026;
// Keep domain time injected and separate from performance.now() measurement.
export const MVCC_CLOCK_START_MS = 1000;
// Keep benchmark leases on injected domain time; no reaper runs during measurement.
export const MVCC_CLAIM_LEASE_MS = 1000;
// Observe transient contention through the same retry harness instead of native blocking waits.
export const MVCC_BUSY_TIMEOUT_MS = 0;
// Auth runs locally through Request objects and never contacts this reserved host.
export const MVCC_AUTH_BASE_URL = "https://mvcc-spike.invalid";
// Synthetic addresses carry no owner or customer identity.
export const MVCC_AUTH_SUCCESS_EMAIL = "mvcc-success@example.invalid";
export const MVCC_AUTH_FAILURE_EMAIL = "mvcc-failure@example.invalid";
// This public test-only password satisfies Better Auth's minimum password length.
export const MVCC_AUTH_PASSWORD = "synthetic-mvcc-spike-password";
// Preserve useful native causes while bounding error reports even for recursive exceptions.
export const MVCC_ERROR_CAUSE_DEPTH = 8;
// Match the existing bounded public-job fixture policy for both compared engines.
export const MVCC_JOB_LIMITS = {
  // Capacity covers the largest 2,048-job comparison without changing product policy.
  maxQueuedJobs: 5000,
  // Keep compatibility reaping in bounded pages, as in existing fixtures.
  reapBatchSize: 100,
  // Seed retry jitter from the existing fixture's initial window.
  retryBaseMs: 5,
  // Preserve the existing fixture's bounded jitter cap.
  retryMaxMs: 100,
  // Keep deterministic queue ordering identical across the compared engines.
  claimOffsetMax: 0,
  // Seed jobs through bounded public enqueueMany pages.
  enqueueBatchSize: 100,
  // Preserve the existing global migration lease policy in compatibility cases.
  migrationConcurrency: 8,
} as const;
// Short leases let compatibility cases exercise expiry through injected time.
export const MVCC_COMPAT_LEASE_MS = 100;
// Short upload locks let compatibility cases exercise takeover through injected time.
export const MVCC_UPLOAD_LOCK_TTL_MS = 100;
// Match the existing P1-02 public-batch contention workload per independent writer.
export const MVCC_COMPAT_BATCHES_PER_WRITER = 200;
// This existing control kind permits distinct queued jobs without a per-tenant fence.
export const MVCC_CONTROL_JOB_KIND = "embed_backfill";
// The benchmark claims metadata-only jobs; no embedding handler or model call runs.
export const MVCC_CONTROL_JOB_MODEL = "mvcc-spike-model";
// Preserve P1-08's exact chat coverage in each connection-level interval race.
export const MVCC_UPLOAD_RACE_CHATS = 20;
// Thirty bounded rounds preserve the approved 30,000-ms injected-time volume.
export const MVCC_UPLOAD_RACE_ROUNDS = 30;
// One logical second per round separates measurement time from domain time.
export const MVCC_UPLOAD_RACE_ROUND_MS = 1000;
// A lock can be renewed before expiry and revisited after later rounds.
export const MVCC_UPLOAD_RACE_TTL_MS = 1000;
// Begin renewal/release after a nonzero seeded logical delay.
export const MVCC_UPLOAD_RACE_MIN_DELAY_MS = 100;
// Keep every seeded delay strictly inside its logical round and original lease.
export const MVCC_UPLOAD_RACE_DELAY_RANGE_MS = 800;
// Exercise both renewals and cleanup releases under one reproducible schedule.
export const MVCC_UPLOAD_RACE_RENEW_PROBABILITY = 0.7;
// Preserve P1-07's accepted 2,000-job drain volume in the explicit spike stage.
export const MVCC_JOB_LOAD_COUNT = 2000;
// Synthetic zero-token, zero-cost usage receipts match the existing job claimer; no model call runs.
export const MVCC_USAGE_MODEL = "gpt-6-luna";
// Bound hosted stages while allowing the approved 64-client network workloads to settle.
export const MVCC_REMOTE_STAGE_TIMEOUT_MS = 20 * 60_000;
// Bound each hosted data query independently of the stage's total workload.
export const MVCC_REMOTE_QUERY_TIMEOUT_MS = 30_000;
// Keep owned database-scoped tokens temporary while covering the one authorized hosted run.
export const MVCC_REMOTE_TOKEN_TTL_MINUTES = 120;
// Bound each owned-resource management request without changing account settings.
export const MVCC_REMOTE_PLATFORM_REQUEST_TIMEOUT_MS = 30_000;
// Bound retries of authorized temporary-resource operations.
export const MVCC_REMOTE_PLATFORM_RETRY_ATTEMPTS = 3;
// Begin seeded management retry jitter with a small explicit window.
export const MVCC_REMOTE_PLATFORM_RETRY_BASE_MS = 100;
// Cap each management retry delay without introducing an unbounded wait.
export const MVCC_REMOTE_PLATFORM_RETRY_MAX_MS = 1000;
