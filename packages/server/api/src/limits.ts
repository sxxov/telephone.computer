import {
  MEMORIES_PER_SOURCE_MAX,
  MEMORY_SEARCH_DEPTH_MAX,
} from "@common/contracts/limits";

// Bound each HTTP request body without limiting the number of requests.
export const BODY_LIMIT_BYTES = 1024 * 1024;

// Bound each Platform API call, including token renewal during a tenant pool open.
const TURSO_PLATFORM_REQUEST_TIMEOUT_MS = 15000;
// Expiring SQL tokens limit credential lifetime while the pool renews before expiry.
const TURSO_SQL_TOKEN_TTL_MINUTES = 15;
export const TURSO_PLATFORM_POLICY = {
  requestTimeoutMs: TURSO_PLATFORM_REQUEST_TIMEOUT_MS,
  tokenTtlMinutes: TURSO_SQL_TOKEN_TTL_MINUTES,
};
// Turso database names fit the provider's documented 64-character name limit.
export const TURSO_NAME_MAX_LENGTH = 64;

// Sentry rejects environment names longer than 64 characters.
export const SENTRY_ENVIRONMENT_MAX_LENGTH = 64;
// Bound flushing queued error reports at shutdown so the process still exits promptly.
export const SENTRY_FLUSH_TIMEOUT_MS = 2000;

// Readiness must return promptly even when a dependency ignores cancellation.
export const READINESS_TIMEOUT_MS = 1000;

// Fixed second buckets cover quick responses through the readiness deadline.
export const HTTP_DURATION_BUCKETS_SECONDS = [
  0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5,
] as const;

// Bound temporary queued work so producers can retry after capacity frees up.
const MAX_QUEUED_JOBS = 10000;
// Give transient failures a bounded number of durable execution attempts.
const JOB_MAX_ATTEMPTS = 8;
// Renew control leases during long handlers while detecting dead replicas promptly.
const CONTROL_JOB_LEASE_MS = 60000;
// Allow worker jobs longer leases for bounded model and device operations.
const WORKER_JOB_LEASE_MS = 120000;
// A short initial backoff lets transient dependencies recover without a hot loop.
const JOB_FAIL_BASE_MS = 5000;
// Bound one retry delay while retaining queued durable work.
const JOB_FAIL_MAX_MS = 600000;
// Bound active content-free handlers per API replica.
const CONTROL_JOB_CONCURRENCY = 4;
// Pick up remote enqueues, due retries and expired leases once per second.
const JOB_SWEEP_MS = 1000;
// Bound each reaper batch; later sweeps continue through the remaining leases.
const JOB_REAP_BATCH_SIZE = 100;
// Spread competing control claimers across the target architecture's first nine candidates.
const JOB_CLAIM_MAX_OFFSET = 8;

// Meet Better Auth's minimum signing secret length before startup.
export const AUTH_SECRET_MIN_LENGTH = 32;
// Better Auth's own statements run inside one control DB transaction per sign-in; its BEGIN never waits
// natively, so full jitter capped at 100 ms over 100 attempts waits about 5 s in total (at most about 10 s),
// as long as a local statement's native wait. The password hash that once held the write lock is gone, so
// this is a ceiling, not a measured need.
export const AUTH_TRANSACTION_RETRY = { attempts: 100, baseMs: 5, maxMs: 100 };
// A provider's identity token is accepted for five minutes after the provider issued it: the native prompt
// returns it at once and an account deletion is confirmed by a prompt the user answers now (C126), while
// Apple's and Google's own tokens last an hour or more, long enough to be worth stealing.
export const AUTH_ID_TOKEN_MAX_AGE_S = 300;
// Clock skew allowed between a provider and this replica when checking the token's issue and expiry times.
export const AUTH_ID_TOKEN_CLOCK_TOLERANCE_S = 30;
// A nonce is remembered for as long as a token carrying it can still be accepted: the maximum age plus the
// tolerance on each side (the token may be dated ahead, and may be checked behind), so a replay never outlives
// the record of its first use.
export const AUTH_NONCE_TTL_MS =
  (AUTH_ID_TOKEN_MAX_AGE_S + 2 * AUTH_ID_TOKEN_CLOCK_TOLERANCE_S) * 1000;
