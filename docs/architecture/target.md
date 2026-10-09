# Target architecture

Status: approved direction (C94–C104), 2026-10-09. Where an older plan, skill or the code in `legacy/` conflicts with this document, this document wins. Product requirements stay in [requirements](../requirements/index.md); this file says how the system is built. Execution order is in [plan 064](../plans/064-production-rebuild.md). Banned patterns are in [anti-patterns](anti-patterns.md).

## 1. Components and sources of truth

Every piece of state has exactly one owner. Anything held in process memory is a cache that may be dropped at any moment.

| Component | Runs | Source of truth for | Must never hold |
| --- | --- | --- | --- |
| Messenger core (Go, `messenger/modules/connector-runtime`) | phone | source sessions and keys, raw message history, local chat index and search, send outbox, device sync queue | server state |
| Messenger UI (React Native, `messenger/src`) | phone | nothing authoritative; persisted drafts and local filters live in its local DB | business rules, upload orchestration |
| API (`apps/api`, Bun, stateless, ≥2 replicas) | Fly app | nothing in memory | raw message content |
| Control DB (`packages/control-db`, Turso; C101) | Turso (libSQL now, MVCC `tursodb` after P1-02b) | identity, devices, groups, memberships, assignments, entitlements, jobs, upload locks, worker machines, suggestion cache, usage ledger | raw messages, memories |
| Tenant DB (`packages/tenant-db`, libSQL on Turso, one per user) | Turso | memories, citations, supersessions, invalidations, calendar, vectors, full-text index, source identity, replyability, processing receipts, outbox | group state, caches, job state |
| Ingest worker (`apps/ingest-worker`, Bun) | one Fly Machine per job, recreated by the platform before every job (C103) | the in-flight job's raw content, in memory only | any credential except its job capability; anything after exit |
| LLM gateway (`packages/llm`) | library inside worker and API | nothing; callers write usage to the ledger | — |
| Notification relay (`apps/notification-relay`, later) | Fly app | push registrations | message content |

Authority rule: a decision that must be correct after a restart, or consistent across replicas, reads the DB row that owns it inside the transaction that acts on it. Timers, `Map`s and promise chains never decide correctness.

## 2. Package layering

```text
contracts → platform → control-db, tenant-db → llm → jobs → memory, suggest → apps/api, apps/ingest-worker
```

A package may import only packages to its left, through the package name (`@telephone/x`), and must declare each one in its `package.json`. `scripts/guard.ts` enforces this. `legacy/` is outside the graph: new code never imports it.

| Package | Contents |
| --- | --- |
| `contracts` | ArkType schemas and inferred types for HTTP, WebSocket and native boundaries. Subpaths: `primitives`, `http/*`, `ws/*`, `native/*`. No runtime dependencies except ArkType. Consumed from source. |
| `platform` | logger, errors, env loading, ids, clock, deadlines (`AbortSignal.timeout`/`any`), retry with backoff, canonical digest, metrics. No domain logic. |
| `control-db` | Turso (libSQL, later MVCC) Kysely schema, migrations, `withWriteRetry`, and one query module per aggregate (`identity`, `groups`, `assignments`, `jobs`, `machines`, `upload-locks`, `suggestion-cache`, `usage`). |
| `tenant-db` | libSQL Kysely schema, squashed migrations, `TenantPool`, fleet migrator, and query modules (`sources`, `memories`, `calendar`, `replyability`, `receipts`, `search`, `outbox`). |
| `llm` | the gateway, task and prompt registries, OpenAI adapter, embeddings, transcription and vision. |
| `jobs` | the job lifecycle on `control-db` (enqueue, claim, heartbeat, complete, fail, reap) and job capability tokens. |
| `memory` | windowed extraction, output validation (port of `legacy/packages/memory/src/validate.ts`), commit planning (pure: results → statement list), owner and group search. |
| `suggest` | replyability, context assembly, generation, refinement, cache policy. |
| `apps/api` | Hono routes, middleware, Better Auth, thin handlers, schedulers (control-job runner, reaper, machine manager, fleet migrator, outbox applier), adapters (Fly Machines, Turso Platform API). |
| `apps/ingest-worker` | one entrypoint that runs one job and exits. |

