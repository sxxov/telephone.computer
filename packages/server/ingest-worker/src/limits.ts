// One window's admitted events stay in worker memory; past 16 MiB the device splits the window (target §4.1).
export const WINDOW_BUFFER_BYTES = 16 * 1024 * 1024;
// Context calls one job may make across all its model calls; concurrent calls share it, so the
// budget bounds one job's device round trips (32 × 80 KiB results) without capping the product.
export const CONTEXT_CALLS_PER_JOB = 32;
// Bound one call to the API; a stalled call fails the job instead of holding the machine.
export const API_REQUEST_TIMEOUT_MS = 10_000;
// A refused connection or an API 5xx retries a few times with backoff; replicas restart within seconds.
export const API_RETRY_ATTEMPTS = 4;
export const API_RETRY_BASE_MS = 200;
export const API_RETRY_MAX_MS = 2000;
// A history job ends after the window that reaches ten minutes and is requeued from its checkpoint, so
// machine start-up is amortized while no job holds a machine for long (target §4.4).
export const HISTORY_JOB_TIME_BUDGET_MS = 10 * 60_000;
