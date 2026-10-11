// Bound transient write contention while allowing competing writers to finish.
export const SQLITE_WRITE_ATTEMPTS = 8;
// A short initial full-jitter delay yields to another local writer.
export const SQLITE_WRITE_BASE_MS = 5;
// Cap each jitter window so contention does not create a long stalled attempt.
export const SQLITE_WRITE_MAX_MS = 250;
