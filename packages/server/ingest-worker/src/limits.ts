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
// A commit answered 503 `schema_migrating` (its tenant's migration is queued, P3-09) waits the API's Retry-After and
// commits again while the heartbeat keeps the lease (P3-12). The window's model calls are already paid for, so a
// wait holds only an idle machine and the device's socket. One tenant's migration usually lands within one wait, but
// during a fleet rollout it may queue behind other tenants'; past this bound, a history job's time budget, the job
// fails retryable, and its retry is put back unspent at claim until the tenant has migrated.
export const COMMIT_MIGRATION_WAIT_MS = 10 * 60_000;
// The wait between those commits when an answer carries no Retry-After of a second or more (an API before P3-12
// sent none): the API's own wait for a tenant's migration.
export const COMMIT_MIGRATION_RETRY_MS = 5000;
// A failing job waits this long for its aborted steps to return before it sends `fail`: an aborted model or
// API call returns at once with its reserved cost, so the bound only stops a stuck step from holding the failure.
export const FAIL_DRAIN_MS = 2000;
// A history job ends after the window that reaches ten minutes and is requeued from its checkpoint, so
// machine start-up is amortized while no job holds a machine for long (target §4.4).
export const HISTORY_JOB_TIME_BUDGET_MS = 10 * 60_000;

// Windowed extraction (P2-05, target §4.1 step 7).
// Memories one window may yield across its calls: about 150 output tokens each keeps 32 near 5,000 tokens,
// inside extract_window's 16,384-token cap with low-effort reasoning, and far inside a commit's 128.
export const MAX_MEMORIES_PER_WINDOW = 32;
// Extraction calls per window segment when the output is invalid: a second sample often succeeds, and a second
// failure fails the job (retryable unless the model refused or ran out of output), so a bad window costs at most
// two calls per job attempt instead of a machine recreate and a re-stream each time.
export const EXTRACT_ATTEMPTS = 2;
// Request bytes of the messages and senders one extract_window call carries; with EXTRACT_CONTEXT_BYTES, the prompt,
// the schema and the tools a request stays under the task's 512 KiB bound. A longer window is split into segments.
export const EXTRACT_SEGMENT_BYTES = 256 * 1024;
// Request bytes of the prior memories one call compares against: MEMORY_CONTEXT_K (20) memories of at most 8 KiB
// plus their calendar entries; less relevant ones past it are left out.
export const EXTRACT_CONTEXT_BYTES = 192 * 1024;
// Request bytes of one message's text: the legacy extraction source bound. Longer text is cut and marked truncated.
export const EXTRACT_MESSAGE_TEXT_BYTES = 64 * 1024;

// Media normalization (P2-11): a window's attachments become text before extraction.
// Model calls one window makes for its attachments at once: a voice-heavy window finishes in a few
// transcription round trips while the tenant's rate bucket still paces the calls.
export const MEDIA_CONCURRENCY = 4;
// The longest audio the worker transcribes: about an hour of speech fills transcribe's text bound, and one
// call's reserved cost (60 minutes) stays well inside the tenant's per-minute bucket. Longer audio is skipped.
export const MEDIA_AUDIO_MAX_SECONDS = 3600;

// Batched replyability (P2-06, target §4.1 step 7).
// Targets one classify_replyability call answers: about 12 output tokens each keeps 100 near 1,200 tokens, inside the
// task's 8,192-token cap with low-effort reasoning. A window with more incoming messages takes one call per 100, so
// calls per message still fall a hundredfold against the legacy call per message.
export const REPLYABILITY_TARGETS_PER_CALL = 100;
// Request bytes of the messages and senders one call carries; with the prompt and schema a request stays under the
// task's 128 KiB bound. A longer window is split into several calls.
export const REPLYABILITY_SEGMENT_BYTES = 96 * 1024;
// Request bytes of one message's text: the legacy replyability target bound (4,000 bytes). A message's opening shows
// whether it asks for a reply; longer text is cut and marked truncated.
export const REPLYABILITY_MESSAGE_TEXT_BYTES = 4 * 1024;
// Messages a later call of a split window repeats before its own, as context: the legacy classifier's eight
// preceding messages.
export const REPLYABILITY_CONTEXT_MESSAGES = 8;
// Calls per replyability segment when the output is invalid, as for extraction (EXTRACT_ATTEMPTS).
export const REPLYABILITY_ATTEMPTS = 2;

// Suggestion options (P3-06, target §4.2).
// Messages before a target the model reads with it; the device streams the same bound, so it is a contract limit.
export { SUGGEST_CONTEXT_MESSAGES } from "@common/contracts/limits";
// Request bytes of a target's text: the legacy target bound (4,000). Longer text is cut.
export const SUGGEST_TARGET_BYTES = 4000;
// Request bytes of the messages before a target together; with the target, the replies and the 5 KiB suggestion
// context a request stays inside generate_suggestion's 24 KiB bound. The nearest messages are kept first.
export const SUGGEST_RECENT_BYTES = 6 * 1024;
// Request bytes of a target's observed replies together; replies are short, and the earliest are kept.
export const SUGGEST_REPLIES_BYTES = 1024;
// Targets of one window generated at once: a window's flagged targets finish in a few model round trips while the
// tenant's rate bucket still paces the calls, as for media.
export const SUGGEST_CONCURRENCY = 4;
// A window job starts no target's generation after this long, so a search is never older than half a worker lease
// at commit (invalidation markers outlive two leases); later targets get their options on a read miss.
export const SUGGEST_WINDOW_BUDGET_MS = 60_000;
// Context calls one suggest job's target may make (C32, target §4.2): the first page before the target usually
// holds the message it refers to, and a second page, a search or a read around a hit covers the rest. Four bound a
// target to five model turns and four device round trips of at most MAX_CONTEXT_CALL_MS and 80 KiB each, so a
// suggestion stays interactive. Window jobs answer from their window and offer no tools.
export const SUGGEST_CONTEXT_CALLS = 4;
// Group searches per target when access changes mid-search: a second search reads the new epoch; a third change
// leaves the target to a read miss.
export const SUGGEST_SEARCH_ATTEMPTS = 2;
