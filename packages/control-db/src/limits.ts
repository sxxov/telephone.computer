// Local libSQL writers briefly wait for another writer before retrying the write.
export const CONTROL_DB_BUSY_TIMEOUT_MS = 5_000;

// Durable job descriptors and summaries stay bounded; kind schemas enforce content-free fields.
export const JOB_JSON_MAX_LENGTH = 4_096;
