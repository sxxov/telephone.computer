# Local libSQL transaction-start recovery

Status: **proposal; senior recommendation recorded, planning sibling review and explicit owner approval pending**. This adds a library lifecycle boundary outside [plan014](014-no-candidate-receipts.md). `agents.md` requires explicit approval for out-of-convention code and new recovery helpers. No application recovery code has been written. The approved receipt implementation is checkpointed with its strict failing test intact.

## Blocking fact and evidence

Pinned `@libsql/client` 0.15.14, `libsql` 0.5.29 and `kysely-libsql` 0.7.1 reproduce this sequence on a disposable local file:

1. Client A starts a write transaction and inserts a row.
2. Client B attempts `BEGIN IMMEDIATE` and receives `SQLITE_BUSY`.
3. A commits.
4. B starts a new write transaction, reads the row, and repeatedly fails at `COMMIT` with `SQLITE_BUSY`, even after the existing bounded transaction retries.

The senior reproduced this without Kysely, storage code or the Bun test fixture. Twenty fresh rollback-journal databases and twenty WAL databases each reproduced the later commit failure. The public pinned SQLite client's `reconnect()` cleared the failing state in all corresponding controls. Forced GC and WAL did not solve it. The mechanism inside the native binding is not proved; the failed-start/reused-connection behavior is proved. Do not describe this as an application digest or receipt conflict.

The pinned local client transfers its cached native connection to a transaction after a successful start, then opens a fresh connection on later use. `busy_timeout` resets to zero. The existing 250ms setting now runs on the actual receipt transaction connection, which is valid but insufficient for this failed-start case. Foreign keys default to ON in the pinned local engine: direct initial, post-transaction and reconnect checks return 1, and the senior's orphan insert is rejected. Do not infer that foreign keys silently switched off.

