// Local libSQL writers briefly wait for another writer before retrying the write.
export const CONTROL_DB_BUSY_TIMEOUT_MS = 5_000;

// Bound one remote control DB request, response body included. P1-02c measured a hosted
// p95 of up to 2.7 s at 64 concurrent writers; 10 s leaves about 3.7 times that for the
// slowest legitimate query while a stalled request still fails well inside a 60 s lease.
export const CONTROL_DB_REQUEST_TIMEOUT_MS = 10_000;

// Durable job descriptors and summaries stay bounded; kind schemas enforce content-free fields.
export const JOB_JSON_MAX_LENGTH = 4_096;

// Rows per multi-row insert, so a statement binds at most a few thousand values (SQLite allows 32,766).
export const CONTROL_INSERT_MAX_ROWS = 500;

// A device's last-active time moves forward at most this often: the API touches it on a request only when it is
// older, so an app that calls every second writes about once in five minutes, and "Last active" is right to within
// that window, which is finer than the "2h ago" Settings shows.
export const DEVICE_ACTIVE_TOUCH_MS = 5 * 60_000;
