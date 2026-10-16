// Tokens identify backend resources without admitting unbounded metadata.
export const JOB_TOKEN_MAX_LENGTH = 128;
// Configured URLs (the API's private origin, the model endpoint, a provider's key set) stay bounded.
export const JOB_URL_MAX_LENGTH = 2048;
// HMAC secrets require at least 256 bits of supplied key material.
export const CAPABILITY_SECRET_MIN_LENGTH = 32;
// A machine id token, a safe integer expiry (16 decimal digits), two separators and SHA-256 hex.
export const CAPABILITY_TOKEN_MAX_LENGTH =
  JOB_TOKEN_MAX_LENGTH + 1 + 16 + 1 + 64;