Official [timeout configuration PR345](https://github.com/tursodatabase/libsql-client-ts/pull/345) addresses persistent busy-timeout configuration. It is not proof of a fix for this failed-start behavior. [Issue350](https://github.com/tursodatabase/libsql-client-ts/issues/350) reports native handle retention on 0.15.15; it is a separate lifecycle concern, not an authoritative diagnosis of this race. No release is currently verified to fix our reproduction. WAL also has its own engine-version constraints in [SQLite's documentation](https://www.sqlite.org/wal.html); it is not a candidate fix here.

## Pickable proposals

**A — recommended: a narrow shared adapter extension.** Keep the pinned client/dialect and public Kysely factory types. Recover only after the driver's local transaction start throws an actual `LibsqlError` with code `SQLITE_BUSY`. Use the public pinned `client.reconnect()` before propagating the original start error into the existing caller policy. This extends the adapter at its public driver boundary; it does not patch a dependency, monkeypatch an instance or add a global serialization/retry policy.

**B — verified official release first.** Leave plan014 gated and adopt a released compatible client/native combination only after it passes the exact failed-start reproduction and the existing storage checks. The timeout PR alone does not satisfy that evidence requirement. No qualifying release is established yet.

**C — defer local multi-handle support.** Explicitly revise acceptance to permit only the two-process proof, retaining this same-process operational limitation. This changes the reviewed requirement and is not recommended. Never silently filter or weaken the strict test.

Proposal A carries an explicit pinned dependency assumption: the public interface documents reconnect after close, while the pinned file implementation also closes/reopens an open cached connection, as the raw controls verify. This proposal uses that pinned open-client behavior. Its implementation is asynchronous even though the public type says void, so await reconnect to catch asynchronous recovery failure and complete recovery before returning BUSY. Calling close first would invoke the documented abort-all-operations semantics and is not proposed. Confirm surviving independent transactions and caller operations in tests. The extension remains private and internal; broader deployment or an upgrade requires checking that assumption again.

## Resolved files and steps for A

1. Add `packages/storage/src/libsql-dialect.ts`. Use the already direct-pinned storage dependency `@libsql/client`0.15.14 and public `LibsqlDialect`, `LibsqlDriver`, `LibsqlConnection` exports. Define one private recovering driver and one exported schema-neutral dialect. This integration has two actual factory callers and serves both receipt writers, control writes, migrations and calendar/source transaction starts.
2. The dialect creates and retains one client, passes it to the base dialect and returns the recovering driver with `closeClient:true`. The existing Kysely `destroy()` continues to own client closure; no second ownership object, WeakMap, optional mode or exposed client is introduced. Keep the existing factory return types `Promise<Kysely<TenantSchema>>` and `Promise<Kysely<ControlSchema>>`.
3. Override only driver `beginTransaction`. Delegate once to the existing base method. Recover only the exact local failed-start case; preserve the original error when recovery succeeds. If reconnect itself throws, raise a fixed non-BUSY `Local database connection recovery failed` error so receipt retries cannot continue with a broken handle. There is no reconnect after a successful start, commit/rollback error, constraint error or remote HTTP/WebSocket error.
4. Replace only the dialect import/construction in `packages/storage/src/tenant.ts` and `packages/storage/src/control.ts`. Preserve their current PRAGMAs, control WAL policy, receipt transaction timeout and all existing bounded retry limits. The new driver restores a usable local handle; it does not itself retry or promise a persistent timeout on every future connection. Source-change operations still have their separate no-retry operational gate.
5. Add `tests/storage/libsql-dialect.test.ts` and register it in `package.json`. If the root test imports first-party client types/errors directly, declare the exact existing 0.15.14 as a root dev dependency and update only that workspace lock entry. Keep production versions unchanged. No test injection option is added to an application factory.
6. Keep the strict plan014 race. Add the raw failed-start fixture through the real driver/factories, control local smoke, FK checks after repeated transactions, close/reopen, and surviving independent transaction checks. Verify remote/no-reconnect, non-BUSY and reconnect-failure behavior with typed spies on the public driver/connection methods. Narrow the returned driver through the actual exported LibsqlDriver class before using its public client; do not cast or add a factory injection hook. Construct the real remote client without dispatching network requests. Unexpected operations fail instead of silently returning success. Test reconnect failure stops caller retries. Do not use GC, delays, increased retry counts or a shared lock to make the race pass.
7. Run focused storage/control/assembler/composition checks, lint, root/mobile typecheck, six lint tests, canonical suite, builds, formatting and diff checks. Rerun only the raw/strict contention cases enough to resolve the previously intermittent failure. Update plans006/007/014, this plan and the ledger with exact evidence, then commit the approved implementation. No paid call, cloud mutation, native rebuild or source ACK belongs to this scope.

## Code fit

This is proposed code, not implemented application code:

```ts
class RecoveringLibsqlDriver extends LibsqlDriver {
  override async beginTransaction(
    connection: wr<LibsqlConnection>,
    settings: r<TransactionSettings>,
  ): Promise<void> {
    try {
      await super.beginTransaction(connection, settings);
    } catch (error: unknown) {
      if (
        error instanceof LibsqlError &&
        error.code === "SQLITE_BUSY" &&
        this.client.protocol === "file"
      ) {
        try {
          await this.client.reconnect();
        } catch {
          throw new Error("Local database connection recovery failed");
        }
      }
      throw error;
    }
  }
}

export class RecoveringLibsqlDialect extends LibsqlDialect {
  #client: Client;

  constructor(config: r<Config>) {
    const client = createClient(config);
    super({ client });
    this.#client = client;
  }

  override createDriver(): Driver {
    return new RecoveringLibsqlDriver(this.#client, true);
  }
}
```

Tests can inspect the public driver returned by `createDriver()`; production factories expose only Kysely. The implementation must check actual pinned TypeScript compatibility and parameter-intent lint rather than use casts to force this sketch to compile.

## Limits and later gates

This recovery cannot establish hosted migration, live source chronology, exact extraction input identity, provider attempt accounting, ACK/checkpoints or destructive reset. It does not fix the separate reported transaction-owned native handle retention. Preserve these as gates; do not convert local receipt acceptance into full ingest or product-flow acceptance.