// Expired nonces each sign-in purges. A take adds one row, so purging more than one per take keeps the table
// at the live nonces; twenty also drains a burst once it expires.
export const AUTH_NONCE_PURGE_BATCH = 20;
// Bound a fetch of a provider's signing keys; a slow provider fails the sign-in with a 500 the app retries.
export const AUTH_JWKS_TIMEOUT_MS = 5000;
// After a token names a key the cached set lacks, the set is fetched again at most this often, so forged
// key ids cannot make this replica call the provider on every request.
export const AUTH_JWKS_COOLDOWN_MS = 30_000;
// Providers rotate keys over days and publish the new key before using it; an hour-old copy is current
// enough and spares most sign-ins a fetch. This is a cache: a restart or another replica fetches its own.
export const AUTH_JWKS_CACHE_MS = 60 * 60_000;

// Give targeted invitations a week to be accepted without retaining live tokens indefinitely.
const GROUP_INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
// A Space invite link sits in chats for days after it is shared, but a leaked one should stop working by itself:
// a week, like an email invitation. The owner makes another link when it lapses.
const GROUP_INVITE_LINK_TTL_MS = 7 * 24 * 60 * 60 * 1000;
// Each person a link admits gets a tenant database provisioned, so one link admits at most fifty: the Space size the
// scenarios exercise, and a bound on what a leaked link can cost. This is not a Space size cap (C19): a Space takes
// any number of links and email invitations, and the owner revokes a full or leaked link and makes another.
const GROUP_INVITE_LINK_MAX_USES = 50;
export const GROUP_INVITE_POLICY = {
  invitationTtlMs: GROUP_INVITATION_TTL_MS,
  inviteLinkTtlMs: GROUP_INVITE_LINK_TTL_MS,
  inviteLinkMaxUses: GROUP_INVITE_LINK_MAX_USES,
};

// The change feed keeps an entry thirty days (C120). Coalescing leaves at most one entry per group aspect or device, so
// the feed stays small; a device unopened for longer gets `reset` and refreshes everything once.
export const CHANGE_FEED_RETENTION_MS = 30 * 24 * 60 * 60_000;
// Entries past retention the reaper deletes per sweep; later sweeps continue.
export const CHANGE_FEED_SWEEP_BATCH_SIZE = 500;
// Rows of a deleted group's server state each reaper sweep removes per table (memberships, assignments, invitations,
// suggestion cache rows, their dependencies), so the write stays short at any group size (C19); later sweeps continue.
export const GROUP_DISPOSAL_BATCH_SIZE = 500;
// Confirming an account deletion allows this many attempts in a window, and then refuses further ones, whatever
// token they carry, for the lock time: enough for a cancelled or mistimed prompt, too few for a stolen session to
// keep trying tokens.
export const ACCOUNT_DELETION_POLICY = {
  maxAttempts: 5,
  // Fifteen minutes slows a stolen session to a handful of attempts per hour.
  lockMs: 15 * 60_000,
};
// Rows of a deleted account's server state each erasure sweep removes per table (chats, history runs, feed entries,
// jobs, usage rows, cache rows that cite its memories), so the write stays short at any account size; later sweeps
// continue. Erasing the account's database is one platform call, not counted.
export const ACCOUNT_ERASURE_BATCH_SIZE = 500;
// After the database platform fails, this replica waits this long before its next erasure attempt instead of calling
// every sweep; the account's rows stay deleted-but-not-erased until a call succeeds.
export const ACCOUNT_ERASURE_RETRY_MS = 30_000;

// Renew active uploads within thirty seconds while expired holders can be replaced.
export const UPLOAD_LOCK_TTL_MS = 30000;

// A push capability lets its device create notification relay registrations for ten minutes: long enough to
// register every source account in one pass, short enough that a leaked one soon stops working.
export const PUSH_CAPABILITY_TTL_MS = 10 * 60_000;
// A device revocation the API signs for the relay (M4b) is used at once; a minute covers a slow request and clock
// skew between the two services.
export const PUSH_REVOCATION_TTL_MS = 60_000;
// One call to the relay; a slow relay fails the attempt and a later sweep tries again.
export const RELAY_REQUEST_TIMEOUT_MS = 5000;
// One call to the email provider (C137 invite emails); a slow provider fails the attempt and the send is retried.
export const EMAIL_REQUEST_TIMEOUT_MS = 10_000;
// A rate limit or server error from the provider is retried this many times inside one job attempt, with backoff
// from 1 s to 30 s (or its Retry-After); past that the job's own retries take over, and the idempotency key keeps
// every retry to one email.
export const EMAIL_RETRY_ATTEMPTS = 3;
export const EMAIL_RETRY_BASE_MS = 1000;
export const EMAIL_RETRY_MAX_MS = 30_000;
// The app's link an invite email carries: it opens the app on a phone that has it, where the invite waits for the
// person once they sign in with the invited address (C137).
export const INVITE_EMAIL_APP_URL = "telephone-computer://chats";
// Revoked devices whose relay registrations one sweep revokes, one call each, so a sweep stays short.
export const PUSH_REVOCATION_BATCH_SIZE = 10;
// After the relay fails, this replica waits this long before its next attempt instead of calling every sweep.
export const PUSH_REVOCATION_RETRY_MS = 30_000;

