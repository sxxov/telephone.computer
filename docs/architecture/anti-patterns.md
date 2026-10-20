# Banned patterns

Each entry below happened in this repository (in the v1 code under `legacy/`, deleted at P3-08) and made it unshippable. Before committing, check your change against this list. "Enforced by" names the mechanical check; when it says "review", the orchestrator rejects the change by hand.

New code means everything outside the files listed in `tooling/legacy-files.json`.

---

### AP-01 Authority in process memory

- **Seen:** `legacy/packages/control/src/ingest-reservations.ts`. The `#owners`, `#starting` and `#expiryTimers` maps decided who held a reservation. A reservation missing from this process's map was refused, and every boot quarantined every active reservation in the database. Separately, `groups.ts` serialized all group writes through one in-process promise chain.
- **Rule:** the database row is the authority, read and changed inside the transaction that acts on it. In-memory structures are caches that may vanish at any time. The system must behave identically with 2 API replicas and after `kill -9`.
- **Instead:** a `jobs` lease with a fence, a CAS `UPDATE … RETURNING`, unique and partial indexes, and the reaper.
- **Enforced by:** the two-replica e2e test (P1-11). Lint `no-restricted-syntax` bans `setTimeout`/`setInterval` in `packages/server/{api,ingest-worker,notification-relay}/**`, except in their `src/schedulers/**`. Review.

### AP-02 Built but not wired

- **Seen:**
  - `applyFencedSourceChange` (source edits and deletes) had no production caller.
  - `IngestRecycleManager` was never constructed and no worker slot was ever registered, so the pool could only drain.
  - Calendar readers and `no-candidate.ts` were reachable only from tests.
  - Embeddings existed only under `tests/`.
- **Rule:** a capability is done only when an app entrypoint reaches it and an integration or e2e test exercises it through the public interface.
- **Instead:** wire first, using a thin vertical slice; then deepen.
- **Enforced by:** `knip` (unused files and exports) in `bun run ci`. P0 cards cite the reaching entrypoint.

### AP-03 Refusal caps instead of bounded progress

- **Seen:**
  - 8 context calls per machine lifecycle.
  - `over_budget` at 100 memories per chat, which permanently stopped extraction.
  - Suggestions returned `null` above 8 memories.
  - Work was silently dropped when 4 tasks were in flight.
  - One suggestion read was refused above 33 tenants.
- **Rule:** a limit bounds one unit of work. It does not cap the product. Paginate, split into more jobs, take the top-k, or return a partial result with `coverage`. A hard refusal needs a decision id in a comment next to it and a test that asserts the refusal is user-visible.
- **Enforced by:** review. `guard` rejects the identifiers `over_budget` and `exceeds budget` outside the files listed in `tooling/legacy-files.json`.

### AP-04 Swallowed errors and silent drops

- **Seen:**
  - `catch { return 409 reservation_unavailable }` in `http.ts`.
  - 67 bare `catch {` blocks.
  - `.catch(() => {})` on expiry and replacement.
  - `if (tasks.size >= 4) return;` after acknowledging the upload.
  - Startup errors replaced by one fixed message.
- **Rule:** never catch without either handling a specific, named error or rethrowing with `cause`. Unexpected errors reach the boundary handler, which logs them and returns 500. Never acknowledge work you will not do.
- **Enforced by:** lint bans a catch clause without a binding, `@typescript-eslint/only-throw-error`, `no-floating-promises` and `no-misused-promises`. Review.

### AP-05 Chatty choreography and I/O inside transactions

- **Seen:**
  - About 16 worker→control RPCs and 3 sequential LLM calls per message.
  - Remote interactive transactions holding the tenant write lock across network round trips.
  - A tenant read inside a control transaction.
- **Rule:** claim, then local work, then one atomic commit. Never await another service, the network or an LLM while a DB transaction is open. Write in batches, never row by row with `await` inside a loop.
- **Enforced by:** review. Query modules use single statements or `batch()`. Better Auth's adapter is the only interactive transaction (plan064 P1-02).

### AP-06 Re-proving the world

- **Seen:**
  - An 11-table authorization join re-run up to 3× per step.
  - Inputs validated in both the handler and the service.
  - `JSON.parse(JSON.stringify(x))` used to clone validated input.
  - A tenant identity check copied 21 times.
- **Rule:** validate once at the boundary, then pass the typed value as `r<T>`. Authorize once per request with `ActorContext`, or once per job with a capability.
- **Enforced by:** lint bans `structuredClone` and `JSON.parse(JSON.stringify(...))` outside `packages/server/common/platform`. Review.

### AP-07 God files and god functions

- **Seen:** examples from legacy:

  | Code | Size |
  | --- | --- |
  | `ingest-reservations.ts` | 8,896-line class |
  | `observedWorkStep` | 864-line function |
  | `createIngestServer` | 1,668-line closure |
  | `MessengerHome` | 2,070-line component |
  | `storage/observed-work.ts` | `import`s at line 3639 |

- **Rule:** source files at most 400 lines, functions at most 80 lines, cyclomatic complexity at most 15, nesting depth at most 4. Test files at most 800 lines.
- **Enforced by:** lint `max-lines`, `max-lines-per-function`, `complexity` and `max-depth`. The legacy ratchet list may only shrink.

