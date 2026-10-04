# Local native libSQL transaction boundary

Status: **withdrawn; owner withheld approval and required causal diagnosis first (2026-10-01)**. The prior engineering consensus did not establish the underlying cause sufficiently before redesign. The [causal audit](../research/2026-10-01T00-45-41.libsql-failed-begin-causal-audit.md) now isolates the failed prepared-statement boundary, with independent public-client/native controls on Node and Bun and pinned source evidence. It does not approve or automatically revive this replacement. No application code for this proposal has been written. The approved [no-candidate receipt work](014-no-candidate-receipts.md) remains checkpointed with its strict contention test failing. The body below preserves the former proposal for history; no approval request remains active for it.

## Recommendation and blocking evidence

Use the existing native **libsql 0.5.29** engine for persistent local files, through Kysely's public SQLite dialect/driver interfaces. Execute `BEGIN IMMEDIATE`, `COMMIT` and `ROLLBACK` with native synchronous `exec`. Preserve the current `LibsqlDialect` for remote Turso URLs. Keep the public tenant/control factory return types and the existing migration, receipt digest, timeout and retry policies.

The pinned local `@libsql/client` uses a prepared statement for transaction start. After one failed `BEGIN IMMEDIATE`, the next transaction can start and read but fail to commit. Independent raw controls reproduce this on 20/20 rollback-journal and 20/20 WAL files. The isolated released client 0.18.0 still fails the same sequence with native libsql 0.5.29. Reconnect clears the simple case, but interleaving a SELECT before reconnect causes the other handle's COMMIT to fail on 20/20 rollback-journal files. A shutdown guard cannot solve that operation interaction. These are local observations, not a proved upstream diagnosis.

The senior's isolated native-`exec` controls preserve the other writer's commit after the failed start and intervening read, then permit retry: 20/20 fresh files. A public Kysely SQLite-driver subclass using that boundary also passed the two-handle transaction control on 20/20 files. Strict TypeScript structural compatibility passed. Those controls justify a concrete proposal; they do not establish application acceptance.

The native interface requires a small value adapter. Direct raw use silently rounds large read integers; a boolean binding can abort Bun in the native implementation. The isolated adapter control matches the existing local client for safe/overflow integer reads, 0/1, floats, booleans, dates and exact copied binary results. Full signed-64-bit input edge assertions remain application acceptance. Passing normalized bindings as one array argument is required: spreading a sole Buffer was observed to hit a native panic. All such controls used synthetic disposable local files, with no provider, cloud or source-account operation. [Dated research and disposable commands](../research/2026-09-30T20-25-03.local-libsql-transaction-boundary.md) record the evidence and its limits.