// A feed doorbell (M4d) is used at once, like a device revocation.
export const PUSH_DOORBELL_TTL_MS = 60_000;
// Users one sweep rings, one relay call each, so a sweep stays short; the next sweep takes the following users.
export const FEED_DOORBELL_BATCH_SIZE = 50;
// A user's devices are rung at most this often, so a burst of changes becomes one doorbell. A change waits out
// the interval after the last ring and then rings once; the first change after quiet rings at the next sweep.
export const FEED_DOORBELL_MIN_INTERVAL_MS = 5000;

// Bound tenant database DDL across every API replica, rather than per-process runners.
const FLEET_MIGRATION_CONCURRENCY = 8;
// Admit a page of durable work per sweep; subsequent sweeps retain saturated candidates.
const FLEET_MIGRATION_ENQUEUE_BATCH_SIZE = 100;
// Verify a persisted one-percent cohort before releasing the remaining tenants.
const FLEET_MIGRATION_CANARY_PERCENT = 1;

export const FLEET_MIGRATION_POLICY = {
  concurrency: FLEET_MIGRATION_CONCURRENCY,
  enqueueBatchSize: FLEET_MIGRATION_ENQUEUE_BATCH_SIZE,
  canaryPercent: FLEET_MIGRATION_CANARY_PERCENT,
};
// A job whose tenant is behind the write schema waits this long before it is claimed again, and a worker's commit
// to it is answered with this Retry-After: one tenant's migration is a few DDL statements, so it usually lands
// within one wait (P3-09, P3-12).
export const TENANT_MIGRATION_WAIT_MS = 5_000;

export const CONTROL_RUNTIME_POLICY = {
  maxAttempts: JOB_MAX_ATTEMPTS,
  controlLeaseMs: CONTROL_JOB_LEASE_MS,
  workerLeaseMs: WORKER_JOB_LEASE_MS,
  concurrency: CONTROL_JOB_CONCURRENCY,
  sweepMs: JOB_SWEEP_MS,
  maxQueuedJobs: MAX_QUEUED_JOBS,
  reapBatchSize: JOB_REAP_BATCH_SIZE,
  retryBaseMs: JOB_FAIL_BASE_MS,
  retryMaxMs: JOB_FAIL_MAX_MS,
  claimOffsetMax: JOB_CLAIM_MAX_OFFSET,
};

// Start with eight concurrent worker jobs; jobs beyond the pool queue with a visible position (target §4.5).
const MAX_WORKER_MACHINES = 8;
// A recreated machine must claim its job within a minute, or it is destroyed and the job reassigned.
const WORKER_START_TIMEOUT_MS = 60_000;
// Destroy pooled machines idle for fifteen minutes so the pool shrinks after load falls.
const WORKER_IDLE_TTL_MS = 15 * 60_000;
// Reconcile provider machines against rows once a minute: one list call per replica.
const MACHINE_RECONCILE_MS = 60_000;
// Bound one assignment pass; later ticks continue with the rest of the queue.
const MACHINE_ASSIGN_BATCH_SIZE = 64;
// A capability outlives start-up plus the longest worker job (history jobs stop near ten minutes, target §4.4).
const JOB_CAPABILITY_TTL_MS = 60 * 60_000;
// One tenant's history import holds at most two machines at once, so a large import cannot take the pool (target §4.4).
const MAX_RUNNING_HISTORY_JOBS_PER_TENANT = 2;
// The worker's job port, behind the http service the Fly proxy replays to.
const WORKER_JOB_PORT = 8080;
// One window buffer (16 MiB) plus the Bun runtime and model calls fit a shared CPU and 1 GiB; P2-09 revisits it.
const WORKER_GUEST = { cpu_kind: "shared", cpus: 1, memory_mb: 1024 } as const;

