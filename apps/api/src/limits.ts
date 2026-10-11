// Bound each HTTP request body without limiting the number of requests.
export const BODY_LIMIT_BYTES = 1024 * 1024;

// Readiness must return promptly even when a dependency ignores cancellation.
export const READINESS_TIMEOUT_MS = 1000;

// Fixed second buckets cover quick responses through the readiness deadline.
export const HTTP_DURATION_BUCKETS_SECONDS = [
  0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5,
] as const;