Primary references: [public Kysely SQLite dialect](https://kysely-org.github.io/kysely-apidoc/classes/SqliteDialect.html), [pinned Kysely 0.28.17 driver](https://github.com/kysely-org/kysely/blob/v0.28.17/src/dialect/sqlite/sqlite-driver.ts), [pinned structural database interface](https://github.com/kysely-org/kysely/blob/v0.28.17/src/dialect/sqlite/sqlite-dialect-config.ts), and [native libSQL package](https://github.com/tursodatabase/libsql-js). The implementation must use the installed pinned exports/types; current upstream documentation is supporting context, not permission to adopt a newer engine.

## Scope and lifecycle

One local dialect owns one lazy `SqliteDatabase` adapter with a validated absolute path, an initially absent native handle and a closed bit. Preparation and transaction `exec` share a synchronous private accessor: open once if absent, reject with a fixed error if closed. The driver retains this adapter, inherits Kysely's existing single-connection acquisition/release mutex and ordinary query execution, and overrides only the three transaction boundaries. Its inherited destruction closes the adapter and the same native handle, if opened; failed starts do not close or reopen it. The closed bit prevents reopening after actual adapter closure. There is no new shared/global lock, recovery retry, reconnect path or optional mode.

This lazy boundary is required by the public core driver's lifecycle: `RuntimeDriver.destroy()` does not call its underlying driver before initialization. Constructing a Kysely instance and destroying it without a query must therefore allocate no native resource. In actual tenant/control factories the first setup PRAGMA opens the handle. If initialization occurred, `close()` marks the adapter closed before native closure and is idempotent. Do not claim that Kysely's uninitialized destroy establishes a stronger lifetime contract than its public implementation; it simply has no native handle to release here.

Preserve `BEGIN IMMEDIATE` from the current libSQL driver. The default SQLite driver's deferred `BEGIN` would change writer admission. `exec` runs synchronously before each overridden method returns its resolved promise. Application transaction callbacks remain asynchronous and retain Kysely's connection ownership. Do not put an asynchronous callback inside the native package's synchronous transaction helper.

The trusted local URL boundary is an **absolute persistent file URL**, parsed with `new URL` and `fileURLToPath` only after checking the supplied spelling starts with `file:/`. Reject relative `file:` spellings, in-memory forms, search/hash parameters and non-local hosts before opening a handle. The spelling check prevents URL normalization from silently choosing a different absolute path. Accept the existing `file:${absolutePath}` fixtures and encoded absolute paths. No embedded-replica configuration or fallback to the old local client is introduced. Remote URL/auth-token validation and transport remain with the existing remote dialect.

Tenant setup retains foreign keys ON and 250ms busy timeout on the owned handle. Control setup retains WAL and foreign keys ON. The two receipt transaction callbacks retain their current 250ms PRAGMA and bounded whole-transaction BUSY retries. No extra timeout or retry policy is added. Verify that the native error's public `code` is accepted by the existing BUSY classifier. Source-change retry policy is outside this scope.

Streaming remains unsupported, matching the current `kysely-libsql` driver. No application package or test currently calls `.stream()`. The required structural `iterate` method throws a fixed unsupported error before invoking the native iterator. Principal review found that the pinned native iterator has no public return/throw cleanup and prefetches 100 rows; adding streaming here would create an unrelated lifetime problem. No native interrupt cast, draining or buffering substitute is proposed.

## Required value boundary

Ordinary queries use these rules. One binding converter has two actual callers, `all` and `run`. Inline the row/cell output mapping within `all`; there is no new single-use output-converter abstraction or generic conversion framework.

| Value | Input binding | Output row |
| --- | --- | --- |
| null/string | Pass through | Pass through |
| number | Require finite, then pass | Preserve non-integer real values; integer safety comes from safe-integer mode below |
| bigint | Require signed 64-bit bounds, then pass | Convert only within JavaScript's safe-integer bounds; throw otherwise |
| boolean | Convert to 1/0 before native FFI | SQLite's returned numeric 1/0 remains numeric |
| Date | Convert to a finite millisecond value | No implicit Date reconstruction |
| ArrayBuffer/Uint8Array | Convert to Buffer, respecting exact view offset/length | Copy native Buffer/Uint8Array bytes into an exact owned ArrayBuffer |
| undefined/unsupported object | Reject before native FFI | Reject unexpected native row/cell shape with a fixed error |

Every prepared statement enables `safeIntegers(true)` before execution, so an overflowing integer is rejected after an exact bigint read rather than rounded. Normalize all bindings into an array before executing the prepared statement, and call `statement.all(array)` or `run(array)` with that array as **one argument**. Never spread individual bindings. Retain run metadata `changes`/`lastInsertRowid` as number or bigint; Kysely already converts it to its documented bigint query metadata. Inline row conversion must narrow actual unknown objects/cells without blind casts. Preserve exact binary bytes and own the result independently of native backing storage. Unsupported parameters are rejected before statement execution; preparation can already have opened the intended database.

## Resolved files and implementation order

```text
packages/storage/
  package.json                         # direct native dependency, exact existing pin
  src/local-libsql-dialect.ts           # local dialect, driver and value adapter
  src/tenant.ts                        # local/remote dialect selection only
  src/control.ts                       # same selection, existing setup retained
tests/storage/local-libsql-dialect.test.ts
tests/storage/no-memory-receipts.test.ts # keep strict race unchanged
package.json                           # root pin, explicit test, build external
bun.lock                               # corresponding direct workspace entries
docs/plans/{006,007,014,015,016,...}     # exact gate/evidence updates
```

1. Add direct `libsql: "0.5.29"` dependencies to storage and root development dependencies. This is the native engine already resolved underneath the current client, not an engine upgrade. Install normally without patches. Root declaration is necessary for the built entrypoint's external package resolution. Add `--external libsql` beside the existing `--external kysely-libsql` backend build argument so the native package locates its platform binding correctly.
2. Add `packages/storage/src/local-libsql-dialect.ts`, importing the native default constructor and public Kysely `SqliteDialect`, `SqliteDriver`, `SqliteDatabase`, `SqliteStatement`, `DatabaseConnection` and `Driver` types. Validate the persistent-file path and create the lazy adapter without opening a native handle; pass this adapter to the base dialect and retain it for `createDriver`. The adapter's private accessor has two actual callers, `prepare` and `exec`, and defines the single ownership/closed boundary. Use explicit parameter mutability per plan004. No casts, monkeypatches, undocumented internals or dependency/generated-script edits.
3. Implement the structural statement adapter's `reader`, `all` and `run` with the value rules above. Share only binding normalization between the two execution methods and inline row/cell output mapping within `all`. The required `iterate` fails explicitly without invoking the native iterator, preserving the current unsupported-streaming boundary. Do not keep parameter arrays shared across asynchronous/reentrant lifetimes.
4. Override only the transaction start/commit/rollback methods to use the retained adapter's `exec`, which reaches the same native handle as statement preparation. Inherit connection acquisition/release, query/compiler/introspection behavior and destruction from public Kysely components. Verify each selected override against pinned declarations; do not copy the driver or introduce a custom lifecycle framework.
5. In `openTenantDatabase` and `openControlDatabase`, select the new dialect only for supplied `file:` URLs, which it validates strictly. Construct the existing `LibsqlDialect` for other URLs with the current auth-token behavior. Keep `Promise<Kysely<TenantSchema>>` and `Promise<Kysely<ControlSchema>>`, existing PRAGMAs and error cleanup. This deterministic transport selection is the integration boundary, not a caller-controlled compatibility flag. The local adapter needs no auth token.
6. Add focused real-file adapter tests and register the file in the canonical script. Keep the strict plan014 two-handle identical-job race and its original committed/duplicate, one-receipt assertions. Add only tests resolving the concrete transaction/value/lifecycle risks below; do not filter failures or enlarge limits.
7. Run the specified gates; update plans006/007/014 and this plan with exact acceptance. Commit the approved implementation after checking local history/status. The prior proposal remains visibly withdrawn. If a concrete new contradiction appears, return to the senior before changing scope.

## Code fit

This is a proposal sketch; complete structural adapter/value code is required before application acceptance.

```ts
class LocalLibsqlDriver extends SqliteDriver {
  #database: LocalLibsqlDatabase;

  constructor(database: wr<LocalLibsqlDatabase>) {
    super({ database });
    this.#database = database;
  }

  override async beginTransaction(_connection: wr<DatabaseConnection>): Promise<void> {
    this.#database.exec("BEGIN IMMEDIATE");
  }

  override async commitTransaction(_connection: wr<DatabaseConnection>): Promise<void> {
    this.#database.exec("COMMIT");
  }

  override async rollbackTransaction(_connection: wr<DatabaseConnection>): Promise<void> {
    this.#database.exec("ROLLBACK");
  }
}

export class LocalLibsqlDialect extends SqliteDialect {
  #database: LocalLibsqlDatabase;

  constructor(trustedUrl: string) {
    // Validate the absolute persistent file URL here, yielding filePath.
    const database = new LocalLibsqlDatabase(filePath);
    super({ database });
    this.#database = database;
  }

  override createDriver(): Driver {
    return new LocalLibsqlDriver(this.#database);
  }
}

// LocalLibsqlDatabase implements the public SqliteDatabase interface, with
// lazy native open, guarded exec, prepared value adapter and idempotent close.
const dialect = trustedUrl.startsWith("file:")
  ? new LocalLibsqlDialect(trustedUrl)
  : new LibsqlDialect({
      url: trustedUrl,
      ...(trustedAuthToken === undefined ? {} : { authToken: trustedAuthToken }),
    });
const db = new Kysely<TenantSchema>({ dialect });
```

The factory has a schema-specific actual caller and the adapter is schema-neutral. No application caller receives the native handle. **New** URL, binding, output-shape and lifecycle validation errors use fixed/content-free messages without SQL, bindings or credentials. Propagate existing native errors unchanged: the current calendar-head conflict classification depends on `SQLITE_CONSTRAINT_UNIQUE` and `calendar_entries.previous_entry_id` in the native message. Add the exact regression rather than replace that information. This preserves internal storage classification; it does not authorize raw error logging or exposure at public boundaries.

## Acceptance and proof boundaries

- **Failed start and independent handles:** through real factories, A holds a write transaction, B fails start, an intervening read occurs, A commits, then B commits on retry with both rows intact. Run the previously failing same-process duplicate receipt case and the existing two-process/head-CAS cases. Repeat only these contention controls enough to resolve the observed intermittence; avoid GC, sleep-based repair, larger retry counts or WAL as a substitute.
- **Same-handle ownership:** concurrent queries and transactions acquire the inherited connection; a queued read cannot execute inside another caller's transaction. Rollback preserves earlier rows and releases acquisition. No-query construction/destruction creates no file/handle. After initialization, destruction closes the one handle, double destruction is safe, failed opens leak no successfully created resource, and a failed start cannot reopen a closed adapter. Use actual driver lifecycle and deterministic barriers where needed; add no factory injection option.
- **Value safety:** exact safe integer extremes and out-of-range refusal, signed-64-bit bigint input limits, finite floats, booleans, dates, null/string, unsupported input refusal, single-blob/offset-view bytes and copied output identity. Verify Kysely affected-row/insert-ID metadata and exact native unique-conflict classification. One focused assertion verifies streaming stays unsupported. Use real bindings so a fake native interface cannot hide the prior FFI failures.
- **Persistent files and setup:** URL admission/refusal, tenant/control migrations, schema7 receipt constraints, foreign keys after repeated transactions and reopen, preserved tenant timeout and control WAL. File parse failures open no unintended database. Existing control/auth, memory/calendar projections, source changes, receipt replay and migration rollback suites must pass.
- **Engine capability:** one bounded synthetic local vector SQL probe verifies that this path still reaches the libSQL engine. There is no vector-table adoption or paid embedding call. Local results are never labelled remote Turso/vector acceptance.
- **Toolchain:** focused adapter/storage/control/assembler/composition tests; canonical `bun run test`; strict lint/root-mobile typechecks; `bun test tests/lint`; contracts/backend builds; built local backend smoke; formatting and diff checks. Socket-only sandbox restrictions may require the already authorized local-socket escalation, with no product workaround.

Remote factory construction remains on the current dialect, with no dispatch in the local test. Hosted schema7 migration, hosted contention/vector recall, live source chronology, exact extraction-input identity, attempt accounting, ACK/checkpoints, reset, calendar UI and cache freshness remain separate gates. This adapter does not make the sprint or the end-to-end suggestion flow complete. No new paid call, Fly operation, Turso mutation, native rebuild or source connection is required for this proposal.

## Former owner decision request — withdrawn

The earlier recommendation to approve this adapter is withdrawn after the owner's correction. Engineering consensus did not substitute for causal diagnosis or owner approval. Prefer a verified supported upstream repair in the existing client lane; none is established by the focused audit. Keep plan014's strict test open. This historical proposal is not implementation authorization.

## Additional limitation — 2026-10-05

[The renewed repair review](../research/2026-10-05T01-51-13.libsql-and-messenger-repair-review.md) identifies a remaining gap in this historical proposal: native exec transaction boundaries bypass failed prepared BEGIN, while ordinary prepared statements still use the pinned binding's execution/error path. The separate deferred read → failed INSERT → reported rollback control already leaves blocking state. That interaction's internal VM state has not been independently proved, but the observed behavior is sufficient to withhold a general repair claim from BEGIN-only controls. Senior and principal agree that failed DML, rollback, independent commit/retry and unchanged strict receipt races are required before accepting any candidate. This proposal remains withdrawn. The selected next step is a bounded investigation of an exact source-supported upstream cleanup candidate, not an adapter implementation or application dependency change.