// A claimed worker waits a minute for its device; a device retrying behind Retry-After connects well within it.
const DEVICE_CONNECT_TIMEOUT_MS = 60_000;
// A device opens its stream right after asking for a ticket; thirty seconds covers a slow upgrade.
const STREAM_TICKET_TTL_MS = 30_000;
// Each issue purges at most this many expired tickets, so the table stays bounded by live tickets.
const STREAM_TICKET_PURGE_BATCH = 100;

export const MACHINE_POOL_POLICY = {
  maxMachines: MAX_WORKER_MACHINES,
  startTimeoutMs: WORKER_START_TIMEOUT_MS,
  idleTtlMs: WORKER_IDLE_TTL_MS,
  reconcileMs: MACHINE_RECONCILE_MS,
  assignBatchSize: MACHINE_ASSIGN_BATCH_SIZE,
  capabilityTtlMs: JOB_CAPABILITY_TTL_MS,
  jobPort: WORKER_JOB_PORT,
  guest: WORKER_GUEST,
  deviceConnectTimeoutMs: DEVICE_CONNECT_TIMEOUT_MS,
  streamTicketTtlMs: STREAM_TICKET_TTL_MS,
  streamTicketPurgeBatch: STREAM_TICKET_PURGE_BATCH,
  maxRunningHistoryJobsPerTenant: MAX_RUNNING_HISTORY_JOBS_PER_TENANT,
};

// Worker jobs order by kind first (`@server/common/jobs/assignment-order`); within a kind, equal priority keeps age order.
export const LIVE_WINDOW_PRIORITY = 1;
// A window that carries a remember request (P3-18) is what the user just asked for, so it goes before the live
// windows of the same kind; age breaks ties among requests.
export const REMEMBER_WINDOW_PRIORITY = 0;
// A remember request lives a day: the device takes it within seconds of the app's hint, and a phone that was
// off for the day is not worth a model call for a tap the user has forgotten. After it the request reads as
// failed and asking again opens a new one.
export const REMEMBER_REQUEST_TTL_MS = 24 * 60 * 60 * 1000;
// Source edits keep age order among themselves, so an older edit of a message is applied before a newer one.
export const SOURCE_CHANGE_PRIORITY = 0;
// A delete's invalidations hide memories of a message the user removed, so it ranks with the other control
// jobs; age breaks ties.
export const SOURCE_DELETE_PRIORITY = 0;
const HISTORY_JOB_PRIORITY = 0;
// A history job also ends its window range at about 4,000 messages: at about 30 input tokens a message, the token
// budget that 64 windows extract in roughly ten minutes (one 20 s call per window); P2-09 measures it.
const HISTORY_JOB_MAX_MESSAGES = 4_000;
// History run starts leave this share of MAX_QUEUED_JOBS (2,000 of 10,000) to live windows, source changes,
// suggestions and control jobs. P2-09 measured about 1.8 history jobs per 1,000 WhatsApp-shaped messages, so about
// 110 concurrent 50,000-message imports fill the queue, after which live windows answered capacity_exhausted. Live
// work must never be refused because of history; a share keeps that true for any configured queue limit.
const LIVE_QUEUE_SHARE = 0.2;
export const HISTORY_POLICY = {
  jobMaxMessages: HISTORY_JOB_MAX_MESSAGES,
  priority: HISTORY_JOB_PRIORITY,
  liveQueueShare: LIVE_QUEUE_SHARE,
};

// A recreated machine claims its job within seconds of booting, so a device waiting on it asks again after a second.
const STREAM_STARTING_RETRY_SECONDS = 1;
// Each full pool of queued jobs ahead adds about one job's length; five seconds is a first estimate until P2-09 measures it.
const STREAM_QUEUE_RETRY_SECONDS_PER_POOL = 5;
// A queued device asks again at least once a minute, so its queue position stays current.
const STREAM_RETRY_MAX_SECONDS = 60;
export const STREAM_RETRY_POLICY = {
  startingSeconds: STREAM_STARTING_RETRY_SECONDS,
  perPoolSeconds: STREAM_QUEUE_RETRY_SECONDS_PER_POOL,
  maxSeconds: STREAM_RETRY_MAX_SECONDS,
};
// A local worker answers its upgrade on loopback at once; five seconds covers a loaded development machine.
export const LOCAL_ROUTER_CONNECT_TIMEOUT_MS = 5000;

