# First WhatsApp link lineage

Status: restricted A implemented and locally verified, 2026-10-01, Asia/Kuala_Lumpur. The planning sibling selected its scope under C72/C77; senior review resolved the fresh-first exclusion and cancellation corrections before code. This resolves one independent [Plan026](026-authenticated-observation-terminal-flow.md) native prerequisite. Authentic completed pairing remains a source-account verification gate.

## Boundary

Current `Runtime.StartWhatsAppPhoneLogin` refuses an existing cached login and a concurrent attempt. Those guards are incomplete: cancellation currently clears the attempt before cleanup finishes, and deleting a persisted login does not erase retained first-pair lineage or observations. Pinned `User.NewLogin` uses Bridge.BackgroundCtx when loading and persisting a login, even when its incoming context is cancelled. WhatsApp starts the source client before returning Complete. Therefore some first-link callbacks can persist before our runtime receives Complete. Source `linked` means successful network pairing, not upload/AI readiness.

Choose a narrow post-Complete marker for this fresh first-phone-pair flow. First retain an attempt through its completed cleanup, and reject Start when persisted logins or retained WhatsApp activity prove this is not a fresh store. Record the marker after validating the exact returned login and before publishing the existing linked status. New observation writes read it within their actual SQLite transaction. Writes before the marker keep NULL lineage forever; replay or original-time enrichment never labels them retroactively. A queued first-login callback written after the marker can share that first-login lineage under the enforced fresh-first and nonoverlapping-attempt scope. This is local first-party provenance for reachable app paths, not source chronology, currentness or anti-spoofing for arbitrary public queue callers or manually rewritten databases.

Retain remote logout, relinking, startup legacy, early history and source delivery/ACK gates. No `user_login` trigger, dependency patch, deprecated accessor, custom login wrapper or new UI readiness flag is proposed. A retained login is not proof of remote logout closure. The existing app has no source unlink API; another same-account pairing must not overwrite a marker. The future uploader must require separately reviewed current link/window authorization.

## Resolved files and SQL

1. Correct the existing attempt lifecycle in `messenger/modules/connector-runtime/go/mobile/runtime.go`. Store the already-created `context.Context` on `whatsAppLoginAttempt`. Publisher, Submit and Next reject a cancelled attempt. Cancel invokes its nonblocking context cancel while holding `runtime.mu`, retains the pointer, unlocks while awaiting `done`, then clears only that same pointer. Next waits for `done` before returning and clearing a terminal status, outside the mutex; after waiting it rechecks runtime/attempt/context. Thus deferred `process.Cancel()` finishes before Start can admit a retry. Close marks closed and cancels the WhatsApp attempt under the mutex, retains it through cleanup, then waits and clears outside the critical section; it never holds the mutex while waiting. No second cancelling flag, new native API or dependency change is needed.

```go
attempt.cancel()
runtime.mu.Unlock()
<-attempt.done // run's deferred process.Cancel has completed
runtime.mu.Lock()
if runtime.attempt == attempt {
    runtime.attempt = nil
}
runtime.mu.Unlock()
```

Extend the actual Start guard inline, before allocating the next attempt or invoking the source connector. In addition to the cached-login guard, one bounded `SELECT EXISTS(...) OR EXISTS(...)` checks the exact runtime bridge's persisted `user_login`, `portal`, `message` and `ghost` rows, plus retained WhatsApp lineage, events/removals, history checkpoints and send-outbox evidence in this Store. Each branch tests existence without loading content or counting all rows. Verify fresh startup has no source ghosts; the normal owner `user` row is not source evidence and is not counted. Prior evidence returns the existing `WhatsApp account relinking requires review` error; a failed query does not start a source connection. No extra Store wrapper is needed because Runtime owns this exact database. No native unlink operation currently removes this evidence. Remote logout retains the upstream login row. This guard does not purport to detect manual deletion of every database trace. Tests must prove a deleted login with a retained marker still cannot start another first-pair flow.

2. Add `messenger/modules/connector-runtime/go/localmatrix/upgrades/008-link-lineage.sql`, preserving migrations 001–007. The existing embedded upgrade mechanism loads it. Create a metadata-only first-link table and nullable references on observations:

```sql
CREATE TABLE local_account_lineage (
    network TEXT NOT NULL CHECK (network = 'whatsapp'),
    account_id TEXT NOT NULL,
    bridge_id TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    connection_id TEXT NOT NULL,
    attempt_id TEXT NOT NULL,
    epoch TEXT NOT NULL UNIQUE,
    recorded_at TEXT NOT NULL,
    PRIMARY KEY (network, account_id),
    UNIQUE (network, attempt_id)
);
ALTER TABLE local_event ADD COLUMN link_epoch TEXT;
ALTER TABLE local_message_removal ADD COLUMN link_epoch TEXT;
```

Bound account, bridge, owner and attempt IDs to 256 UTF-8 bytes, excluding NUL, consistent with existing local source-ID validation. Store connection and generated epoch use the existing 24-byte random value encoded as 48 lowercase hexadecimal characters. It is first-pair observation lineage metadata, not a session credential or active-session certification. Do not store the phone number, pairing code, source keys or message text here. Existing observations/legacy installs remain NULL. Do not FK this retained provenance to a source login row whose eventual deletion must not erase historical lineage.

