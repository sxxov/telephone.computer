# Plan 043 — File libSQL failed-start test workaround

Status: **complete for the selected local-test workaround**, 2026-10-05, Asia/Kuala_Lumpur. The owner explicitly requested a JS dependency diff/monkey patch using close then reconnect for file clients, after the causal/public-report audit. Persistent file libSQL is a local test lane; hosted Turso remains the production lane. This limited workaround supersedes the earlier no-patch direction for this change only. Plans 015/016 remain withdrawn.

## Selected boundary

Patch pinned `@libsql/client@0.15.14` inside `Sqlite3Client.transaction()`, where prepared BEGIN executes synchronously. Recover an actual `LibsqlError` with code `SQLITE_BUSY` by closing the failed cached client connection and invoking its existing reconnect method before exposing the rejected promise to Kysely. Both operations run synchronously before reconnect's settled promise is awaited in the pinned implementation. This eliminates the earlier driver-level catch's opportunity for a read to reach the poisoned cached connection first.

The file implementation's normalized in-memory paths are `file::memory:` and `file::memory:?…`; exclude these, an empty filename (private temporary SQLite storage), and any `syncUrl` embedded replica. The tested scope uses stable owned absolute paths; relative paths across `process.chdir`, file replacement/deletion, temporary tables and preservation of arbitrary connection-local PRAGMAs are not covered. HTTP/WebSocket code is not changed. Check the existing closed state before getting a connection. Successful recovery preserves the original BUSY error; callers retain their current bounded retry policy. Failed close/reconnect marks the client closed and throws fixed `CLIENT_CLOSED`, with the recovery failure as cause. No automatic SQL replay, retry increase, global lock, native build or engine replacement is introduced.

This is a failed transaction-start workaround. It does not reset/finalize arbitrary failed prepared DML or COMMIT, repair the native binding, prove deterministic physical handle release, or establish hosted acceptance. Those limitations remain explicit rather than keeping this selected local-test step blocked on a general native repair.

## Resolved files

```text
patches/@libsql%2Fclient@0.15.14.patch  # ESM and CommonJS local transaction method
package.json                          # existing Bun patch registry, exact root test dependency, test selector
bun.lock                              # patch hash and root workspace dependency only
tests/storage/local-libsql-recovery.test.ts
docs/plans/043-file-libsql-failed-start-workaround.md
docs/requirements/decisions.md
docs/plans/007-current-test-handoff.md
docs/plans/ledger.md
```

No first-party storage factory, query, receipt or migration implementation changes. The root test dependency is the same exact client version already selected by storage.

## Code fit and sequence

1. Prepare the existing client with Bun's patch command before editing its installed files, preserving the shared package cache. Keep the exact dependency versions. Register the generated diff through the existing `patchedDependencies` mechanism, alongside the existing Ark patch.
2. In both generated local JS implementations, add the existing closed-state check and synchronous catch around only transaction start. Preserve the successful transfer of `#db` to the returned transaction. ESM code shape (CommonJS uses the existing qualified imports):

   ```js
   async transaction(mode = "write") {
       this.#checkNotClosed();
       const db = this.#getDb();
       try {
           executeStmt(db, transactionModeToBegin(mode), this.#intMode);
       } catch (error) {
           if (error instanceof LibsqlError && error.code === "SQLITE_BUSY" &&
               this.#path !== "" && this.#path !== "file::memory:" &&
               !this.#path.startsWith("file::memory:?") &&
               this.#options.syncUrl === undefined) {
               try {
                   this.close();
                   await this.reconnect();
               } catch (recoveryError) {
                   this.closed = true;
                   throw new LibsqlError("Local file transaction recovery failed",
                       "CLIENT_CLOSED", undefined, recoveryError);
               }
           }
           throw error;
       }
       this.#db = null;
       return new Sqlite3Transaction(db, this.#intMode);
   }
   ```