// Fixed millisecond buckets from enqueue to a started machine, up to the start timeout and beyond.
export const WORKER_ASSIGNMENT_BUCKETS_MS = [
  100, 250, 500, 1000, 2500, 5000, 10_000, 30_000, 60_000, 300_000,
] as const;

// Bound one Machines API request; a recreate also waits for the machine separately.
const FLY_MACHINES_REQUEST_TIMEOUT_MS = 30_000;
// A lease covers one update; a crashed holder's lease lapses within a minute.
const FLY_MACHINE_LEASE_TTL_SECONDS = 60;
// The Machines API wait endpoint blocks for at most sixty seconds per request.
const FLY_MACHINE_WAIT_SECONDS = 60;
// Idempotent Machines API calls retry overload and transport failures a few times with backoff.
const FLY_MACHINES_RETRY_ATTEMPTS = 4;
const FLY_MACHINES_RETRY_BASE_MS = 250;
const FLY_MACHINES_RETRY_MAX_MS = 4000;

export const FLY_MACHINES_POLICY = {
  requestTimeoutMs: FLY_MACHINES_REQUEST_TIMEOUT_MS,
  leaseTtlSeconds: FLY_MACHINE_LEASE_TTL_SECONDS,
  waitSeconds: FLY_MACHINE_WAIT_SECONDS,
  retryAttempts: FLY_MACHINES_RETRY_ATTEMPTS,
  retryBaseMs: FLY_MACHINES_RETRY_BASE_MS,
  retryMaxMs: FLY_MACHINES_RETRY_MAX_MS,
};

// One worker commit carries a whole window's derived results; 4 MiB holds the contract's memory, citation and calendar bounds.
export const COMMIT_BODY_LIMIT_BYTES = 4 * 1024 * 1024;
// apply_outbox applies this many outbox rows per run and requeues itself while rows remain.
export const APPLY_OUTBOX_BATCH_SIZE = 500;
// Stale suggestions are served until apply_outbox runs, so it ranks with the other control jobs; age breaks ties.
export const APPLY_OUTBOX_PRIORITY = 0;
// A commit's control batch follows its outbox mark within seconds; a mark this old with no apply_outbox queued or
// running lost its batch (kill -9 between the tenant and the control batch), so the reaper enqueues one (target §5.4).
export const OUTBOX_STRANDED_AFTER_MS = 30_000;
// Invalidation markers outlive twice the longest lease (target §5.1): a job that searched before a memory was
// invalidated has committed or lost its lease by then, so the marker can no longer stop a stale cache write.
export const INVALIDATION_MARKER_LEASES = 2;
// Tenants re-enqueued and markers swept per reaper sweep; later sweeps continue.
export const OUTBOX_REPAIR_BATCH_SIZE = 100;
// A clear invalidates this many of a chat's memories per claim and per tenant batch: three statements of 500 ids
// and at most 20 citations each, about 10,000 invalidation rows, so a claim ends in well under a second and the
// job yields to other work. The batch, and its outbox rows, are also what `apply_outbox` takes in one page.
export const CLEAR_MEMORIES_BATCH_SIZE = 500;
// The user is looking at the chat when they clear it, so the job ranks with the other control jobs; age breaks ties.
export const CLEAR_MEMORIES_PRIORITY = 0;
// A suggest job regenerates options a member is waiting to see, so it goes before history (target §4.1 order).
export const SUGGEST_PRIORITY = 0;
// A refine job revises a draft the user is waiting on in the composer; its kind already goes before suggestions
// and history (assignment order), so among refinements age alone decides.
export const REFINE_PRIORITY = 0;
// embed_backfill embeds this many memories per claim: one gateway call (at most 128 inputs) and one tenant
// batch of about 200 KiB of vectors at 512 dims, so a claim ends in seconds and the job yields to other work.
export const EMBED_BACKFILL_PAGE_SIZE = 100;