3. In `messenger/modules/connector-runtime/go/localmatrix/store.go`, add one actual operation `RecordFirstWhatsAppLineage(ctx, bridgeID, accountID, attemptID)` used by runtime completion. Store owns its persisted connection ID and fixed local owner. In one actual transaction:

   - Verify exact persisted `user_login(bridge_id,user_mxid,id)` for that bridge/local owner/account.
   - Read `(whatsapp,account)` marker. An exact same connection/bridge/owner/attempt replay returns its original epoch after checking the live persisted login again, without fresh randomness. Any different existing attempt/scope returns conflict, never replace/upsert/reactivate. Replay after login deletion is rejected; the historical marker remains.
   - Insert the newly generated epoch only when the exact login row exists and no conflicting marker does, then commit. Foreign/missing login, cancelled context, SQL/random failure or constraint error produces no marker.

The existing runtime shares this exact `*sql.DB` with Store and Bridge and sets MaxOpenConns(1). Producer writes and the marker therefore have a serialized local database boundary. This does not establish raw callback receipt ordering. Do not catch arbitrary SQL failures as successful replay.

4. Append `link_epoch` to the existing `SaveInbound` **new-row** insert. Keep current validation/replay/payload/time/sequence semantics. The inserted value comes from the same transaction's marker for the exact network/account, Store connection and trusted bridge/owner scope; it is not caller supplied:

```sql
-- The original existing INSERT OR IGNORE owns duplicate semantics.
..., link_epoch
) VALUES (...,
    (SELECT epoch FROM local_account_lineage
     WHERE network = ? AND account_id = ? AND connection_id = ?
       AND bridge_id = 'telephone-whatsapp' AND owner_id = ?)
)
```

Because the insert ignores an existing observation, replay cannot change old NULL or existing lineage. `original_message_at` enrichment and text/media scrub leave lineage untouched. No new read-side display field is needed yet.

5. Apply the same transaction lookup to `SaveRemoval`'s new tombstone insert. Preserve old removal replay, mapped-part checks, body/reference scrub and shared sequence. Removing a pre-marker original can produce a later captured tombstone while the original stays NULL; this does not prove that the original belonged to that link or that deletion is globally current. A future closed window must retain both exact identities and their distinct lineage values.

6. In `messenger/modules/connector-runtime/go/mobile/runtime.go::runWhatsAppLogin`, safely check both `CompleteParams.UserLogin` and its embedded database `UserLogin` pointer before accessing promoted fields. Require exact `UserLoginID == UserLogin.ID`, `UserLogin.Bridge == runtime.bridge`, `UserLogin.User.Bridge == runtime.bridge`, stored bridge ID and local owner/client checks. Check the same active attempt/context before the actual Store marker call. Use that attempt context for the transaction; cancellation that wins before commit must roll it back. A commit before cancellation can remain historical evidence, but publisher must suppress stale status. Never wait for done or hold a runtime mutex across the Store transaction.

On marker failure, preserve truthful network `linked`. If no marker committed, new writes have NULL lineage. If a conflicting old marker exists, it remains historical provenance and matching rows can retain its epoch; do not claim those writes universally become NULL. Start excludes a new first-pair attempt with such retained evidence, and future upload admission still needs independent current-link authorization. A bounded content-free log message may record capture unavailability; do not log account/phone/code/SQL error values. No new JS status/flag or failure that falsely says pairing failed.

The production caller is the actual phone-login completion branch; the two producer callers are actual `SaveInbound` and `SaveRemoval`. This is not an unused coordinator. Restart leaves captured rows/marker intact. A future eligibility reader must verify exact current persisted login and marker; mismatched/missing/legacy cases remain unknown. No native module export, shared contract, Expo/native bridge or dependency change is part of this slice.

## Failure semantics

| Event | Outcome |
| --- | --- |
| Callback write before successful marker | NULL lineage, retained unknown; never backfill on replay. |
| Successful marker followed by new observation | Exact opaque epoch stamped in the same observation transaction. |
| Crash after marker before JS linked status | Marker/rows persist; source pairing status can be recovered from actual native inventory. No AI completion claim. |
| Crash/cancel/storage failure before marker commit in a fresh store | No marker; actual source login may already exist, so native inventory can remain truthfully linked with unknown upload coverage. Cancelled attempts publish no later status. |
| Marker replay from same validated attempt | Return same epoch, unchanged row. |
| Different attempt/bridge/owner/connection for existing account | Conflict and no overwrite. Relink semantics remain gated. |
| Later source row deletion, remote logout or stale callback | Marker remains historical. Matching new callbacks can still carry that old lineage; it does not certify liveness or restoration. Future current-link admission must deny/defer when unproved. |
| Original scrubbed after later removal | Original immutable identity/lineage and new tombstone retained; text/media remain logically scrubbed. |