## 3. Glossary

Use these names in code. A new domain term needs a row here first.

| Name | Meaning | Legacy name(s) it replaces |
| --- | --- | --- |
| job | one durable, content-free unit of work in `control-db.jobs` | reservation, saga, continuation |
| worker job | a job whose worker receives raw content (`window`, `history`, `source_change`, `suggest`, `refine`); it runs alone on its own Fly Machine, recreated before every job (C103) | ingest reservation |
| control job | a content-free job that runs inside the API replicas (`send_email`, `provision_tenant`, `migrate_tenant`, `apply_outbox`, `source_delete`, `embed_backfill`) | saga step |
| lease generation | the per-job counter bumped by each claim; capabilities and lease operations carry it | — |
| lease | a job's time-limited claim by one worker | reservation TTL |
| fence | a per-(tenant, chat) generation number that rejects stale commits | worker fence, claim fence, resource generation |
| capability | an HMAC-signed, expiring token naming one job, given to its worker | ticket, grant, step authority |
| upload lock | which of a user's devices may stream a chat | chat lease |
| window | a contiguous range of one chat's messages processed together | batch, chunk, day job |
| source message | identity, revision and digest of one message; never its content | source ref, observation, original |
| upload receipt | the record that a window's bytes were received and validated | received manifest |
| extraction key | digest of a window's inputs plus model and prompt version, used for idempotency | seal, work key |
| result | what a job produced, committed atomically | terminal, terminal binding |
| coverage | how much of a requested retrieval was actually searched | budget refusal |
| suggestion options | the distinct alternative replies generated together for one target in one group; the user taps one into the composer (C104) | suggestion, base suggestion |

## 4. Core flows

### 4.1 Live message to memories

1. The device's sync service holds the chat's upload lock (`control-db.upload_locks`: tenant, chat, device, generation, expires_at; renewed by heartbeat).
2. The device sends `POST /v2/chats/{chat}/windows` with a content-free window descriptor (chat, sequence range, message count, digest). The API enqueues a job, idempotent on (tenant, chat, window digest). Live windows get priority over history windows.
3. The machine manager gives the job a clean machine. It recreates an idle pooled machine through a Machines API update carrying the job's capability in its environment, or creates a new machine when none is idle. Every worker machine has a pinned image digest, `restart: { policy: "no" }`, `persist_rootfs: "never"` and no volumes, so an update reboots it with fresh memory and a fresh root filesystem (C103).
4. The worker calls `claim`. The API leases the job, bumps the (tenant, chat) fence and checks entitlement and funding. It returns the fence and the job descriptor.
5. The device connects to the worker. The API routes it with `fly-replay` to the machine id, and the device authenticates with its session plus the job id. The device streams the window. The worker validates it against the contracts into an in-memory buffer capped at 16 MiB.
6. The worker embeds the window and calls `POST /internal/v2/jobs/{id}/memory-context`. The API searches the owner tenant DB and returns the top-k relevant active memories for the chat.
7. The worker runs the pipeline: normalize, extract (one LLM call per window, returning 0..k memories each with citations), validate against the admitted window, classify replyability for incoming messages in the window, and generate suggestions for replyable targets (§4.2). Context-tool calls to the device share the same WebSocket, multiplexed and budgeted per job.
8. The worker calls `commit` with the structured results: memories, citations, supersessions, invalidations, calendar entries, replyability, suggestions and usage. Results contain derived text only. The API applies them as described in §5.4.
9. The worker clears its scratch directory and exits (app-cleared). The machine stops and is marked `dirty`; it runs nothing again until the platform recreates it for its next job, and it is destroyed when it fails a recreate or idles past its TTL. If the worker crashes, the lease expires, the reaper requeues the job, and the fence bump rejects any late commit from the old worker.

Per job this is about five worker→API calls: claim, heartbeat, memory-context, group-search for suggestions, and commit. Legacy made about sixteen per message.

### 4.2 Suggestions