// Prior memories one extraction call compares a window against (target §4.1 step 6). At most 8 KiB each, 20 add
// at most 160 KiB to extract_window's 512 KiB request, beside the window's evidence.
export const MEMORY_CONTEXT_K = 20;
// Rank every active memory of the searched chats exactly up to this many: 10,000 512-dim vectors take about
// 25 ms on a local file (P3-02), so 20,000 stay near 50 ms, well inside a window job. The index's neighbours
// come from the whole tenant, so filtering them to a chat that holds a small share of it leaves few candidates
// (recall@10 0.28 when the chat held 25%); an exact ranking of the chat misses nothing, and few chats exceed it.
const EXACT_SEARCH_MAX_ROWS = 20_000;
// Above it, rank 8 × k index neighbours. vector_top_k returns at most about 200 rows (its search list), so
// 8 × MEMORY_CONTEXT_K = 160 still stays inside what the index returns.
const OWNER_SEARCH_OVERFETCH = 8;
export const OWNER_SEARCH_POLICY = {
  exactMaxRows: EXACT_SEARCH_MAX_ROWS,
  overfetch: OWNER_SEARCH_OVERFETCH,
};

// Group search (target §6.2) searches at most 16 owner tenants at once, so one search holds a bounded share of the
// tenant pool and of tenant connections however large the group is; there is no group size cap (C19).
const GROUP_SEARCH_CONCURRENCY = 16;
// Each owner's search ends after 300 ms (target §6.2) and is then reported as timed out, so one slow tenant never
// holds the group's search; the live tier measures hosted latency once P1-06 can create tenants.
const GROUP_SEARCH_TENANT_TIMEOUT_MS = 300;
// The whole fan-out ends after 2 s, the Phase 3 fan-out budget. With 16 at once and 300 ms each, even a group whose
// every owner is slow gets six rounds (96 owners) searched; owners not reached by then are reported as timed out.
const GROUP_SEARCH_DEADLINE_MS = 2_000;
// The 20 nearest shared memories, plus the target chat's own 20 (P3-05). A suggestion request carries at most 16 KiB
// (llm `generate_suggestion`), which SUGGESTION_CONTEXT_BYTES fills with the top hits by score, so more would mostly
// be dropped.
const GROUP_SEARCH_K = 20;
// Quoted memories one suggestion call reads. generate_suggestion's request is at most 16 KiB; its prompt, schema and
// envelope take 5,475 bytes and the target up to 4,000 (the legacy target bound), so 5 KiB of memories (about 25
// at a typical 200 bytes) leaves about 1.7 KiB for observed replies and the request's second JSON escaping.
export const SUGGESTION_CONTEXT_BYTES = 5 * 1024;
// Memories by source (P3-17) read the members who share a chat's conversation like a group search reads its owners,
// with the same 16 at once and 300 ms each, and the same 2 s for the whole request: the chat screen asks as the user
// scrolls, so a slow member must not hold it. Up to 100 members are read, which seven rounds of 16 within the
// deadline cover; more are reported as truncated, and the screen shows what was read (C19).
const MEMORY_SOURCES_MAX_MEMBERS = 100;
export const MEMORY_SOURCES_POLICY = {
  concurrency: GROUP_SEARCH_CONCURRENCY,
  memberTimeoutMs: GROUP_SEARCH_TENANT_TIMEOUT_MS,
  deadlineMs: GROUP_SEARCH_DEADLINE_MS,
  maxMembers: MEMORY_SOURCES_MAX_MEMBERS,
  memoriesPerSource: MEMORIES_PER_SOURCE_MAX,
};
// Memory search across a person's chats and Spaces (P3-20) reads the members sharing chats with them like a group
// search reads its owners: 16 at once, 300 ms each, the same 2 s for the request and up to 100 members, with the
// rest counted in coverage (C19). Each tenant ranks its chats like a group search does, and a page reaches the
// best 200 memories (MEMORY_SEARCH_DEPTH_MAX), so one request is bounded however many members and memories exist.
const MEMORY_ACROSS_MAX_MEMBERS = 100;
export const MEMORY_ACROSS_POLICY = {
  concurrency: GROUP_SEARCH_CONCURRENCY,
  memberTimeoutMs: GROUP_SEARCH_TENANT_TIMEOUT_MS,
  maxMembers: MEMORY_ACROSS_MAX_MEMBERS,
  owner: OWNER_SEARCH_POLICY,
  depthMax: MEMORY_SEARCH_DEPTH_MAX,
};
// The deadline for the members of one search or read of one memory: the same 2 s as a group search.
export const MEMORY_ACROSS_DEADLINE_MS = GROUP_SEARCH_DEADLINE_MS;
export const GROUP_SEARCH_POLICY = {
  concurrency: GROUP_SEARCH_CONCURRENCY,
  tenantTimeoutMs: GROUP_SEARCH_TENANT_TIMEOUT_MS,
  deadlineMs: GROUP_SEARCH_DEADLINE_MS,
  k: GROUP_SEARCH_K,
};