## Verification before completion claims

Use offline Go tests with disposable local databases and actual Store transactions. Verify forward migration preservation; NULL pre-marker and captured post-marker rows; first/same/different marker attempts; exact persisted login checks including replay; rollback/cancel; body replay and original-time enrichment cannot promote NULL; captured tombstone and scrub preserve original identity/lineage; close/reopen persistence; no matching network/account/connection/bridge/owner marker can stamp a row. Use the actual pinned public Bridge schema for persisted login validation. No C85 accessor extension or source connection is allowed.

Before application changes, add causal runtime regressions through the actual Start/Next/Cancel methods and a public test-only LoginProcess fixture. Hold connector cleanup open after cancellation or a terminal step; a second Start must stay rejected, the mutex must remain available, cancellation must suppress stale terminal delivery, and cleanup completion must permit a genuinely empty-store retry. Exercise the pinned public NewLogin background-context persistence where practical; label simulated source completion separately from authentic WhatsApp pairing. Verify Start also refuses a persisted login absent from cache, a deleted login with retained lineage, and legacy WhatsApp activity. Runtime completion tests cover malformed/nil/foreign Complete identities, active context and real marker write/failure without invented production hooks.

Full offline Go suite and required Bun lint/types/lint tests/builds/canonical tests remain required; update only actual native schema-version expectations. Build the Apple framework for ios/iossimulator only, signed Release iOS26.5 startup/migration/Chats/Connections proof, and retain the normal app. This cannot execute an authentic completed phone pairing without the owner's source account. Existing strict libSQL, Send, source/currentness, provider, cross-account target and Fly gates remain open. No cloud/provider/source-account action is needed.

After this prerequisite, the native closed-window migration is the next forward version rather than rewriting008. Its APIs and immutable identity-set proof remain a separate reviewed slice. Exact source timestamp storage also remains separately proposed under Plan026.

## Pickable proposal

- **A — implement this narrow first-pair capture (recommended):** gives future ordinary-message upload a durable first-party lineage boundary without promoting early/legacy observations or claiming logout/relink/history/currentness.
- **B — leave native lineage unimplemented:** keep all source-link/upload work deferred while another complete maintained public lifecycle seam is researched. Device registration is already complete independently.

The principal selected restricted A, and senior reviewed its conventional lifecycle corrections before implementation and the actual source after implementation. No new owner decision or repeat principal approval was needed.

## Execution and evidence

- Added forward native migration 008, the actual Store marker operation, new-row event/removal stamping and the guarded runtime completion caller. There is no new native export, dependency patch, helper wrapper, UI flag or source network request.
- Two causal runtime regressions failed against the unchanged application: Start admitted a second attempt while cancelled-process cleanup was held, and while failed-terminal cleanup was held. Both pass after retaining the attempt through cleanup. Test fixtures use public pinned interfaces; they do not claim authentic WhatsApp pairing.
- The actual pinned public `User.NewLogin` test holds its loader across cancellation and proves later persistence/connect under Bridge.BackgroundCtx. The runtime suppresses later linked delivery and creates no marker; that persisted login prevents another first-pair attempt. Close also waits for cleanup with its mutex available.
- Runtime tests cover nil embedded login/user, foreign bridge/owner, mismatched Complete IDs, exact successful marker creation, and marker SQL failure preserving truthful linked status. Fresh Start tests cover an empty store, each retained evidence class and unrelated Instagram local data.
- Store tests use the actual migrated pinned Bridge schema and public NewLogin. They cover NULL pre-marker events, post-marker events/removals, replay/enrichment/scrub preservation, exact-attempt replay, conflict/no overwrite, cancelled and failed insert rollback, deleted-login history, and reopen. Historical migration fixtures remove the actual version 008 additions before recreating older shapes; earlier migrations are unchanged.
- Final offline `go test ./... -count=1 -timeout=60s` passes both packages. Required lint, root/mobile types, six lint tests with 192 assertions, formatting/diff and contracts/backend builds pass. Built backend smoke passes one test with five assertions. Canonical Bun tests remain **355 passes and one unchanged strict libSQL failure**, 3381 assertions across 54 files. The restricted-shell run could not bind the disposable loopback server; its authorized loopback rerun restores that result without a test change.
- Regenerated only the Apple framework and built the normal signed Release app. Installed and launched on iOS 26.5 Simulator, PID 79214. Chats and Connections show zero linked accounts; phone prompt → cancel → retry → cancel passes without submitting a number. Left the normal app on Chats. Read-only metadata inspection confirms native schema 8 and zero lineage markers in all three connector databases.
- Logs are under `/private/tmp/telephone-plan027-*`; generated frameworks remain ignored. No provider, source account, Turso, Fly, Android or physical-device action occurred. The model allowance is unchanged.

This closes the local first-pair lineage prerequisite only. It does not prove an authentic Complete callback, source currentness/logout closure, early/history lineage, relinking, upload authorization, immutable closed windows, source chronology/ACK, send delivery, terminal AI outcomes, common target identity or Fly reset. Continue independent reviewed prerequisites.