3. Add raw public-client tests on disposable synthetic files: failed BEGIN with/without a read dispatched before the rejection is awaited; both independent writers can subsequently commit; a detached same-client read transaction survives; close/reconnect failures stop recovery and leave closed; closing immediately after a failed attempt stays closed; a transaction call on an already closed client cannot reopen it; non-BUSY start errors retain their behavior. Check data and foreign keys after recovery. Exercise the CommonJS export with the same failure/commit control. Avoid credentials, private source data, GC, sleeps or arbitrary retries. Include normal in-memory data preservation as an exclusion baseline; it is not a contended-memory proof.
4. Run the existing direct failed-BEGIN audit and the unchanged no-memory receipt race, checking required foreign keys and the actual factory's timeout/retry setup after recovery, then required lint/root/mobile types, lint fixtures, formatting and builds. Run one canonical suite after focused acceptance. Verify frozen offline install reapplication if the local cache permits it; inspect resulting diff to ensure no version drift or unrelated lock changes. Stop further optional native research for this local-test gate.
5. Ask the Sol senior to review the exact diff/evidence. Keep principal coordination to concrete contradictions/proposals. Record the selected boundary, actual counts and remaining native/hosted limitations; commit only this work under C79.

## Decision gates

- This patch is not a general native failure cleanup mechanism. If an application test needs failed ordinary DML/COMMIT recovery, identify that concrete case separately; do not broaden this patch silently.
- Recovery failure is terminal for that client, never another BUSY retry.
- If native close itself fails, the pinned client may retain its old native handle while logically closed. This branch stops recovery; it does not establish successful resource release.
- Remote Turso behavior and production concurrency remain separate acceptance evidence.

## Execution and evidence

The tracked ESM/CJS diff is installed through Bun's patch registry. Bun's patch-preparation command reported ENOENT in this existing isolated workspace layout; instead, the diff was generated from the unchanged pinned source and registered directly, then Bun applied it. No installed/shared-cache file was manually edited. Missing public package metadata was fetched with lifecycle scripts disabled. Root lock changes are only the exact test dependency and patch registry entry; no package version changed.

Verified exact Bun1.4.2 and Kysely's actual resolution of patched client0.15.14. The existing public four-case audit now commits for failed/no-failed BEGIN with and without a later read. The unchanged no-memory suite passes **14 tests/127 assertions**, including both strict independent-handle receipt races. Dedicated lifecycle/error tests pass **11/40**, without changing rollback journaling. A detached transaction establishes a read lock before the failure, remains readable afterward, and commits normally before the independent writer; closing during the pending rejection remains authoritative. Fixed non-BUSY recovery errors preserve their cause; memory/private temporary baselines preserve data.

Actual factory/kernel source confirms foreign keys enabled and each memory/no-memory transaction sets its own 250ms timeout before work (tenant.ts's existing transaction paths); those unchanged paths pass the receipt suite. The raw replacement connection verifies `foreign_keys=1` and valid foreign-key relationships. Reconnect does not preserve arbitrary connection-local settings: no broader timeout/session-state claim is made.

In-place frozen offline install succeeds with no changes. An independent fresh minimal install from a copied tracked patch and exact locked package records installs successfully, then passes frozen offline installation and both ESM/CJS failed-BEGIN → later committed `[1,2]` controls. Client0.15.14/core0.15.15/hrana0.7.0/native0.5.29 remain exact; the owned temporary directory was removed. This is clean patch reapplication evidence, not a fresh full-workspace install.

Required root lint/types, mobile types, formatting/diff, contracts/backend/worker builds and lint fixtures **6/192** pass. Built-service smoke passes **2/28** with temporary local listeners; initial sandbox socket denials were resolved by running the unchanged smoke with approved local listener permissions. Sol final read-only review finds no blocking issue for the selected scope. The one final canonical suite passes **707 tests/8,692 assertions across92 files, zero failures**. The original strict receipt assertions and retries are unchanged. No provider/source/cloud operation or infrastructure spend occurred. Local failed-start acceptance is complete under this workaround; hosted Turso and native general cleanup are not claimed.
