# 0019 · Doorbells ring at once through `deferred`, paced by the row they ring for

**Status.** Accepted, amended, 2026-11-15 (chief architect; contracts engineer on `DeferredKind`; owner told, C152).

**Problem.** Doorbells go through `deferred` (RFC §7.8), whose ticker ran once a minute (§7.3). NO-1 needs every
message to notify as its source app would, and §5.8 measures 0.73–0.87 s from push to notification, so a doorbell
waiting for a tick fails it. Pacing (one per device and login per 10 s) needs a time that outlives the row the ticker
deletes, and a ring during that key's send must not fold into it: a server-change doorbell sent just before the change
commits loses it.

## Proposal

1. **The ticker wakes at each commit.** `NextCommit` moves from `core/store` into `shared/database.File` (rule of two).
   The ticker takes `control.NextCommit()` before each summary read, as core/store's observer does, and waits on it
   and on a timer at the earlier of `Interval` and the next due row; no writer calls anything after its commit. Cost:
   one summary read (two index lookups) per burst of commits.
2. **`push.Ring(tx, device, login)`**, in the caller's transaction, reads `rung_at` from the login's endpoint row, or
   from the device's registration for the server's own changes. Unless an unclaimed doorbell (`attempts = 0`) is
   pending, it schedules one due at `max(now, rung_at + 10 s)` and sets `rung_at` to that time. A claimed row is
   replaced with a new id but keeps its `first_due_at`, so a ring during a send gets its own doorbell, and one that
   keeps failing still ages into §7.10's alert. Three statements, no network, no state in memory.
   **Superseded for linked accounts (V2-331):** a linked account's ring folds only into an unclaimed doorbell and is
   otherwise due now, so no `rung_at` is kept for it; the server's changes keep the pace.
3. **`DeferredKind`** (the contracts engineer's ruling, who owns its gen entries, pairing check and arch test):
   `schema/server/v1/deferred.proto`, generated only into `server/gen/server/v1`, never `shared/gen`; buf lint and
   breaking hold it, and `tools/cmd/sensitivity` refuses CONTENT and SECRET there. Each kind's payload is its own
   message, paired by name, in deterministic binary (`Doorbell {device_id, login}`, both IDENTIFIER). `deferred.New`
   fails unless every kind has a handler, so `errNoHandler` goes.
4. **Control migration 0010** rebuilds `deferred` with the CHECK; **0012**, `push_registrations` with `rung_at`, without
   `secret` (none is proven); `push_logins (device_id, login, secret UNIQUE, rung_at)` holds each login's endpoint.
5. **Challenges stay in memory**, as `SetPushRegistration`'s comment promises, for a minute, one per 10 s per token,
   sent outside the transaction. A proven token moves by `ON CONFLICT (device_id) DO UPDATE`, so a token change keeps
   the device's endpoints; another device's row goes, its endpoints by cascade.
6. **FCM** signs its JWT-bearer assertion with go-jose, already a dependency. A 404, or a 400 whose error detail names
   `message.token`, means no install takes the token. Any other 400 is our request's fault and fails the row.

## Alternatives and doubts

- Pacing in memory double-rings after a restart; a trailing 10 s window delays every first notification.
- FCM keeps four collapse keys per device: one per login plus the server's caps a device at three logins.
- The ticker runs rows one at a time across kinds. The doorbell is the first kind, so each later kind states its
  handler's bound. Doorbells get a ticker of their own only once a measured delay passes 1 s.