// How long a paused Space can still be restored after its paid access ended (C38, C49). It is owner-set policy
// that decides when paused state is deleted, so it is a named constant and never a literal in a query.
export const GROUP_RECOVERY_MS = 30 * 24 * 60 * 60 * 1000;
// Bound each call to the App Store Server API or the Play Developer API (and the token exchange before it): the
// request is a signed read the store answers in well under a second, and a longer wait only holds a webhook open.
export const STORE_REQUEST_TIMEOUT_MS = 10_000;
// The App Store Server API token lives five minutes, the shortest useful time for one request (Apple allows an hour).
export const APP_STORE_API_TOKEN_TTL_S = 300;
// A Google access token is requested for an hour, and renewed this long before it ends so one in use never lapses.
export const PLAY_TOKEN_TTL_S = 3600;
export const PLAY_TOKEN_RENEW_BEFORE_MS = 60_000;
// A store signs the time it sends an event; one dated this far ahead of this replica's clock is refused as forged.
export const STORE_CLOCK_SKEW_MS = 5 * 60_000;
// Pub/Sub's push token is Google's OpenID token; the clock may differ from Google's by this much.
export const PUBSUB_CLOCK_TOLERANCE_S = 30;
// Subscriptions whose paid period ended that one sweep asks the store about. Each is one signed read, and a store
// that cannot answer leaves the rest to the next sweep, so a backlog never blocks a lapse.
export const STORE_SWEEP_BATCH_SIZE = 25;
// After asking the store about a subscription, no replica asks again for this long: the store told it still pays
// (and the notification is late), or it could not answer. An hour keeps a store outage from becoming a request storm.
export const STORE_RECHECK_INTERVAL_MS = 60 * 60_000;
// Paused Spaces one sweep expires. One batch of statements covers all of them, so this bounds the statement size.
export const STORE_EXPIRY_BATCH_SIZE = 20;
// Notification ids are kept long enough to recognise a redelivery: both stores stop retrying within a few days.
export const STORE_EVENT_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
export const STORE_EVENT_PRUNE_BATCH_SIZE = 500;
// A store notification is one small signed message; this bounds the body a webhook reads.
export const STORE_WEBHOOK_BODY_LIMIT_BYTES = 64 * 1024;
// A store that cannot answer is believed for a day past the end of a subscription's paid period (its notification
// may only be late), then the period decides; a renewal that arrives later restores the Space within its recovery.
export const STORE_UNREACHABLE_GRACE_MS = 24 * 60 * 60 * 1000;
// After a failed billing sweep this replica waits a minute before it asks the stores again.
export const BILLING_SWEEP_RETRY_MS = 60_000;

// OpenAI's spend limit is the only LLM budget (C141), and the API keeps no record of it (C143): every call asks
// OpenAI again. A job OpenAI refuses for it is put back to run after this delay, and a request refused for it
// answers 503 with this Retry-After. Work resumes within about one delay of the owner raising the limit, with no
// step of the owner's own. A limit that stands costs one machine start per queued job per delay (a worker job
// is refused at its first call and ends at once), which the owner accepts as a should-never-happen case.
export const LLM_SPEND_LIMIT_RETRY_MS = 30_000;
// A quota refusal's Retry-After is the end of the Space's period, up to a month away, and never less than this: a store
// period that has ended while its renewal is still on its way would say a second, and a device obeying it would ask
// every second. The renewal reaches devices through the change feed, so nothing waits on this number.
export const QUOTA_RETRY_AFTER_MIN_SECONDS = 300;

// The staging plan bypass (C150) lets the owner's testers create a Space without a store purchase: its allowlist is
// the owner's own testers' phone numbers in one Fly secret. 50 numbers is far beyond a staging tester group and keeps
// the line readable, and a list this long still answers a claim with one map lookup.
export const STAGING_BYPASS_PHONES_MAX = 50;
// The plan a bypassed number gets when its entry names none: the most generous store plan, as pilot grants give
// (scripts/owner-run/grant.ts), so a tester is never stopped by a seat or message limit while testing.
export const STAGING_BYPASS_DEFAULT_PLAN = "company";
// The one deployment the bypass exists in: the `SENTRY_ENVIRONMENT` the staging Fly config sets
// (deploy/staging/api.fly.toml). Every other value, production included, has no bypass at all.
export const STAGING_ENVIRONMENT = "staging";