### AP-08 Fake package boundaries

- **Seen:**
  - 59 relative imports like `../../storage/src/x.js`.
  - A cycle running storage → suggest → memory → storage.
  - Undeclared dependencies.
  - Production importing built `dist` while tests imported `src`.
- **Rule:** import other packages only by name, through their `exports`, and only when declared in `package.json`. Follow the layering in [target §2](target.md#2-package-layering).
- **Enforced by:** `guard` (layering and declared dependencies). Lint `no-restricted-imports` bans `**/packages/*/*/**`, `../../*/src/**`, `../../../*/src/**`, `../../../../*/src/**`, `../../../packages/*/*/**`, `**/legacy/**`, `legacy/**` and `legacy-*`.

### AP-09 Test-only code in production, production code in tests

- **Seen:**
  - Control migration 017 created a production table used only by test fixtures.
  - Test-only exports such as `renewChatLease` and `advanceLocalTenantSchema16`.
  - The libSQL patch for a test lane shipped as a production dependency.
  - Embeddings, transcription and vision code lived only in `tests/`.
- **Rule:** tests reach code through public interfaces and inject fakes through parameters. Production schemas contain no test tables. Capabilities live in packages.
- **Enforced by:** `knip`. `guard` rejects `fixture`, `planned_local` and `synthetic` identifiers in `packages/**`.

### AP-10 Tests locked to choreography

- **Seen:**
  - A 6,753-line test file whose first test starts at line 1,939.
  - Tests pinning exact RPC sequences, request hashes and `BEGIN` contention.
  - `openTenant` re-implemented in 21 files.
  - 75 hard-coded `/private/tmp` paths.
  - A test list maintained by hand.
- **Rule:**
  - Assert behaviour through public interfaces.
  - Shared builders live in `tests/support/`.
  - Use temporary directories from `testTmpRoot()` and `makeTempDir()` (`tests/support/tmp.ts`), and remove them when the test ends.
  - Tests are discovered by tier suffix (`.unit`, `.db`, `.e2e`, `.live` before `.test.ts`).
  - Live tests skip unless `LIVE_TESTS=1`.
- **Enforced by:** lint `max-lines` for tests. `guard` checks tier suffixes, `/private/tmp` and the live-test gate.

### AP-11 Closed response schemas on clients

- **Seen:** 281 `"+": "reject"` schemas, with the app calling `.assert()` on server responses. Any new response field would break every installed app.
- **Rule:** requests are strict; responses go through `parseResponse()` (target §8).
- **Enforced by:** `guard` rejects `.assert(` on a value named `response`/`payload` in `packages/client/messenger/src` (plan064 P0-10). JSON Schema snapshots in CI (P0-05).

### AP-12 Hard-coded policy and network specifics

- **Seen:**
  - The literal `'whatsapp'` inside authorization queries, even though Instagram and Messenger are core networks.
  - Inline TTLs (120 s), timeouts (30 s, 5 s) and caps.
  - A hostname regex that rejected regional Turso hosts.
- **Rule:** limits live as named constants, each with a one-line rationale, in the `limits.ts` of the package or app that owns them (target §12). Limits the app must also know live in `packages/common/contracts/limits.ts`. Libraries receive operational limits as parameters. The network is the `Network` enum from contracts; queries never name a network.
- **Enforced by:** review.

### AP-13 Hand-rolled infrastructure

- **Seen:**
  - An 809-line `if (pathname === …)` router.
  - Three copy-pasted raw-`fetch` OpenAI clients with no retries.
  - A `SQLITE_BUSY` retry loop copied five times.
  - A 10 ms busy-poll for a socket.
  - Ten hand-rolled `Promise.race` deadlines.
- **Rule:** use the standard or platform piece:

  | Need | Use |
  | --- | --- |
  | HTTP routing | Hono |
  | LLM calls | `packages/server/common/llm` |
  | Durable work | `packages/server/common/jobs` |
  | Deadlines | `AbortSignal.timeout` / `AbortSignal.any` |
  | Retries | `platform/retry` |
  | Waiting | events and promises, never polling. Schedulers under `packages/server/*/src/schedulers/` may run periodic sweeps (reaper, control jobs, machine manager). A device waiting for a queued job retries with the server's `Retry-After` and bounded attempts (target §4.1 step 5) |

- **Enforced by:** lint bans `fetch(` in `packages/server/common/{memory,suggest}` and in `packages/server/{api,ingest-worker,notification-relay}/**` outside adapters. Review.

### AP-14 No logs

- **Seen:** 10 `console.*` calls in the whole backend and no request ids. "No raw logs" was read as "no logs".
- **Rule:** log every boundary outcome with `platform/logger` (allowlisted fields only, target §9). Never log message content, prompts or model output.
- **Enforced by:** lint bans `console.*` outside `packages/server/common/platform` and `scripts/`. The logger rejects unknown fields in tests.

### AP-15 Prose as evidence

- **Seen:** ledger entries such as "All ten native projections persist… 6known/0unknown/0in-flight". There were 316k words of docs to 138k words of code, and the suite was "not canonical-green".
- **Rule:** evidence is
  - `bun run ci` green,
  - the phase's named load or e2e scenario passing, and
  - metrics.

  A ledger entry is at most 5 lines and names the commit. Plans hold tasks and decisions, not narratives.
- **Enforced by:** SOP in `agents.md`. Review.

### AP-16 Mutability misuse

- **Seen:**
  - About 75% of `wr<>` uses wrapped database handles to escape type friction, not because the function wrote the data.
  - Callers made defensive copies instead of trusting `r<>`.
  - Inferred lambda parameters were annotated to satisfy a presence-only rule.
- **Rule:** follow Tielot semantics ([ownership requirements](../requirements/ownership-and-performance.md)):
  - Parameters are readonly by default.
  - Use `wr<T>` only when the function writes that argument.
  - Use `re<T>` only when it writes nested fields but not the top level.
  - `wr.unsafe<T>` is the explicit, commented, greppable way to mutate `r` data to avoid a copy.
  - Infrastructure handles are allowlisted and need no wrapper.
- **Enforced by:** `@typescript-eslint/prefer-readonly-parameter-types` with the `r`/`wr`/`re` allowlist, plus `telephone.computer/wr-must-write`.

### AP-17 Invented jargon

- **Seen:** names such as seal, admit, terminalize, kernel, material, saga, barrier, continuation, terminal binding and slot generation. Reviewers could not tell what the code did.
- **Rule:** use the names in the [glossary](target.md#3-glossary). A new domain term needs a glossary row in the same commit.
- **Enforced by:** review.

### AP-18 Per-item AI calls without context

- **Seen:**
  - One extraction call per message, returning at most one memory, with every prior memory as context.
  - Replyability classified with no surrounding messages.
  - Retrieval by recency only, with no relevance.
- **Rule:**
  - Extract per window, returning 0..k memories, with the top-k relevant prior memories as context.
  - Classify replyability in batches, using the window as context.
  - Retrieve with vectors plus FTS.
  - Every prompt or model change passes `evals/`.
- **Enforced by:** the eval gate (P1-10). Review.

### AP-19 Expensive setup per request

- **Seen:** every tenant DB open made 2 Turso Platform API calls, minted a full-access token and ran about 10 schema-introspection queries. A suggestion read could do this 33 times.
- **Rule:** only `TenantPool` opens tenant DBs. Handlers never call provider management APIs.
- **Enforced by:** lint bans importing `packages/server/api/src/adapters/turso-platform` anywhere except `packages/server/api/src/main.ts`, which injects it into `TenantPool` and the provisioning job (plan064 P1-06).

### AP-20 Exact version gates and frozen fingerprints

- **Seen:** `schema_version = 16` checks, so any migration made every tenant "not ready". A migration aborted on a schema fingerprint. The migration list was duplicated three times.
- **Rule:** use version ranges, expand/contract migrations, one migration list, and the fleet migrator.
- **Enforced by:** review. A tenant-db test runs N−1 readers against N.

### AP-21 UI owning business logic and concurrency

- **Seen:**
  - Seven `useRef` run counters, ten `JSON.stringify` scope keys and `AbortController` refs in one component.
  - A 968-line upload orchestration function called from the UI.
  - The context responder lived only while a screen was mounted, for 30 s.
- **Rule:** components render and dispatch only. Data comes from TanStack Query hooks. Orchestration lives in the Go sync service or in pure `domain/` modules with unit tests.
- **Enforced by:** lint `max-lines-per-function`. Review.

### AP-22 Sampling instead of a read model

- **Seen:** the chat list was "up to 6 accounts × 40 events". A conversation filtered the account-wide last 40 events, so quiet chats showed as empty. The UI said "Refresh sample".
- **Rule:** native APIs page real data (`listChats`, `readTimeline`). The words sample, window depth and account window do not appear in UI code.
- **Enforced by:** `guard` greps `packages/client/messenger/src` for those words.

### AP-23 Scope shrinking without a record

- **Seen:** features were narrowed to whatever the current single-flow proof needed (cross-member sharing refused, WhatsApp only) without a decision row.
- **Rule:** if a task cannot meet its card, stop. Write the blocker in the plan and ask. Never deliver a narrower behaviour silently.
- **Enforced by:** SOP.

### AP-24 One-off UI

- **Seen:** three design reviews (2026-10-18…21): six search bars, six selection marks, eight hand-built icon buttons, eleven callout shapes, icon sizes from thirteen values, 164 platform branches in 82 feature files. 44 of the 59 round-3 comments re-raised earlier ones, because each was fixed on the one screen it was left on.
- **Rule:** a feature screen composes kit components from `src/ui` and passes data. It does not choose sizes, colours, spacing, emphasis or shadows, branch on the platform, use React Native or native UI primitives directly, or define a component that does a kit job. A missing variant is added to the kit, with a catalogue entry, in the same change ([ui-library.md](ui-library.md)).
- **Enforced by:** lint and the UI ratchet in `guard` (plan064 UL-03), kit contract tests, review.