- **Generate.** This happens inside a job, because only workers may hold raw content. For each replyable target, the worker calls `POST /internal/v2/jobs/{id}/group-search` with the query embedding and text. The API runs the fan-out (§6.2) with membership and assignment authorization, then returns eligible memories with coverage. The worker makes one `generate_suggestion` call that returns `SUGGESTION_OPTIONS` (default 3) distinct options, and includes them in `commit` (C104).
- **Read.** `GET /v2/groups/{group}/suggestions/{target}` is one control-DB query. Authorization is membership plus assignment of the target chat. The key is (group, target, model_rev, prompt_rev), and the entry is valid when its `access_epoch` equals the group's current epoch. No tenant DB is opened on a read.
- **Regenerate.** A miss or a stale entry enqueues a `suggest` job, and the device streams the needed context to that job's worker.
- **Refine.** The magic-wand action is a `refine` job with the user's instruction. It revises the composer draft, whether that started as one of the options or as the user's own text. Its result replaces nothing in the cache. It goes to the requesting device only and fills the composer.

### 4.3 Source edits and deletes

The sync service detects an edit or delete. A delete needs no content, so it is a `source_delete` control job that invalidates only the memories citing the deleted source (C06, C33) and writes outbox rows. An edit is a `source_change` worker job. For an edit, the device streams the new revision to the worker. The worker plans invalidations for every memory citing the old revision, re-extracts the affected window, and commits invalidations, new memories, supersessions and outbox rows in one batch. Cache invalidation follows through the outbox (§5.5). Stale revision results fail the fence and digest checks.

### 4.4 Whole-history import

The sync service splits history into windows by day and token budget, oldest first, and enqueues one `history` job per run of windows. A run stops at a time budget of about 10 minutes or a token budget, so machine start-up is amortized. A job checkpoints after each committed window by updating the job's `progress` field. A retried job resumes at the last committed window. History jobs use per-tenant round-robin so one large import cannot starve other tenants, and live windows always go first.

### 4.5 Capacity

`MAX_WORKER_MACHINES` is the pool. When it is exhausted, jobs stay `queued` with a visible queue position. Enqueue rejects with `capacity_exhausted` only when queue depth passes `MAX_QUEUED_JOBS` (refinement of C11 in C97). A machine runs a new job only after the platform recreates it (C103).

## 5. Data

### 5.1 Control DB (Turso; squashed new baseline, C95, C101)

The control DB runs on Turso and is designed for optimistic concurrency, so it works on the single-writer libSQL engine today and on MVCC `BEGIN CONCURRENT` after P1-02b, with the same queries.

- **Transactions.** Write transactions are short and non-interactive. Prefer one statement or one `batch()`. Never do network I/O inside one.
- **Conflicts.** Every write goes through `withWriteRetry()`, which retries busy and conflict errors with jitter. These are `SQLITE_BUSY` on libSQL, and `Busy`/`BusySnapshot` or a "conflict" message on MVCC. A local `file:` client is closed and reopened before each retry, because the pinned native binding leaves a failed statement un-reset and it poisons later COMMITs (C89).
- **Contention.** Avoid hot rows. No global counters; per-group counters such as `access_epoch` are acceptable.
- **Ids.** Primary keys are TEXT UUIDv7. No AUTOINCREMENT, which degrades under MVCC.
- **Schema.** No triggers; enforce invariants with CHECK constraints, unique indexes and CAS `UPDATE … WHERE state = ? RETURNING`. JSON columns are TEXT validated by contracts.

Tables:

- **Better Auth:** `user`, `session`, `account`, `verification`.
- **Tenancy and devices:** `tenants(user_id PK, db_name, db_host, schema_version, state)`, `devices`, `source_accounts`, `chats(canonical identity per network enum)`.
- **Groups:** `groups`, `group_members(role: owner|admin|member)`, `group_assignments(chat or select_all)`, `groups.access_epoch`, `entitlements`, `pilot_grants`.
- **Jobs:** `jobs(id, kind, tenant_id, chat_key, group_id, idempotency_key UNIQUE, state, priority, attempt, max_attempts, lease_owner, lease_expires_at, lease_generation, run_after, progress, payload, result_summary, error_code, created_at, updated_at)`. `payload` and `result_summary` are content-free; a schema check rejects free text.
  - States: `queued → leased → succeeded | failed_retryable → queued | failed_final | cancelled`.
  - Claim is one statement: `UPDATE jobs SET state='leased', lease_owner=?, lease_expires_at=?, lease_generation=lease_generation+1, attempt=attempt+1 WHERE id = (SELECT id FROM jobs WHERE state='queued' AND run_after <= ? ORDER BY priority, created_at LIMIT 1 OFFSET ?) AND state='queued' RETURNING *`.
  - A random `OFFSET` in `0..min(queued, 8)` spreads concurrent claimers. Zero rows returned means retry.
  - Worker jobs are claimed by their own fresh machine (§4.1). Control jobs are claimed by the API replicas' control-job runner, right after a local enqueue and on a sweep tick.
