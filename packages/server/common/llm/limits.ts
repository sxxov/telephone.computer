// Defaults for the gateway's resilience. Apps may pass their own values.

// One request plus two retries on 429/5xx; more attempts rarely help and hold the job.
export const LLM_RETRY_ATTEMPTS = 3;
// Full-jitter base delay for a 5xx that carries no Retry-After.
export const LLM_RETRY_BASE_MS = 500;
// Cap each jitter window so one call never stalls its job for long.
export const LLM_RETRY_MAX_MS = 8_000;
// A longer Retry-After returns rate_limited, so the job reschedules instead of holding a machine.
export const LLM_MAX_RETRY_AFTER_MS = 30_000;
// Consecutive provider errors (5xx, transport, timeout) that open the circuit breaker (target §6.1).
export const LLM_BREAKER_FAILURES = 5;
// An open breaker refuses calls for this long, then lets a trial request through.
export const LLM_BREAKER_OPEN_MS = 30_000;
// Global bucket in reserved cost micros per minute: caps a process's spend rate at US$5/minute.
export const LLM_GLOBAL_BUCKET_MICROS = 5_000_000;
// Per-tenant bucket in reserved cost micros per minute: one tenant takes at most a fifth of the global rate.
export const LLM_TENANT_BUCKET_MICROS = 1_000_000;
// Bucket waits per provider request before returning rate_limited.
export const LLM_BUCKET_WAITS = 4;
// A longer bucket wait returns rate_limited instead of sleeping.
export const LLM_BUCKET_MAX_WAIT_MS = 30_000;
// Tenant buckets kept before full (idle) ones are pruned; full buckets equal fresh ones.
export const LLM_TENANT_BUCKETS_MAX = 10_000;
// An error answer's JSON body is a few hundred bytes; 4 KiB is read to find a spend limit's code, and a larger
// body is a plain rate limit.
export const LLM_ERROR_BODY_BYTES = 4 * 1024;
// Responses bodies carry the output plus encrypted reasoning items; 1 MiB covers every task's output cap.
export const LLM_MAX_RESPONSE_BYTES = 1024 * 1024;
// Matches target §12 MAX_CONTEXT_RESULT_BYTES (80 KiB): one tool result returned to the model.
export const LLM_MAX_TOOL_OUTPUT_BYTES = 80 * 1024;
