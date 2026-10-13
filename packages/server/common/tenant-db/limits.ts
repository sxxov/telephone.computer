// Bound cached connections, while active callers retain their already acquired handles.
export const TENANT_POOL_CAPACITY = 256;
// Renew before expiry so a newly started request does not receive a nearly expired token.
export const TENANT_TOKEN_RENEW_BEFORE_MS = 60_000;
// Briefly yield to another file-backed writer before the standard write retry runs.
export const TENANT_DB_BUSY_TIMEOUT_MS = 5_000;
// Bound one remote tenant DB request, response body included. A commit batch is the largest legitimate
// request, on the same hosted libSQL as the control DB, so it shares that DB's 10 s, well inside a lease.
export const TENANT_DB_REQUEST_TIMEOUT_MS = 10_000;
// The selected embedding model uses the same fixed vector width throughout tenant storage.
export const EMBEDDING_DIMS = 512;
// Bound host parameters per statement well under SQLite's 32,766, so one multi-row insert stays one small request.
export const TENANT_STATEMENT_MAX_PARAMETERS = 4_000;