- **Workers:** `upload_locks`, `worker_machines(machine_id, state, job_id, image_digest, recreated_at, created_at, destroyed_at)`. States: `creating → idle → assigned → running → dirty → assigned (after a recreate) | destroyed`. A `dirty` machine is never started without a recreate.
- **Suggestions:** `suggestion_cache(group_id, target_key, model_rev, prompt_rev, access_epoch, options, coverage, created_at, generation)` (`options` is a JSON array of `{ text }`, in the model's order) and `suggestion_dependencies(suggestion_id, owner_tenant_id, chat_key, memory_id)` with an index on (owner_tenant_id, memory_id) and on (owner_tenant_id, chat_key).
- **Accounting:** `usage_ledger(job_id, group_id, tenant_id, task, model, input_tokens, output_tokens, reasoning_tokens, cached_tokens, cost_micros, usage_known, reserved_cost_micros, created_at)`, `tenant_outbox_pending(tenant_id, since)`.

### 5.2 Tenant DB (libSQL; squashed new baseline, C95)

About fourteen tables, replacing legacy's forty-three. Ingest bookkeeping does not live here.

| Area | Tables |
| --- | --- |
| Sources | `source_messages(id, chat_key, source_message_id, revision, sent_at, sender_ref, status present\|edited\|deleted, content_digest)` |
| Memories (immutable) | `memories(id, chat_key, content, subject_ref, speaker_ref, source_start_at, source_end_at, extraction_key, model_rev, prompt_rev, created_at)`, `memory_citations`, `memory_supersessions`, `memory_invalidations`, `memory_active` (rebuildable projection) |
| Calendar | `calendar_entries` (keep the legacy CHECK constraints and timezone rules, C84/C86/C87) |
| Retrieval | `memory_vectors(memory_id PK, model, dims, embedding F32_BLOB)` with `libsql_vector_idx`; `memory_fts` (FTS5, trigram tokenizer for Chinese/Malay) |
| Processing | `replyable_messages`, `processing_receipts(extraction_key PK, result_digest, committed_at)`, `outbox(id, kind, memory_id, chat_key, created_at)`, `write_fences(chat_key PK, generation)`, `commit_guard` (see 5.4), `schema_migrations` |

### 5.3 Tenant connections and migrations

- **`TenantPool`.** An LRU of libSQL clients keyed by tenant. It caches the database token until shortly before it expires. Reads use read-only tokens. The schema is checked once per (database, schema_version) when a client is opened, never per request. Handlers never call the Turso Platform API.
- **Schema versions.** Readers accept `min_supported ≤ schema_version ≤ current`. Migrations are expand/contract: add new structures, deploy readers that tolerate both versions, then remove the old ones in a later migration.
- **Fleet migrator.** A scheduled job upgrades tenants with bounded concurrency and per-tenant receipts. It canaries about 1% first and resumes after a crash.

### 5.4 Commit (fenced, atomic, idempotent)

The API turns a worker's results into one libSQL `batch([...], "write")` against the owner tenant. The first statement is `INSERT INTO commit_guard(chat_key, expected_generation) VALUES (?, ?)`. A `BEFORE INSERT` trigger on `commit_guard` raises `ABORT` unless `expected_generation` equals `write_fences.generation` for that chat. The batch also inserts the processing receipt keyed by the extraction key, so a replayed commit is a no-op.

Sequence:

1. Mark `tenant_outbox_pending`.
2. Apply the tenant batch, which includes the outbox rows.
3. Apply cache effects and the usage ledger in one control-DB transaction, and complete the job.
4. Clear the pending mark.

The reaper re-applies the outbox for any tenant left marked. Never hold a DB transaction open while awaiting another service.

### 5.5 Cache invalidation

- **Memory invalidated or superseded:** the outbox applier deletes cache rows whose dependencies match (owner_tenant_id, memory_id).
- **Assignment removed:** delete that group's rows whose dependencies match (owner_tenant_id, chat_key).
- **Membership or entitlement changed:** increment `groups.access_epoch`. Rows with an old epoch are ignored on read and swept later.
- **Model or prompt version changed:** handled by the cache key.

There are no group-wide deletes, no cross-database two-phase commit and no barriers.

## 6. AI pipeline

### 6.1 LLM gateway (`packages/llm`)

```ts
type TaskId = "extract_window" | "classify_replyability" | "generate_suggestion" | "refine_suggestion" | "embed" | "transcribe" | "describe_media";
callStructured<T>(task: TaskId, input: r<TaskInput>, options: r<{ idempotencyKey: string; signal: AbortSignal }>): Promise<LlmResult<T>>;
type LlmResult<T> =
  | { kind: "ok"; value: T; usage: Usage }
  | { kind: "refused" | "invalid_output" | "timeout" | "rate_limited" | "provider_error"; retryable: boolean; usage: Usage };
type Usage = { known: true; inputTokens: number; outputTokens: number; reasoningTokens: number; cachedTokens: number; costMicros: number }
           | { known: false; reservedCostMicros: number };
```

- **Task registry.** A config file maps each task to its model, reasoning effort, output-token cap, timeout and prompt id. The reasoning model is `gpt-6-luna` (C81). A dated snapshot name matches its family.
- **Prompts.** Prompts live in `packages/llm/prompts/<id>.md`. The prompt revision is the first 12 hex characters of the SHA-256 of the file.
- **Retries and limits.** Jittered retries on 429 and 5xx honour `Retry-After`. There are global and per-tenant token buckets and a circuit breaker.
- **Cost and usage.** A cost table covers reasoning and cached tokens. When usage is unknown, the gateway keeps the reserved cost in the ledger and still returns a valid output (C83, AI provider failure row). It never automatically repeats a funded request.
- **Telemetry.** Content-free fields only: task, model, latency, token counts and failure reason. A rejected payload may go to the job's in-memory evaluation sink only; it is never logged.
- **Embeddings, transcription and vision.** These move here from `legacy/tests/integration/openai-*-synthetic.ts`.

### 6.2 Retrieval

- `searchOwnerMemories(db, { chatKeys, vector, text, k })` is one SQL statement joining the vector index, FTS and `memory_active`.
- `searchGroupMemories(ctx, { groupId, actor, query, k, deadline })` resolves the eligible (owner, chat) pairs from assignments, queries each owner's tenant in parallel, merges by score and returns `{ hits, coverage: { owners, ownersSearched, timedOut, truncated } }`.
  - It runs at most 16 queries at once with a 300 ms per-tenant timeout.
  - Coverage is reported to callers and stored on the cache entry. It is never a reason to refuse (requirement: bound the work and report coverage).
- Memories carry `speaker_ref` and `subject_ref`. Cross-member sharing (C18) is enabled only after this attribution lands, because other members' free text is an injection vector.

### 6.3 Evaluation

`evals/` holds JSONL datasets for English, Chinese and Malay, including code-switching, injection, timezone and long-history cases.

- **Deterministic graders:** schema, citation validity and calendar correctness.
- **LLM-judge rubric:** for suggestions.
- **Command:** `bun run eval --task <id> [--prompt <rev>] [--model <id>]` reports score and cost.
- **Gate:** a prompt or model change merges only when it meets the regression thresholds recorded in `evals/thresholds.json`.
- **Cost:** evals are the live test tier; they never run in `bun run ci`.

## 7. API conventions (`apps/api`)

- **Listeners.** Hono, with two listeners: public (`/api/auth/*`, `/v2/*`) and private Fly 6PN (`/internal/*`, `/metrics`).
- **Middleware, in order:** request id, structured access log, body size limit, app-version check (426 `upgrade_required` below `MIN_APP_VERSION`), session → `ActorContext`, error mapper.
- **Handlers.** Validate input once with the contract schema, call one domain function, and map its discriminated `kind` result to a status through one table per route.
- **Errors.** Expected outcomes are returned `kind` values. Anything thrown is unexpected: the error mapper logs it with the request id and returns 500 `{ kind: "internal_error", requestId }`. Never turn an unknown exception into a domain refusal.
- **Health.** `/health` is liveness. `/ready` pings the control DB.

## 8. Contracts

- Request schemas are closed (`"+": "reject"`).
- Clients parse responses with `parseResponse(schema, data)`. It drops undeclared keys and turns an unknown `kind` into `{ kind: "unsupported" }`, so the server can add fields and kinds without breaking installed apps.
- Shared primitives live once in `contracts/primitives.ts`: ids, bounded UTF-8 strings, SHA-256 hex, chat and source refs, network enum.
- CI snapshots each schema as JSON Schema. A breaking diff needs a new route version.

## 9. Observability

- **Logging.** `platform/logger` writes JSON lines. Event names are dotted lowercase constants. Field names come from an allowlist of ids, kinds, counts, durations, error class and error code. Unknown fields throw in tests and are dropped in production. This is how "no raw logs" is met: there are logs, and they cannot carry content.
- **Correlation.** Request ids propagate API → worker → device context calls.
- **Metrics.** Job states, queue depth and age, lease expiries, LLM latency, tokens and cost, tenant pool hit rate, and retrieval coverage.
- **Crash reporting.** Sentry on the mobile app and both services, with message content scrubbed, pending the owner's answer to Q56. Adoption is in plan 064 P1-01 and M2a.

## 10. Mobile

### Native core (Go)

| Call | Returns |
| --- | --- |
| `listChats({ cursor, limit })` | chat key, network, title, avatar, last event, unread count |
| `readTimeline({ chatKey, beforeSeq, limit })` | one chat's events, using `local_event_chat_sequence` |
| `searchMessages({ query, chatKey?, cursor })` | matches from FTS5 with unicode61 and trigram tokenizers |
| `getProfiles({ refs })` | profiles for the given refs |

- **Change events** carry `{ chatKeys, maxSequence }`.
- **Database access.** One writer and a pool of WAL readers. Reads do not take the runtime mutex.
- **One schema** generates the Go structs, the TS types and the bridge dispatcher. The bridge has one generated `call(method, json)` instead of 26 hand-written methods in each of Swift and Kotlin.

### Sync service (Go)

It owns the upload lock, the window planner, a durable device job queue, the long-lived context WebSocket and source-change detection. The UI only reads its status.

### UI (React Native)

| Concern | Choice |
| --- | --- |
| Navigation | expo-router: `chats/`, `chats/[chatKey]`, `connections/`, `groups/[id]`, `settings/` |
| Data loading | TanStack Query, keyed by (connection, generation, chat) and invalidated by native change events |
| Lists | FlashList (inverted for the timeline) |
| Code layout | feature folders: `features/<x>/{screens,components,hooks,api.ts}` |
| Local DB | one versioned expo-sqlite DB for filters, drafts and pending operations |

### Notifications and background work

| Platform | Mechanism |
| --- | --- |
| iOS | APNs relay plus a Notification Service Extension sharing an App Group database; BGAppRefresh/BGProcessing for catch-up |
| Android | FCM data messages, a foreground service for the connector, WorkManager for uploads |

### Data at rest (C102)

Protection is OS-level only, with the hardening checklist in plan 064 M6. There is no app-level database encryption.

## 11. Deployment

- One Dockerfile with two targets (`api`, `ingest-worker`) on `oven/bun:<packageManager version>`, pinned by digest.
- The Fly app `api` runs at least 2 machines with no autostop. Its `release_command` migrates the control DB.
- Worker machines are created, recreated and destroyed only by the machine manager through the Machines API.
- Secrets come from Fly secrets per environment. Each service validates its environment with one ArkType `Env` schema, which also generates `.env.example`.
- The control DB is a Turso database: libSQL now, a `tursodb` MVCC database after P1-02b. Locally and in CI it is a local file.
- Fly provisioning stays deferred and no money is spent (C70/C71/C73/C80) until the user lifts that.
