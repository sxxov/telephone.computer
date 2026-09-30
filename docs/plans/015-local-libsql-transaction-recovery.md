# Local libSQL transaction-start recovery

Status: **A withdrawn; plan016's replacement request also withdrawn**. The final senior interleaving check found a material correctness hazard after the initial senior/principal recommendation. The owner subsequently required causal diagnosis before considering replacement; [the 2026-10-01 audit](../research/2026-10-01T00-45-41.libsql-failed-begin-causal-audit.md) now records that evidence. No owner approval is requested for A. This adds a library lifecycle boundary outside [plan014](014-no-candidate-receipts.md). `agents.md` requires explicit approval for out-of-convention code and new recovery helpers. No application recovery code has been written. The approved receipt implementation is checkpointed with its strict failing test intact. The earlier proposal below is preserved for review history, not implementation authorization.

## Blocking fact and evidence

Pinned `@libsql/client` 0.15.14, `libsql` 0.5.29 and `kysely-libsql` 0.7.1 reproduce this sequence on a disposable local file:

1. Client A starts a write transaction and inserts a row.
2. Client B attempts `BEGIN IMMEDIATE` and receives `SQLITE_BUSY`.
3. A commits.
4. B starts a new write transaction, reads the row, and repeatedly fails at `COMMIT` with `SQLITE_BUSY`, even after the existing bounded transaction retries.

The senior reproduced this without Kysely, storage code or the Bun test fixture. Twenty fresh rollback-journal databases and twenty WAL databases each reproduced the later commit failure. The public pinned SQLite client's `reconnect()` cleared the failing state in all corresponding controls. Forced GC and WAL did not solve it. The mechanism inside the native binding is not proved; the failed-start/reused-connection behavior is proved. Do not describe this as an application digest or receipt conflict.

The pinned local client transfers its cached native connection to a transaction after a successful start, then opens a fresh connection on later use. `busy_timeout` resets to zero. The existing 250ms setting now runs on the actual receipt transaction connection, which is valid but insufficient for this failed-start case. Foreign keys default to ON in the pinned local engine: direct initial, post-transaction and reconnect checks return 1, and the senior's orphan insert is rejected. Do not infer that foreign keys silently switched off.

