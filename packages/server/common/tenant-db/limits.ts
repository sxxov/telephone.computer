// Bound cached connections, while active callers retain their already acquired handles.
export const TENANT_POOL_CAPACITY = 256;
// Renew before expiry so a newly started request does not receive a nearly expired token.
export const TENANT_TOKEN_RENEW_BEFORE_MS = 60_000;
// Briefly yield to another file-backed writer before the standard write retry runs.
export const TENANT_DB_BUSY_TIMEOUT_MS = 5_000;
// The selected embedding model uses the same fixed vector width throughout tenant storage.
export const EMBEDDING_DIMS = 512;