Official [timeout configuration PR345](https://github.com/tursodatabase/libsql-client-ts/pull/345) addresses persistent busy-timeout configuration. It is not proof of a fix for this failed-start behavior. [Issue350](https://github.com/tursodatabase/libsql-client-ts/issues/350) reports native handle retention on 0.15.15; it is a separate lifecycle concern, not an authoritative diagnosis of this race. An isolated Luna probe also tested the official stable client0.18.0 with resolved native libsql0.5.29 in `/private/tmp/libsql-reconnect-probe`, leaving application dependencies unchanged. After the failed start, the next start and SELECT succeeded but COMMIT failed with `SQLITE_BUSY: cannot commit transaction - SQL statements in progress`; retrying with an INSERT also failed at COMMIT. That release does not fix the sequence. [Upstream package metadata](https://github.com/tursodatabase/libsql-client-ts/blob/main/packages/libsql-client/package.json) and [SQLite client source](https://github.com/tursodatabase/libsql-client-ts/blob/main/packages/libsql-client/src/sqlite3.ts) are the primary references. No release is currently verified to fix our reproduction. WAL also has its own engine-version constraints in [SQLite's documentation](https://www.sqlite.org/wal.html); it is not a candidate fix here.

## Pickable proposals

**A — withdrawn: a narrow shared adapter extension.** Keep the pinned client/dialect and public Kysely factory types. Recover only after the driver's local transaction start throws an actual `LibsqlError` with code `SQLITE_BUSY`. Use the public pinned `client.reconnect()` before propagating the original start error into the existing caller policy. This extends the adapter at its public driver boundary; it does not patch a dependency, monkeypatch an instance or add a global serialization/retry policy. The final independent-operation control below shows why this alone is insufficient.

**B — verified official release first.** Leave plan014 gated and adopt a released compatible client/native combination only after it passes the exact failed-start reproduction and the existing storage checks. The timeout PR alone does not satisfy that evidence requirement. No qualifying release is established yet.

**C — defer local multi-handle support.** Explicitly revise acceptance to permit only the two-process proof, retaining this same-process operational limitation. This changes the reviewed requirement and is not recommended. Never silently filter or weaken the strict test.

Proposal A carries an explicit pinned dependency assumption: the public interface documents reconnect after close, while the pinned file implementation also closes/reopens an open cached connection, as the raw controls verify. This proposal uses that pinned open-client behavior. Its implementation is asynchronous even though the public type says void, so await reconnect to catch asynchronous recovery failure and complete recovery before returning BUSY. Calling close first would invoke the documented abort-all-operations semantics and is not proposed. Confirm surviving independent transactions and caller operations in tests. At the recovery decision, require the client still to be open: an in-flight failed start must never reopen a client after Kysely destruction. The verified claim is limited to persistent local file databases passed through the two URL/authToken factories; in-memory files and embedded replicas remain unverified. No unused mode flag is introduced. The extension remains private and internal; broader deployment or an upgrade requires checking that assumption again.

### Final interleaving finding

Senior raw controls with twenty fresh rollback-journal files each show: A holds a write transaction; B's start fails BUSY; B then performs a SELECT before reconnect; B reconnects; A's COMMIT now fails BUSY. Without the interleaved SELECT, reconnect permits A's COMMIT. Without the failed start, the interleaved SELECT also permits A's COMMIT. The same interaction was reproduced with an independent transaction on the same client. WAL survives that interleaving but does not solve the original failed-start reuse control. These results prevent a general safety claim for A. The driver's nested awaits permit another operation to reach the failed cached handle before its catch resumes. A closed-client guard solves the separately identified shutdown resurrection risk, but does not solve this interleaving.

Next review must choose a real operation-isolation boundary or a direct native transaction boundary that avoids prepared-statement poisoning. Per-client acquisition/release isolation would be broader new scope requiring explicit approval; it must not silently become a global lock or bigger retry limit. A direct native libSQL/Kysely path remains a research proposal until public API fit and exec-based transaction controls are verified. No such application change is approved or implemented.

## Resolved files and steps for A

1. Add `packages/storage/src/libsql-dialect.ts`. Use the already direct-pinned storage dependency `@libsql/client`0.15.14 and public `LibsqlDialect`, `LibsqlDriver`, `LibsqlConnection` exports. Define one private recovering driver and one exported schema-neutral dialect. This integration has two actual factory callers and serves both receipt writers, control writes, migrations and calendar/source transaction starts.
2. The dialect creates and retains one client, passes it to the base dialect and returns the recovering driver with `closeClient:true`. The existing Kysely `destroy()` continues to own client closure; no second ownership object, WeakMap, optional mode or exposed client is introduced. Keep the existing factory return types `Promise<Kysely<TenantSchema>>` and `Promise<Kysely<ControlSchema>>`.
3. Override only driver `beginTransaction`. Delegate once to the existing base method. Recover only the exact local failed-start case and only if `client.closed` is currently false; preserve the original error when recovery succeeds or the client is already closed. If reconnect itself throws, raise a fixed non-BUSY `Local database connection recovery failed` error so receipt retries cannot continue with a broken handle. There is no reconnect after a successful start, commit/rollback error, constraint error or remote HTTP/WebSocket error.
4. Replace only the dialect import/construction in `packages/storage/src/tenant.ts` and `packages/storage/src/control.ts`. Preserve their current PRAGMAs, control WAL policy, receipt transaction timeout and all existing bounded retry limits. The new driver restores a usable local handle; it does not itself retry or promise a persistent timeout on every future connection. Source-change operations still have their separate no-retry operational gate.
5. Add `tests/storage/libsql-dialect.test.ts` and register it in `package.json`. If the root test imports first-party client types/errors directly, declare the exact existing 0.15.14 as a root dev dependency and update only that workspace lock entry. Keep production versions unchanged. No test injection option is added to an application factory.
6. Keep the strict plan014 race. Add the raw failed-start fixture through the real driver/factories, control local smoke, FK checks after repeated transactions and close/reopen. Start an independent transaction, then interleave another operation before the failed start reaches recovery; prove the independent transaction survives and its committed data is intact. Add a deterministic pending-BEGIN/destroy/reject-BUSY case: no reconnect, client stays closed, original error identity is retained. Verify remote/no-reconnect, non-BUSY and reconnect-failure behavior with typed spies on the public driver/connection methods. Narrow the returned driver through the actual exported LibsqlDriver class before using its public client; do not cast or add a factory injection hook. Construct the real remote client without dispatching network requests. Unexpected operations fail instead of silently returning success. Test reconnect failure stops caller retries. Do not use GC, delays, increased retry counts or a shared lock to make the race pass.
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
        this.client.protocol === "file" &&
        !this.client.closed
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
