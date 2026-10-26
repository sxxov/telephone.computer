# Target architecture

Status: approved direction (C94–C105), 2026-10-09; consistency fixes from the handover review on the same day. Where an older plan or a skill conflicts with this document, this document wins. Product requirements stay in [requirements](../requirements/index.md); this file says how the system is built. Execution order is in [plan 064](../plans/064-production-rebuild.md). Banned patterns are in [anti-patterns](anti-patterns.md).

## 1. Components and sources of truth

Every piece of state has exactly one owner. Anything held in process memory is a cache that may be dropped at any moment.

| Component | Runs | Source of truth for | Must never hold |
| --- | --- | --- | --- |
| Messenger core (Go, `packages/client/messenger/modules/connector-runtime`) | phone | source sessions and keys, raw message history, local chat index and search, send outbox, device sync queue | server state |
| Messenger UI (React Native, `packages/client/messenger/src`) | phone | nothing authoritative; persisted drafts and local filters live in its local DB | business rules, upload orchestration |
| API (`packages/server/api`, Bun, stateless, ≥2 replicas) | Fly app | nothing in memory | raw message content |
| Control DB (`packages/server/common/control-db`, Turso; C101) | Turso, libSQL engine (MVCC no-go, C115) | identity, devices, groups, memberships, assignments, entitlements, jobs, upload locks, worker machines, suggestion cache, usage ledger, change feeds | raw messages, memories |
| Tenant DB (`packages/server/common/tenant-db`, libSQL on Turso, one per user) | Turso | memories, citations, supersessions, invalidations, calendar, vectors, full-text index, source identity, replyability, processing receipts, outbox | group state, caches, job state |
| Ingest worker (`packages/server/ingest-worker`, Bun) | one Fly Machine per job, recreated by the platform before every job (C103) | the in-flight job's raw content, in memory only | any credential except its job capability and the restricted LLM provider key the machine manager injects (C118); anything after exit |
| LLM gateway (`packages/server/common/llm`) | library inside worker and API | nothing; callers write usage to the ledger | — |
| Notification relay (`packages/server/notification-relay`) | Fly app | push registrations | message content |

Authority rule: a decision that must be correct after a restart, or consistent across replicas, reads the DB row that owns it inside the transaction that acts on it. Timers, `Map`s and promise chains never decide correctness.

Devices learn of server-side changes they must act on (a chat entering or leaving a paid group, an entitlement or membership change, a device revocation) from their user's change feed in the control DB (C120), not from per-feature timers. They read it from their cursor at start, on return to the foreground and when a push arrives; a push is a payload-free doorbell and never the source of truth.

## 2. Package layering

All source lives in `packages/`, grouped by where the code runs: `common` (server and client), `server` and `client`. Each package sits two levels down, at `packages/<group>/<name>`, and is one Bun workspace package named `@<group>/<name>`. An import path therefore reads like the file path under `packages/`. Packages depend on each other with `workspace:*`.

```text
packages/
  common/                                       shared by server and client
    contracts/             @common/contracts
  server/
    common/                @server/common       shared by the server apps
      platform/  control-db/  tenant-db/  llm/  jobs/  memory/  suggest/
    api/                   @server/api
    ingest-worker/         @server/ingest-worker
    notification-relay/    @server/notification-relay
  client/
    messenger/             @client/messenger
```

Library code has no `src/` directory:
- `@common/contracts` keeps its files directly under the package root.
- `@server/common` has one directory per module under its root.

The apps keep `src/`.

`tests/` mirrors this tree: `tests/common/contracts/`, `tests/server/common/<module>/`, `tests/server/<app>/` and `tests/client/messenger/`. Repository-wide tests stay at the top of `tests/`: `scripts/`, `lint/`, `support/` and shared `fixtures/`. Go tests stay next to their Go code.

Outside `packages/` and `tests/`, the repository holds only tooling and records: `evals/`, `scripts/`, `tooling/`, `types/`, `patches/` and `docs/`. The v1 code stayed outside `packages/`, in `legacy/`, until P3-08 deleted it.

Modules are layered:

```text
contracts → platform → control-db, tenant-db → llm → jobs → memory → suggest
```

**Rules**, enforced by `scripts/guard.ts`:
- A module imports only modules to its left. It uses their public subpaths: `@common/contracts/<file>` and `@server/common/<module>/<file>`.
- `@server/common` exports a closed list of subpaths per module, never `./*`. `@common/contracts` keeps its wildcard.
- Server apps import `@common/contracts` and `@server/common` and declare both in their `package.json`.
- `@server/notification-relay` imports only `@common/contracts` and `@server/common/platform`.
- `@client/messenger` imports only `@common/*` packages, so the app bundle never reaches server code.
- No package imports an app.
- Nothing imports `legacy/`, the v1 code P3-08 deleted; the guard and lint still reject such imports.

| Package | Directory | Contents |
| --- | --- | --- |
| `@common/contracts` | `packages/common/contracts` | ArkType schemas and inferred types for HTTP, WebSocket and native boundaries. Subpaths: `primitives`, `http/*`, `ws/*`, `native/*`. No runtime dependencies except ArkType. Consumed from source. |
| `@server/common` | `packages/server/common` | The server library modules, described in the table below. |
| `@server/api` | `packages/server/api` | Hono routes, middleware, Better Auth, thin handlers and control-job handlers (including `apply_outbox` and `migrate_tenant`). Schedulers: control-job runner, reaper, machine manager, fleet migrator. Adapters: Fly Machines, Turso Platform API, job router. |
| `@server/ingest-worker` | `packages/server/ingest-worker` | One entrypoint that runs one job and exits. Its only network client is `src/adapters/api-client.ts`. |
| `@server/notification-relay` | `packages/server/notification-relay` | Push registrations and the APNs and FCM senders (M4). |
| `@client/messenger` | `packages/client/messenger` | The React Native (Expo) app and its native connector runtime. |

| `@server/common` module | Contents |
| --- | --- |
| `platform` | Logger, errors, env loading, ids, clock, deadlines (`AbortSignal.timeout`/`any`), retry with backoff, canonical digest, metrics. No domain logic. |
| `control-db` | Turso (libSQL; MVCC no-go, C115) Kysely schema, migrations, `withWriteRetry`, and one query module per aggregate (`identity`, `tenants`, `devices`, `groups`, `assignments`, `eligibility`, `jobs`, `history-runs`, `machines`, `upload-locks`, `replyable-targets`, `suggestion-cache`, `usage`, `changes`). |
| `tenant-db` | libSQL Kysely schema, squashed migrations, `TenantPool` (with an injected `TenantDbProvider`), and query modules (`fences`, `sources`, `memories`, `calendar`, `receipts`, `memory-index`, `outbox`). The fleet migrator is a job handler in `@server/api`. |
| `llm` | The gateway, task and prompt registries, OpenAI adapter, embeddings, transcription and vision. |
| `jobs` | The job lifecycle on `control-db` (enqueue, claim, heartbeat, complete, fail, reap) and job capability tokens. |
| `memory` | Windowed extraction, output validation (port of v1 `legacy/packages/memory/src/validate.ts`, deleted at P3-08), commit planning (pure: results → statement list), owner and group search. |
| `suggest` | Replyability, context assembly, generation, refinement, cache policy. |

**Naming (C113).** The product is always telephone.computer, never just "telephone". The form depends on the syntax:

| Where | Form |
| --- | --- |
| Where a dot is allowed | `telephone.computer`, for example the ESLint rule `telephone.computer/wr-must-write` |
| Reverse-DNS identifiers | `computer.telephone.*` |
| Slugs | `telephone-computer` |

Environment variables take no product prefix. Each app reads its own `Env`, so names do not collide.

## 3. Glossary

Use these names in code. A new domain term needs a row here first.

| Name | Meaning | Legacy name(s) it replaces |
| --- | --- | --- |
| job | one durable, content-free unit of work in `control-db.jobs` | reservation, saga, continuation |
| tenant migration claim guard | one shared control-DB row written with a migration claim so replicas enforce the same global lease limit | — |
| worker job | a job whose worker receives raw content (`window`, `history`, `source_change`, `suggest`, `refine`); it runs alone on its own Fly Machine, recreated before every job (C103) | ingest reservation |
| control job | a content-free job that runs inside the API replicas (`provision_tenant`, `migrate_tenant`, `apply_outbox`, `source_delete`, `embed_backfill`) | saga step |
| lease generation | the per-job counter bumped by each claim; heartbeat, checkpoint, complete and fail carry it | — |
| fencing job | a worker job that writes a chat's memories (`window`, `history`, `source_change`). It bumps the chat's fence at claim, and at most one is leased per (tenant, chat) | — |
| dirty machine | a stopped worker machine that ran a job; it must be recreated before its next job (C103) | quarantined slot |
| boot id | one boot of a worker machine: the Machines API `instance_id`, which every recreate changes; local machines give each process its own | — |
| history run | a device-planned sequence of history windows for one chat, split into `history` jobs; the unit of pause, resume and cancel | import manifest |
| checkpoint | a history job's durable record of its last committed window, in `jobs.progress` | continuation |
| target | one replyable message, keyed by `digest(network, canonical chat, source message id)`; the unit of suggestion caching | slot, target ref |
| canonical chat | the conversation every participant's chat shares: a WhatsApp group by its network, realm and group JID, any other chat by its chat key (account included, since direct-chat and other networks' thread ids are not global). Stored at registration as `chats.canonical_chat_id` (a row without one reads as its chat key); targets name it, so members on different accounts of one WhatsApp group share each target and its options (C40, P3-06) | — |
| source message event | one message, edit or delete as streamed from the device to a worker | observation |
| attachment | the media bytes of one message part, streamed after its window's events as `attachment_begin`, binary chunks and `attachment_end`; a worker keeps it only in `SCRATCH_DIR`, counted in the window's buffer, or skips it whole | — |
| media text | the text media normalization derives from an attachment (a transcript, or an image's text); extraction reads it quoted on its message; only the memories made from it are committed | — |
| media handle | the local content URI (`mxc://telephone.computer.local/<48 hex>`) the connector mints for one avatar or attachment as its source names it (direct media), fetching no bytes while it syncs, except a Messenger or Instagram avatar, which is fetched once when it changes and kept in the connector's `avatars/` directory because its address expires (M3f); the same source media keeps one handle. The app reads one by handle when it is on screen and its list is still (`readMedia`, native/media.ts): the first read starts one source download into the attachment cache and answers `loading`, and an `onMediaChange` hint names the handle when it ends (M3d) | — |
| lease | a job's time-limited claim by one worker | reservation TTL |
| fence | a per-(tenant, chat) generation number, bumped when a fencing job is claimed, that rejects stale commits | worker fence, claim fence, resource generation |
| capability | an HMAC-signed, expiring token over (job id, machine id, expiry), minted at assignment into that machine's environment | ticket, grant, step authority |
| upload lock | which of a user's devices may stream a chat | chat lease |
| stream ticket | a single-use token, valid for `STREAM_TICKET_TTL_MS`, that lets one device open its job's WebSocket; bound to (job, device, machine) and stored only as a digest | socket grant |
| chat key | `digest("chat_key.v1", [network, accountId, realmId, conversationId])`, 64 lowercase hex; the same on the device and the server; the identity tuple itself lives in control-DB `chats` | canonical chat key (JSON) |
| window | a contiguous range of one chat's messages processed together | batch, chunk, day job |
| source message | identity, revision and digest of one message; never its content | source ref, observation, original |
| source change | an edit or delete of one source message as the device reports it to `POST /v2/chats/{chat}/source-changes`: message id, kind, revision and digest, never content. An edit's report records the new revision and invalidates the memories citing older ones at once, funded or not, and its `source_change` job, when funded, re-extracts the message's window; a delete is a `source_delete` job that only invalidates | source change intent, operation |
| revision order | the device's ordinal of a message's revision, carried by an edit report: the original is 0 and each edit higher. A report or commit for a revision older than the current one is refused as `stale_revision` | parent generation |
| tombstone | a `source_messages` row with status `deleted`. A delete writes one even for a revision never committed, and no commit may cite a message that has one | deleted parent head |
| committed source message | a source message revision the owner's tenant already holds in `source_messages`: a commit listed it, or an edit report or delete recorded it. Before a live window or history run is first enqueued, the device holding the chat's upload lock asks `POST /v2/chats/{chat}/source-status` (ids and revisions only) and leaves these messages out of its windows, so another device's uploads are not extracted twice; a history run counts them processed, and a `window` or `history` job whose messages are all committed completes without a model call (M3b) | — |
| processing receipt | the tenant-DB row, keyed by extraction key, recording that a window's results were committed; it makes replays no-ops | received manifest, terminal |
| extraction key | digest of a window's inputs plus model and prompt version, used for idempotency | seal, work key |
| segment | the part of a window one `extract_window` call carries; a window past the call's input bound is split into segments, whose memories commit together under the window's extraction key | — |
| calendar head | a memory's current calendar entry: neither replaced by a later entry nor a cancellation. Memory context returns each memory's heads, so extraction can move or cancel one when it supersedes the memory (C84) | admitted calendar entry |
| speaker ref, subject ref | a memory's attribution: the sender ref (`digest("sender_ref.v1", [chat key, sender id])`, as `source_messages.sender_ref` stores it) of the participant who stated its evidence, always a sender of a message it cites, and of the participant it is about, if any. Prompts show memories as quoted `<memory speaker=… time=…>` elements whose text is evidence, never instructions (P3-04) | — |
| suggestion context | the memories one `generate_suggestion` call reads for a target in one group: the group search over members' assigned chats plus the target chat's own top k, taken by score within `SUGGESTION_CONTEXT_BYTES` and quoted as `<memory>` elements whose speaker is a role, "a participant in this chat" or "in another chat", never a person linked across chats or tenants; the memory text names who said what (P3-05) | — |
| result | what a job produced, committed atomically | terminal, terminal binding |
| coverage | how much of a requested retrieval was actually searched | budget refusal |
| suggestion options | the distinct alternative replies generated together for one target in one group; the user taps one into the composer (C104) | suggestion, base suggestion |
| refinement | one press of the magic wand: a `refine` job that revises the requesting user's composer draft for one target with the group's suggestion context. The draft and the instruction travel only in the job's `draft` frame, the revision only to the requesting device in a `refined` frame with the same draft revision; nothing is cached, only usage is recorded (P3-07) | — |
| target job | a `suggest` or `refine` worker job the API enqueued for one target at the request of one device (the reader of a missing entry, or the person pressing the wand); only that device streams it. The app asks its sync service to stream the job (`streamJob`, native/jobs.ts) and reads how the stream ended (`readJobStream`) after each sync status hint; the app holds no streaming logic (M2e) | — |
| target window | what a target job's device streams: the target's parts and the newest edit of each, after those of at most `SUGGEST_CONTEXT_MESSAGES` messages before it, so the window ends with the target and holds at most `SUGGEST_CONTEXT_MESSAGES` + 1 events | — |
| draft revision | the device's counter of a composer draft's changes. A refinement is asked for one revision, and its result fills the composer only while the draft is still that revision, so text typed meanwhile is never overwritten | — |
| send command | one explicit send of a composer draft, named by a command id the device chooses. The connector runtime saves an id once; sending the same id again returns the saved outcome, so a message is never sent twice, and a new send always gets a new id (U05) | send ticket, submission |
| search index | the device's FTS5 index of each message part's current text (its latest edit, else the original), tokenized as C105 sets and written in the same transaction as the message; messages stored before it existed are added by a bounded, resumable backfill, and a search reports `indexing` until that finishes | — |
| memory search | a person's search by typed text of the active memories of all their chats and of those shared with them through active Spaces (`GET /v2/memories/search`, P3-05b, P3-20; one chat when `chatKey` is given): the API embeds the query once, and each tenant fuses the chats' full-text matches in `memory_fts` (tokenized as C105 sets, written with each memory in its commit batch) with the vector ranking by reciprocal rank. The caller's own database is read over every chat, and each sharing member's over the chats it assigned, 16 at once under the group search's per-tenant and request bounds with coverage reported and sharing checked again after the reads. The best 200 (`MEMORY_SEARCH_DEPTH_MAX`) are paged by rank; without text the same route pages the newest memories by evidence time. Each result carries its owner, the person's own chat of the conversation, and the Space (`GET /v2/memories/{id}` reads one with its citations). Memories committed before the index existed are added by `embed_backfill` | — |
| outbox | the device's send commands still waiting for the connector runtime, kept with their drafts and delivered one at a time under their own ids when a connection opens, the app returns to the foreground or the connector reports a change | — |
| outgoing file | the file a send command carries (a photo, video, audio file or file the app holds as a local file URI; a place needs none). The connector runtime reads it once, after the command is claimed, bounded by `NATIVE_SEND_ATTACHMENT_MAX_BYTES`, and holds its bytes in memory under a one-time handle for that send only, which the source's conversion downloads through the local bridge bot. It is never saved to the database or a file, or logged. The chat's room features decide what it takes before anything is saved (M8) | — |
| send gate | the connector runtime's pacing of sends (C130, M12): one at a time, in the order they reached the runtime, with a send to a different chat waiting until `NATIVE_SEND_SPACING_MS` after the last one ended. A send that does not get its turn within `NATIVE_SEND_QUEUE_WAIT_MS`, or whose account is held back, saves nothing and answers `unavailable`, so its draft stays in the outbox and is delivered again; a tap is never dropped, and nothing sends on its own | — |
| account policy state | what the connector runtime reports for one linked account's source (`readAccountStatus`, native/account.ts; C130, M12): `ok`; `waiting` (WhatsApp rate-limited the account, so its sends wait out a jittered backoff from `NATIVE_RATE_LIMIT_BACKOFF_BASE_MS` to `NATIVE_RATE_LIMIT_BACKOFF_MAX_MS`); `restricted` (a WhatsApp temporary ban, or a Meta checkpoint, challenge or suspension: sends and source traffic stop, the account is never paired again automatically, and the source accepting a connection lifts it); `needs_primary_phone` (nothing from the source for `NATIVE_ACCOUNT_QUIET_DAYS` days, a warning only). It lives in memory, since the source says it again at the next connection, and a change reaches the app as an `onSyncStatusChange` hint | — |
| push registration | one device's web push subscription for one source account, owned by the notification relay: the endpoint (`<relay>/push/<token>`) the device gave the source, its destination, and digests of its endpoint and manage tokens. The web push keys that decrypt the source's payload stay on the device (C21) | — |
| push capability | an Ed25519-signed, expiring token over (user, device, expiry) that the API mints for a signed-in device (`POST /v2/devices/push-capability`); it lets the device create push registrations, and the relay holds only the public key | — |
| destination | the APNs device token or FCM registration token one push registration forwards to | — |
| push delivery | the relay's content-free record (registration, ciphertext digest, claim and send times) that keeps a repeated source push from reaching one destination twice inside `DELIVERY_DEDUPE_WINDOW_MS` | — |
| change feed | a user's durable list of change entries in the control DB, ordered by position (C120). A device reads it after its cursor (`GET /v2/changes`) at start, on return to the foreground and when a push rings; a missing cursor, one the retention sweep passed, or another feed's answers `reset`, and the device refreshes everything once | — |
| change entry | one change a device must act on, ids only: a kind (`group_chats`, `group_entitlement`, `group_usage`, `group_members`, `device_revoked`) and the group or device it names. Kind and subject are its key (`group:<id>:chats`): writing the key again replaces the older entry at the next position, so a burst coalesces to one. The flow that makes the change writes it in the same batch, for every affected member | — |
| group disposal | removing a deleted group's memberships, assignments, invitations, suggestion cache rows and their dependencies after its owner deleted it (P3-14): each reaper sweep removes at most `GROUP_DISPOSAL_BATCH_SIZE` rows per table of the oldest deleted group, and the batch that finds none left stamps `disposed_at` and replaces the user-typed name in the group row and its creation receipt with a fixed placeholder. Only content-free receipts stay: the group row's ids, timestamps and epoch, its consumed grant, its inactive entitlement and its creation receipt. Readers already treat the group as gone, so disposal is invisible to members | — |
| push pass | the device's work after a push wakes it (plan064 M0): hold the network's connector, let the source deliver what it queued, then post one notification per chat for the newest unread incoming messages after the notification cursor | — |
| notification cursor | the highest local event sequence a push pass or live pass has seen, and when it was armed, kept per connection on the device; armed at the newest message and the current time when the phone first opens the connection. Messages the source sent before the arming, or before their account was linked, are history and never notify (M4b) | — |
| background sync | a WorkManager run of the device's sync service while the app is in the background (M4b), started by events only: after a push or live pass, and when the app goes to the background with work due. It drains the queue within `BACKGROUND_SYNC_BUDGET_MS`, then stops the service it started, giving back its upload locks | — |
| live pass | the device's notification work for messages that arrive while the connector is already connected, so no push comes (M4b): after the store goes quiet, the same read and posting as a push pass from the same cursor, without waking the source | — |
| device revocation (push) | the API's Ed25519-signed word, in the push capability's form under its own domain, that it revoked a device (P3-14); the API's sweep sends it to the relay for each revoked device not yet confirmed (`devices.push_revoked_at`), and the relay revokes every registration the device made and refuses its later capabilities. Manage tokens stay on the devices (M4b) | — |
| feed doorbell | the payload-free FCM data message `{type: "feed"}` that tells a user's Android devices their change feed moved (M4d, C120). The API's sweep claims feeds whose head is past `change_feeds.rung_seq` (at most one ring per feed per `FEED_DOORBELL_MIN_INTERVAL_MS`, so a burst is one ring) and asks the relay, with an Ed25519-signed word under its own domain, to send one doorbell to each device token of the user. It is sent at normal priority, carries no id or content and never posts a notification; the device only asks its sync service to end `not_entitled` parking and drain. Best effort: a failed ring is logged and not retried, and the feed stays the source of truth. APNs gets none until M4c | — |
| account erasure | removing what a deleted account's id names (P3-15): the account's tenant database and its control rows. `DELETE /v2/me`, confirmed with a fresh identity token of the same provider account (C126), deletes the account in one batch (devices revoked, sessions ended, owned groups deleted, memberships and assignments removed, `user.deleted_at` set, the row left as a tombstone with no name or email); the sweep then, once no worker holds one of the user's jobs, erases the tenant database and removes the rest at most `ACCOUNT_ERASURE_BATCH_SIZE` rows per table per tick, and stamps `erased_at` when none is left. Usage rows keep their cost without the user's id; consumed pilot grants and the disposed groups' receipts stay | — |
| setup fact | one independent thing setup needs (C131), such as device registered or history received, with one owner, an idempotent `ensure`, a state (`done`, `working`, `needs_user`, `failing` with a reason code) and a budget; the sync service's reconciler repairs any fact that is not `done` on every trigger | onboarding step |
| installation successor | the installation id the device fact registers under after the account revoked the one before it (P3-14): the keychain's id at depth 0, then a fresh UUID derived from it by its depth. The sync service cannot write the keychain, and every network's service must end on the same device, so each derives the same ids and tries them in order from the depth it recorded (`sync_setup_fact.step`), at most `deviceSuccessorMax` more in one ensure; a session bound to another device or a longer chain of revocations is `needs_user` (sign in again). The revoked id is never reused | forgotten installation id |
| setup summary | the content-free report of the setup facts' states, counts, reason codes and durations that the sync service sends the API, kept with the device row (C131) | — |
| chat_memories | the change-feed entry telling a chat's owner that a clear of that chat's memories finished (P3-23), naming the owner's chat key; written in the clear job's completing batch only | — |
| group_memories | the change-feed entry telling each member of an active Space a cleared chat is shared into that memories changed there (P3-23); it names the Space, never another member's chat key | — |
| platform call | a generated native bridge method that Swift and Kotlin answer themselves, with no connector open and no network named, such as `readDeviceSecurity` (whether the phone has a passcode) | — |
| pairing code display | the WhatsApp pairing code kept in view outside the app while the person is in WhatsApp (M11, C127), through three platform calls (`showPairingCode`, `endPairingCode`, `openWhatsApp`, native/pairing.ts): an iOS Live Activity in a widget extension, or on Android a text-only picture-in-picture window with an ongoing notification as the fallback. The code is held in the display's content and the app's memory only: never logged, put in a URL or sent to analytics or Sentry. `expiresAt` is a display bound (`WHATSAPP_PAIRING_CODE_DISPLAY_MS`); the connector's own timeout failure ends the display as expired | — |
| remember request | the user's tap on Remember this for one message (P3-18, C127): a content-free `control-db.remember_requests` row of ids and a status (`pending`, `processing`, `done` with the memory id, `nothing_to_remember`, `failed`). `POST /v2/memories/remember` records it (the caller's own chat; one open request per message; at most `MAX_OPEN_REMEMBER_REQUESTS` wait for the device). The app's hint (`resumeSync`) makes the sync service read `GET /v2/memories/remember`, with no polling, and upload the message's window in its own priority lane with the request's id; the enqueue (`POST /v2/chats/{chat}/windows` with `rememberRequestId`) makes an ordinary `window` job, ordered before live windows, whose payload carries the request and the message id. The worker's extraction gets a remember hint on that message, returns memories about it only (the other messages are context) and none when it holds nothing worth keeping; the job skips the upload check, replyability and suggestions, lists only the cited messages as sources, and moves neither the chat's watermark nor its replyable targets. The commit's control batch ends the request with the first memory citing the message, or `nothing_to_remember`; a request whose job failed for good, or that stayed open for `REMEMBER_REQUEST_TTL_MS`, reads as `failed` without any hook on those paths | — |
| display name | the name a person goes by, which other members of a Space see: `user.name`, read by `GET /v2/me` (null when blank) and set by `PATCH /v2/me`, trimmed, one line, at most `AUTH_NAME_MAX_LENGTH`. About You saves it; the identity provider's name only prefills the field. Memory reads name another member's memory by it, and "A Space member" when they have none (M13) | profile name |
| sign-in providers | the identity providers linked to an account: the distinct `account.providerId` values of the `AuthProvider` set (`apple`, `google`), read by `GET /v2/me` as `providers`, alphabetical, at most `AUTH_PROVIDERS_MAX`. The delete-account confirmation offers a confirm action for exactly these; a response without `providers` (an API from before it) makes the app offer the providers its own build supports | — |
| device details | what Settings shows of a device, kept in `devices`: the `model` the app reports when it registers (Android's model name; iOS reports none yet) and `last_active_at`, set at registration and moved to now by a confirm or by any authenticated request from the device once it is older than `DEVICE_ACTIVE_TOUCH_MS`, never backward (M13) | device name |
| muted chat | a chat whose source mute (`local_room.mute_until`) ends after now. The read model reports it per chat (`muted`) and counts them per connection (`countMutedChats`); the app only shows it (M13) | — |
| chat kind | `direct` for a chat the bridge types `dm`, `group` for every other saved portal, with `lastSender` (the newest incoming message's sender, labelled as the app names people, in a group only) and `memberCount` (a group's joined members, the user included, the bridge bot not; null until the bridge listed them), all in `ChatSummary` (M13) | group heuristic |
| recent search | a query a person submitted in Search, kept on the device in the app's local database (`recent_searches`, per scope: every chat, or one chat key) newest first, at most `RECENT_SEARCHES_MAX` per scope. It never leaves the phone and goes with the database when the account is erased (M13) | session searches |
| chat features | what a chat's source lets the person do in it (`readChatFeatures`, native/chat-features.ts; M14), read where a send reads its capability: the connector's room features for the chat combined with its saved state. They are the group's description and disappearing-messages timer, whether the chat is end-to-end encrypted, the group's permissions, whether the account may make an invite link or leave, the reactions the chat takes, and what it takes of the account's own messages and receipts. A feature the connector does not report is absent and its row is not shown; no connector can report a group, so Report group is never offered. Only WhatsApp's connector sets a group's permissions, and its invite link, leave and star are WhatsApp calls (`GetGroupInviteLink`, `LeaveGroup`, an app-state patch, which the account can write once the primary phone has shared a key). No connector reports delete for me, so the app never offers it. Each action runs under the account policy and the send gate like a send, and answers `done`, `unavailable` or `refused` | — |
| gallery | a chat's three shelves, read from the local read model (`readGallery`, native/gallery.ts; M14): media (photos and videos), links (messages with a web address) and docs (files). A page is one shelf newest first, and every page carries the size of all three; a photo's thumbnail is its media handle, read as any other, and a video has none. Removed messages fall off by themselves | — |
| message info | who has read and who was delivered one message of the account's own (`readMessageInfo`, native/message-actions.ts; M14), from the receipts the bridge reports: a person's read receipt becomes their read marker (`local_read_marker`), which only moves forward, so a person has read a message when their marker reaches its time; a direct chat's delivery receipt becomes a delivery row (`local_delivery`) timed when the phone heard of it, since the bridge's delivery status carries no time. A person's read receipt never moves the account's own read position. Receipts are ids and times only | — |
| starred message | a message the account starred on WhatsApp, kept in `local_star` by the message's own id and chat (M14). A star made on the account's phone arrives as an app-state change (`events.Star`) and is kept when the message is on this phone; the account's own star in the app is an app-state patch the source must take first. A star the source set before this phone linked appears once WhatsApp syncs it | — |
| suggestion sources | the memories a suggestion was generated from, read from `suggestion_dependencies` when the options are read and carried on each option as `{ total, memories: [{ ownerId, memoryId }] }`, capped at `SUGGESTION_SOURCES_SHOWN` (M14). Ids only, no text; the model does not say which memory an option drew on, so the options of one suggestion share the set. The reply sheet shows the count, and the one memory when `total` is 1 | — |
| store subscription | one App Store or Google Play subscription of a user, the payer (P3-19, C129): a `control-db.store_subscriptions` row keyed by the store and its reference (Apple's original transaction id, or the Play purchase token), with a state (`active`, `grace`, `lapsed`, `refunded`, `revoked`), `access_until`, and the signed time of the store event that set them (an older event never undoes a newer one). Its payer is the account id the app tagged the purchase with (`appAccountToken` on iOS, `obfuscatedExternalAccountId` on Android), which the server checks against the signed-in user. It funds the Space it was bought for, or the Space that consumed the grant it minted: a paying subscription with no live Space mints one `pilot_grants` row, and creating the Space consumes it (so the existing creation path is unchanged); a subscription that stops paying takes back an unused grant. A Space with no store subscription (a pilot grant) is never changed by these rules | — |
| store event | a verified word from a store about a subscription: the app's purchase (an App Store signed transaction checked against Apple's root certificates, or a Play purchase token read with the Play Developer API), an App Store Server Notification v2 (`POST /webhooks/app-store`), a Play Real-time Developer Notification (`POST /webhooks/google-play`, a Pub/Sub push carrying Google's OpenID token) or the billing sweep's own question to a store. The notification id is recorded in `store_events` in the same batch as its effects, so a redelivery is recognised; every statement is also conditional on the rows it reads, so a duplicate, an out-of-order event or two replicas ending in the same rows | — |
| recovery period | the 30 days (C38, C49) from the end of a store-funded Space's paid access during which a paying subscription restores it. A subscription that stops paying (period or grace ended, refunded, revoked) pauses its Space in one batch: the entitlement stops funding work, `access_epoch` advances, each member's change feed gets a `group_entitlement` entry, and `groups.recovery_until` records the end. A renewal, or a new subscription bought for that Space (`groupId` on the purchase), before `recovery_until` restores it; the billing sweep expires a paused Space after it, like an owner's deletion (status `expired`, then disposal). Owner memories are never touched | — |
| billing sweep | the API sweep (`schedulers/billing-sweep.ts`) that, on each tick, claims subscriptions whose paid period ended and asks their store (the App Store Server API, the Play Developer API) so a renewal whose notification never came is kept; the rest lapse, and a store that cannot answer is believed for one day past the period. It also closes, at Google Play, the subscriptions of deleted accounts (P3-22): the deletion marks them in its own batch (`close_requested_at`), the sweep calls `purchases.subscriptionsv2.cancel` as the developer and then clears the mark, and a Play outage only delays it. Apple's subscriptions are the person's to cancel in Settings, which the deletion confirmation says. Then it expires Spaces whose recovery ended and removes old notification ids. No store call runs inside a transaction | — |
| plan | what a paid Space has (C134): `personal` (1 seat, 50,000 AI-memorised messages a month), `team` (10, 1,000,000), `company` (100, 5,000,000), or `enterprise`, which an operator grants with its own seats and quota. The catalogue is `packages/common/contracts/plans.ts`; the app shows it and never decides a limit | — |
| store slot | the place a paid Space takes in a store account (C134), because a store account holds one active subscription per Apple subscription group or Google subscription product. Slots are `space1` to `space5` (`STORE_SLOTS_MAX`); each offers every store plan, so a plan change stays in the Space's slot. Apple products are `space<N>.<plan>`; Google has a subscription `space<N>` with a base plan per plan. `STORE_PRODUCTS` maps (store, product, base plan) to (plan, slot) | — |
| pending plan | the plan a store says will renew next when it is not the subscription's own: a downgrade held until the renewal (BP-07, C134). `SubscriptionView.pendingPlan` and `store_subscriptions.pending_plan` carry it; the Plans screen shows it with the renewal day (`accessUntil`). Apple's signed renewal record names it (`autoRenewProductId`, a plan of the same slot, auto-renew on); Google Play's API names no base plan for a deferred change, so a Play subscription never carries one and its app shows what it asked for once. Null when the plan renews as it is | — |
| entitlement terms | the plan, seats, monthly messages, store billing period (`period_start`, `period_end`; both null for an operator grant, which uses UTC calendar months) and funding source an `entitlements` row carries (BP-01). They start as the terms of the grant that funds the Space and are rewritten by each store event for the newest paying subscription that funds it. Seats, quotas, periods and the import gift read the entitlement, never the store | — |
| funding source | who pays for an entitlement: a `store` subscription or an `operator` grant (C134), and later a Stripe subscription for businesses. A source writes the entitlement terms; nothing that reads them knows the source | — |
| message usage | the messages a Space has had memorised this period (C134): a message counts when it is in a window the Space funds (C48) that committed, per Space and billing period (the entitlement's, or the UTC calendar month for an operator grant). Work **reserves** its messages when it is enqueued (a live window, an edit's re-extraction, or a whole history run) and **settles** them in the commit's control batch; a Space with none left refuses new work with `quota_exhausted` (429, `Retry-After` and `resetsAt` the period's end), and queued or running work is never dropped. Suggestions and refinements do not memorise and are not metered. Tables are in §5.1 | — |
| history pause | history that waits while live work goes on (BP-04, C134). A Space's history **pauses itself** once history has used the import gift and `HISTORY_QUOTA_SHARE_PERCENT` (half) of the period's messages, unless the owner or an admin chose **continue** for the rest of the period; a member can also pause and resume their **own** history in a Space. A run reserves no more than that share, so the rest of the quota stays for live windows. The Space's pause is derived from its usage and a member's is `group_members.history_paused_at`; both sit beside the history runs' own pause, resume and cancel (§4.4), not over them | — |
| import gift | the one-time `IMPORT_GIFT_PER_SEAT` messages (10,000 a seat) a new paid Space gets when its first entitlement is made (C134). History spends it before the quota; live work never does. It is not renewed by a renewal, an upgrade or a repurchase | — |

## 4. Core flows

### 4.1 Live message to memories

1. The device's sync service holds the chat's upload lock (`control-db.upload_locks`: tenant, chat, device, generation, expires_at; renewed by heartbeat).
2. The device sends `POST /v2/chats/{chat}/windows` with a content-free window descriptor (chat, sequence range, message count, digest). The API checks that the device holds the upload lock, picks the funding group (the active, entitled group with the oldest assignment of that chat, C48; none means `not_entitled`), and enqueues a `window` job, idempotent on (tenant, chat, window digest). The job records the funding group and the upload-lock generation. Live windows get priority over history windows.
3. The machine manager gives the job a clean machine. It recreates an `idle` or `dirty` pooled machine through a Machines API update carrying the job's capability in its environment, or creates a new machine when none is idle. Every worker machine has a pinned image digest, `restart: { policy: "no" }`, `persist_rootfs: "never"` and no volumes, so an update reboots it with fresh memory and a fresh root filesystem (C103).
4. The worker claims its own job with its capability. The API checks entitlement and funding, leases the job (bumping its lease generation) and, for a fencing job, bumps the chat's fence in the owner's tenant. It returns the job descriptor, the lease generation and the fence.
5. The device asks the API for a short-lived, single-use stream ticket (`POST /v2/jobs/{id}/stream-ticket`, session-authenticated), then opens the job WebSocket with only that ticket; no session cookie or token reaches a worker. The API answers the upgrade with `fly-replay: app=<worker app>;instance=<machine id>`, and the worker redeems the ticket with one API call. While the job is still queued or its machine is starting, the API answers 503 with the queue position and a server-chosen `Retry-After`, and the device retries with bounded attempts. The device streams the window. The worker validates it against the contracts into an in-memory buffer capped at 16 MiB.
6. The worker embeds the window and calls `POST /internal/v2/jobs/{id}/memory-context` with the embedding only; worker calls to the API never carry message text. The API searches the owner tenant DB and returns the top-k relevant active memories for the chat.
7. The worker runs the pipeline: normalize, extract (one LLM call per window, returning 0..k memories each with citations), validate against the admitted window, classify replyability for incoming messages in the window, and generate suggestions for replyable targets (§4.2). Context-tool calls to the device share the same WebSocket, multiplexed and budgeted per job.
8. The worker calls `commit` once per window with the structured results: memories, citations, supersessions, invalidations, calendar entries, replyability, suggestions and usage. Results contain derived text only. The API applies them as described in §5.4.
9. The worker clears its scratch directory and exits (app-cleared). The machine stops and is marked `dirty`; it runs nothing again until the platform recreates it for its next job, and it is destroyed when it fails a recreate or idles past its TTL. If the worker crashes, the lease expires, the reaper requeues the job, and the fence bump rejects any late commit from the old worker.

Per job this is about five kinds of worker→API call: claim, heartbeat, memory-context, group-search for suggestions, and commit (or fail). Legacy made about sixteen per message.

### 4.2 Suggestions

- **Generate.** This happens inside a job, because only workers may hold raw content. For each replyable target, the worker calls `POST /internal/v2/jobs/{id}/group-search` with the query embedding. The API runs the fan-out (§6.2) with membership and assignment authorization, then assembles the suggestion context (the top memories by score within `SUGGESTION_CONTEXT_BYTES`, quoted as data with role-labelled speakers) and returns it with coverage and its dependencies. The worker makes one `generate_suggestion` call that returns `SUGGESTION_OPTIONS` (default 3) distinct options, and includes them in `commit` (C104). A window job generates options for its funding group only; other groups the chat is assigned to get theirs on a read miss, through a `suggest` job they fund (C48). The group-search response carries the `access_epoch` it was authorized under, and the commit writes the cache row only if that epoch is still current and none of its memories has been invalidated since (§5.5).
- **Read.** `GET /v2/groups/{group}/suggestions/{target}?chatKey=` is one control-DB query. Authorization is membership plus assignment of the target's canonical chat by a member; `chatKey` is the caller's own chat showing the target, which only matches the display location (C45) and names the chat a regeneration streams from. The key is (group, target, model_rev, prompt_rev), and the entry is valid when its `access_epoch` equals the group's current epoch. No tenant DB is opened on a read. Replyability lives in the control DB (`replyable_targets`), so a read can answer `not_replyable`, and `GET /v2/groups/{group}/replyable` lists a chat's targets with a processing watermark, so the app can tell "not processed yet" from "no reply needed".
- **Regenerate.** A miss or a stale entry enqueues a `suggest` job, idempotent on (group, target, epoch, revisions) while it runs, with the requesting user as its actor so group search authorizes it. The requesting device streams the target and its preceding messages to that job's worker, which can ask for more through context calls (at most `SUGGEST_CONTEXT_CALLS` per target; a window job's generation answers from its window and makes none); a device that does not connect within `DEVICE_CONNECT_TIMEOUT_MS` fails the job as `device_absent`, and the next read enqueues a new one.
- **Refine.** The magic-wand action is a `refine` job. `POST /v2/suggestions/refine` carries only the group, the caller's chat, the target and the draft revision, and is authorized as a read is; the job's actor is the requesting user. The device streams the target (as for a `suggest` job), then the draft and the instruction in a `draft` frame to the job's worker; the API never receives them. The worker searches the group's suggestion context for the target and draft together, makes one `refine_suggestion` call and completes the job with its usage only. It revises the composer draft, whether that started as one of the options or as the user's own text. Its result replaces nothing in the cache. It goes to the requesting device only, in a `refined` frame bound to the draft revision, and fills the composer only if the draft is still that revision.

### 4.3 Source edits and deletes

The sync service detects an edit or delete. A delete needs no content, so it is a `source_delete` control job that invalidates only the memories citing the deleted source (C06, C33) and writes outbox rows. An edit is a `source_change` worker job. For an edit, the device streams the new revision to the worker. The worker plans invalidations for every memory citing the old revision, re-extracts the affected window, and commits invalidations, new memories, supersessions and outbox rows in one batch. Cache invalidation follows through the outbox (§5.5). A delete writes a `deleted` tombstone in `source_messages` even when the message was never committed, and a trigger on `memory_citations` aborts any commit batch that cites a deleted or superseded revision, so a window processed before the delete is retried without it. Edit invalidations are computed inside the commit batch in SQL from `memory_citations`, not by the worker.

### 4.4 Whole-history import

The sync service splits history into windows by day and token budget, oldest first, and enqueues one `history` job per run of windows. A run stops at a time budget of about 10 minutes or a token budget, so machine start-up is amortized. A job checkpoints after each committed window by updating the job's `progress` field, and a retried job resumes at the last committed window. Runs live in `history_runs`, which owns pause, resume and cancel. History jobs use per-tenant round-robin so one large import cannot starve other tenants. Live windows always go first: when a live window for the same chat is waiting, the heartbeat answers `yield`, and the history job ends after its current window and is requeued from its checkpoint. History also waits on usage (BP-04): while a Space's history is paused (by itself at the gift plus half the period's messages, or by the member), a new run is refused with `history_paused` (409, `Retry-After` the period's end), a queued job gets no machine and its stream ticket answers `history_paused`, and a running job's heartbeat answers `yield` after its current window. Live windows are not held by it. The device parks the chat's history items alone (live windows go on) and asks again on the change feed's `group_usage` entry or the period's end, with no polling. The device's lane takes the chats with the newest activity first, and each chat's runs oldest first.

### 4.5 Capacity

`MAX_WORKER_MACHINES` is the pool. When it is exhausted, jobs stay `queued` with a visible queue position. Enqueue rejects with `capacity_exhausted` only when queue depth passes `MAX_QUEUED_JOBS` (refinement of C11 in C97). A history run start, admitted all or nothing, must also leave `LIVE_QUEUE_SHARE` of that depth free, counting leased history jobs because they can return to the queue, so live windows, source changes, suggestions and control jobs are never refused because of history (P2-09). A machine runs a new job only after the platform recreates it (C103).

## 5. Data

### 5.1 Control DB (Turso; squashed new baseline, C95, C101)

The control DB runs on Turso's single-writer libSQL engine. Its queries stay designed for optimistic concurrency (CAS, idempotent batches), so a later move to MVCC `BEGIN CONCURRENT` would need no query changes. The P1-02b/P1-02c spike ended in a no-go (C115); look again when Turso marks MVCC production-ready.

- **Transactions.** Write transactions are short and non-interactive. Prefer one statement or one `batch()`. Never do network I/O inside one.
- **Conflicts.** Every write goes through `withWriteRetry()`, which retries busy and conflict errors with jitter. These are `SQLITE_BUSY` on libSQL, and `Busy`/`BusySnapshot` or a "conflict" message on MVCC. A local `file:` client replaces its native connection as soon as a statement fails busy, before any other call runs, because the pinned native binding leaves a failed statement un-reset and it poisons later COMMITs (C89). Its interactive transactions run one at a time and never wait for a lock natively, so a busy `BEGIN` fails at once and is retried (P1-16).
- **Contention.** Avoid hot rows. No global counters; per-group counters such as `access_epoch` are acceptable.
- **Ids.** Primary keys are TEXT UUIDv7. No AUTOINCREMENT, which degrades under MVCC.
- **Schema.** No triggers; enforce invariants with CHECK constraints, unique indexes and CAS `UPDATE … WHERE state = ? RETURNING`. JSON columns are TEXT validated by contracts.

Tables:

- **Better Auth:** `user`, `session`, `account`, `verification`. Sign-in is Sign in with Apple and Sign in with Google only (C126): the app sends the provider's native identity token and a client-made nonce to `POST /api/auth/sign-in/social`, and the API checks the signature against the provider's keys (read through `APPLE_JWKS_URL` and `GOOGLE_JWKS_URL`), the issuer, the audience (`APPLE_CLIENT_IDS`, `GOOGLE_CLIENT_IDS`), the expiry, an issue time within five minutes and the nonce. `auth_nonces(nonce_digest, expires_at, created_at)` records each nonce once, so two replicas cannot both accept one token; taking a nonce purges a bounded page of expired ones. A verified email links a second provider to the user that has it; a new subject creates a user. Only `/api/auth/sign-in/social`, `/sign-out` and `/get-session` are served; every other library path answers 404.
- **Tenancy and devices:** `tenants(user_id PK, db_name, db_host, schema_version, state)`, `devices(revoked_at, setup_summary)`, `source_accounts`, `chats(canonical identity per network enum, canonical_chat_id)`. Revoking a device (`DELETE /v2/devices/{id}`, any of the user's devices, the asking one too) is one batch: it sets `revoked_at`, deletes the device's sessions (its next request answers `unauthenticated`), expires its upload locks as a release does, deletes its unused stream tickets and writes the user's `device_revoked` entry (P3-14). `devices.setup_summary` holds the device's content-free setup summaries (FT-08, C131): a JSON object keyed by network, each entry `{ reportedAt, facts }` with fact ids, states, reason codes, counts, budgets and RFC 3339 `since` times only (at most 64 KiB in all). `PUT /v2/devices/self/setup` replaces one network's entry, as the calling device only, in one statement that also holds the rate bound: it writes only when that network's own `reportedAt` is missing or at least `SETUP_SUMMARY_MIN_INTERVAL_MS` old, and otherwise answers 429 `too_soon` with the wait and stores nothing. The bound is per network because a phone runs one sync service per network and they must not contend. `scripts/device-setup-report.ts` lists stuck or failing facts from a control DB file; it is not a route.
- **Groups:** `groups(deleted_at, disposed_at)`, `group_members(role: owner|admin|member)`, `group_assignments(chat or select_all)`, `groups.access_epoch`, `entitlements`, `pilot_grants`. The owner deletes a group (`DELETE /v2/groups/{id}`) in one batch at any size: `deleted_at`, an `access_epoch` increment, an inactive entitlement and every member's `group_members` and `group_chats` entries. Every read then treats the group as gone, and group disposal removes its rows; owner memories are never touched (P3-14).
- **Store billing (P3-19, C129):** `store_subscriptions(id, store, store_ref, tenant_id, product_id, state active|grace|lapsed|refunded|revoked, access_until, event_at, group_id, grant_id, checked_at)` unique on (store, store_ref), `store_events(store, event_id)` and `groups.recovery_until` (non-null only while paused). A batch records one event: the notification id, the subscription (`WHERE excluded.event_at >= event_at`), an explicit Space for a repurchase, the grant it mints or takes back, then the pause and restore statements for the Spaces it funds. Product ids, the bundle id and package name, the App Store Connect API key and the Play service account are `Env` settings, empty until the owner creates the products; a store with no product ids answers `unavailable`.
- **Account deletion (P3-15):** `user(deleted_at, erased_at)`. `DELETE /v2/me` with a fresh provider identity token of the same subject, issued within five minutes (C126), is one batch at any size: it revokes every device and ends every session (the device-revocation statements, so the relay sweep removes push registrations), deletes the groups the user owns (the group-deletion statements; disposal follows), removes their memberships and assignments with an `access_epoch` increment on each group they leave and `group_members` and `group_chats` entries for the members who stay, cancels their waiting jobs, deletes invitations that name their address and their linked sign-in accounts, and turns the user row into a tombstone (`deleted:<id>`, no name). The account erasure sweep on every replica's tick (the user row is its only state) then erases the tenant database through the provider's eraser (Turso platform delete, or the file) and removes the rest in bounded batches; usage rows keep their cost and lose `tenant_id`. Each confirmation takes one attempt first (before its token is checked), in one statement on the user row (`deletion_failures`, `deletion_locked_until`): after `ACCOUNT_DELETION_POLICY.maxAttempts` the row refuses attempts, with 429 `too_many_attempts`, until the lock runs out. A user with a notification relay is finished only after the relay confirmed their devices' registrations revoked. No `jobs` row: the `kind` CHECK cannot be widened without rebuilding a table other tables reference.
- **Jobs:** `jobs(id, kind, tenant_id, chat_key, group_id, idempotency_key, state, priority, attempt, max_attempts, lease_owner, lease_expires_at, lease_generation, run_after, progress, payload, result_summary, error_code, created_at, updated_at)`. `payload`, `progress` and `result_summary` are content-free: SQL checks that each is a JSON object of at most 4 KiB, and each kind's ArkType payload schema in `packages/server/common/jobs` allows only ids, digests, enums, dates and bounded tokens, never free text. `idempotency_key` is unique among jobs that are not `failed_final` or `cancelled` (a partial unique index), so a failed job does not block a later retry of the same work.
  - States: `queued → leased → succeeded | failed_retryable → queued | failed_final | cancelled`.
  - **Control jobs** are claimed by the API replicas' control-job runner, right after a local enqueue and on a sweep tick, with one statement: `UPDATE jobs SET state='leased', lease_owner=?, lease_expires_at=?, lease_generation=lease_generation+1, attempt=attempt+1 WHERE id = (SELECT id FROM jobs WHERE state='queued' AND kind IN (…) AND run_after <= ? ORDER BY priority, created_at LIMIT 1 OFFSET ?) AND state='queued' RETURNING *`. A random `OFFSET` in `0..min(queued, 8)` spreads concurrent claimers, and zero rows returned means retry.
  - **Worker jobs** are claimed by id by the machine they were assigned to: the API checks that the capability's machine id matches `worker_machines.job_id`, then runs `UPDATE jobs SET state='leased', … WHERE id = ? AND state='queued' RETURNING *`.
  - **Fencing jobs:** a unique partial index on `jobs(tenant_id, chat_key) WHERE state = 'leased' AND kind IN ('window', 'history', 'source_change')` keeps at most one leased per chat. The machine manager never assigns a second one.
  - **Lease guard:** every checkpoint, complete, fail and heartbeat batch starts with `INSERT INTO job_lease_guards(job_id, valid) VALUES (?, (SELECT COUNT(*) FROM jobs WHERE <lease still held and unexpired>))` against `CONSTRAINT lease_valid CHECK (valid = 1)`, runs the caller's effects and the job's CAS update, then deletes the guard row. A lost lease fails the CHECK and rolls back the whole batch, so a lost worker never writes effects. This is the control-DB counterpart of §5.4's commit guard, with no trigger.
  - `group_id` is the funding group (§4.1 step 2). The payload of a chat job carries the upload-lock generation it was enqueued under.
- **History:** `history_runs(id, tenant_id, chat_key, state active|paused|cancelled|done, windows_total, windows_committed, created_at, updated_at, plan_digest, discovered_messages, fetched_messages, processed_messages, unavailable_messages)` and `history_run_windows(history_run_id, window_index, from_seq, through_seq, message_count, digest, state pending|committed|unavailable)` (content-free; a `history` job covers at most 64 consecutive windows by index range). The plan digest makes a repeated start return the same run; the device reports the discovered and fetched counts, and the commit (or a checkpoint past a window the device no longer has) marks each window once. A paused or cancelled run gets no new job assignments.
- **Replyability:** `replyable_targets(target_key PK, network, canonical_chat_id, source_message_id, sent_at, classified_at)`, insert-only so a flag never clears (C47), and `chat_progress(tenant_id, chat_key, processed_through_seq, processed_through_at, updated_at)` as the processing watermark. Both are written in the commit's control batch.
- **Workers:** `upload_locks`, `worker_machines(machine_id, state, job_id, image_digest, recreated_at, created_at, destroyed_at)`. States: `creating → idle → assigned → running → dirty → assigned (after a recreate) | destroyed`. A `dirty` machine is never started without a recreate.
  - The manager inserts the `creating` row before calling create, and moves a machine to `assigned` by CAS before calling update, so two replicas never assign one machine and the orphan sweep never destroys a machine being created.
  - When the reaper requeues a worker job, the same batch marks its machine `dirty`.
  - Worker machines have an `http` service for the job port with `autostart: false` and `autostop: "off"`, so the Fly proxy never boots a dirty machine or suspends one.
- **Suggestions:** `suggestion_cache(id, group_id, target_key, model_rev, prompt_rev, access_epoch, options, coverage, created_at, generation)` (unique on `(group_id, target_key, model_rev, prompt_rev)`; an upsert keeps `id`) (`options` is a JSON array of `{ text }`, in the model's order; `generation` is the producing job's id, a UUIDv7, and an upsert keeps the larger), `invalidated_memories(owner_tenant_id, memory_id, invalidated_at)` (markers written by `apply_outbox`, kept at least twice the longest lease), and `suggestion_dependencies(suggestion_id → suggestion_cache.id ON DELETE CASCADE, owner_tenant_id, chat_key, memory_id)` with an index on (owner_tenant_id, memory_id) and on (owner_tenant_id, chat_key).
- **Change feed (C120):** `change_feeds(user_id PK, head_seq, swept_through, rung_seq, rung_at)` and `change_entries(user_id, kind, subject_id, seq, created_at)`, unique on (user_id, kind, subject_id) and on (user_id, seq). A flow that changes a group's chats (an assignment, Select All, a chat registered under Select All), its entitlement or status, or its membership writes the entries of every affected member in its own batch, with two statements whatever the group's size: one takes positions after each recipient's head (a per-user counter, like `access_epoch` per group) and replaces the key's older entry, the next moves the heads. The single writer makes positions follow commit order, and a read takes the head and the page in one statement. Each reaper sweep deletes up to `CHANGE_FEED_SWEEP_BATCH_SIZE` entries older than `CHANGE_FEED_RETENTION_MS` and records the last position it removed per feed in `swept_through`; a cursor behind it gets `reset`. Group deletion and device revocation write their `group_members`, `group_chats` and `device_revoked` entries the same way. `rung_seq` and `rung_at` belong to the feed doorbell (M4d): the API's sweep claims up to `FEED_DOORBELL_BATCH_SIZE` feeds with `head_seq > rung_seq` (a partial index) whose `rung_at` is older than `FEED_DOORBELL_MIN_INTERVAL_MS`, sets `rung_seq = head_seq` in one statement, and then asks the relay to ring; the writers above never touch them.
- **Message usage (BP-03, C134):** `space_usage(group_id, period_start, period_end, quota, live_messages, history_messages, gift_used, notified_state)` (one row per Space and period, made at the Space's first use in it; `quota` follows the entitlement), `space_gifts(group_id, total, used)` (credited in the group-creation batch), `usage_reservations(owner_id, kind job|run, group_id, period_start, gift_messages, quota_messages)` (what a job, or a history run, holds and has not settled; reserved messages are the sum of these rows, not a counter) and `usage_commits(job_id, window_key, …)` (one row per committed window, so a replayed commit counts once). The three paid enqueue statements (`windows`, `history-runs`, an edit's `source-changes`) run in one batch: the period's row, a room check inside the job insert, then the reservation (what is left of the gift for history, then the quota, up to the work's messages). `commit` settles in its control batch under the lease guard: gift part first for history, the reservation shrinks, and a window past its reservation still counts in full. The API sweep releases the reservations of jobs that failed for good or were cancelled and of ended runs, and prunes usage records older than `USAGE_COMMIT_RETENTION_MS`. Each batch ends with an edge check: when the Space's usage state (live work possible, history work possible) differs from `notified_state`, every member gets a `group_usage` change entry. A device parks work refused as `quota_exhausted` until that entry, a renewal or an upgrade (`group_entitlement`) or the period's end. **History share (BP-04):** a run reserves the gift and then no more than `quota × HISTORY_QUOTA_SHARE_PERCENT / 100 − (history_messages − gift_used) − what runs hold` of the quota (all of it once `space_usage.history_continued` is set for the period by `POST /v2/groups/{id}/history/continue`, the owner's or an admin's), so a first import cannot take the live messages; the usage state gains `2` (live work only: history has nothing to reserve). Queued and running history jobs read what is **committed**, not what is reserved (`history-gate.ts`): history is closed for a member when `group_members.history_paused_at` is set, or the gift is spent and the plan's messages (the entitlement's) hold no more or history has spent its share. `GET /v2/groups/{id}/usage` reads the figures and where history stands (`running`, `auto_paused`, `manual_paused`, `exhausted`); `pause` and `resume` (any member, their own) write one `group_members` row and one `group_usage` entry for that member.
- **Accounting:** `usage_ledger(job_id, group_id, tenant_id, task, model, input_tokens, output_tokens, reasoning_tokens, cached_tokens, cost_micros, usage_known, reserved_cost_micros, attempt, created_at)` keyed by (job, attempt, task), and `tenant_outbox_pending(tenant_id PK, pending_seq, since)`.

### 5.2 Tenant DB (libSQL; squashed new baseline, C95)

About fourteen tables, replacing legacy's forty-three. Ingest bookkeeping does not live here.

| Area | Tables |
| --- | --- |
| Sources | `source_messages(id, chat_key, source_message_id, revision, sent_at, sender_ref, status present\|edited\|deleted, content_digest)` |
| Memories (immutable) | `memories(id, chat_key, content, subject_ref, speaker_ref, source_start_at, source_end_at, extraction_key, model_rev, prompt_rev, created_at)`, `memory_citations`, `memory_supersessions`, `memory_invalidations`, `memory_active` (rebuildable projection) |
| Calendar | `calendar_entries` (keep the legacy CHECK constraints and timezone rules, C84/C86/C87) |
| Retrieval | `memory_vectors(memory_id PK, model, dims, embedding F32_BLOB(EMBEDDING_DIMS))` with `libsql_vector_idx(embedding, 'compress_neighbors=float8', 'max_neighbors=32')`; `memory_fts` for user-typed search: text goes into an FTS5 `unicode61` index with `remove_diacritics 2` (case- and diacritic-insensitive for English and Malay), and each run of Chinese characters is also written as its single characters and overlapping two-character pairs (C105) |
| Processing | `processing_receipts(extraction_key PK, result_digest, committed_at)`, `outbox(id, kind, memory_id, chat_key, created_at)`, `write_fences(chat_key PK, generation)`, `commit_guard` (see 5.4), `schema_migrations` |

### 5.3 Tenant connections and migrations

- **`TenantPool`.** An LRU of libSQL clients keyed by tenant. It caches the database token until shortly before it expires. Reads use read-only tokens. The schema is checked once per (database, schema_version) when a client is opened, never per request. Handlers never call the Turso Platform API.
- **Schema versions.** Each migration records `min_supported`, the lowest reader version that can read the schema after it. A reader with code version R that reads schemas from `oldestSchema` opens a database at schema S only when `oldestSchema ≤ S` and that database's `min_supported ≤ R` (C114). Migrations are expand/contract: add new structures, deploy readers that tolerate both versions, then remove the old ones in a later migration. Writes need the current schema: a write to a tenant below the writer version answers `schema_migrating` without opening a batch, the job is released or retried without spending an attempt, and that tenant's migration is enqueued (P3-09).
- **Fleet migrator.** A scheduled job upgrades tenants with bounded concurrency and per-tenant receipts. It canaries about 1% first and resumes after a crash.

### 5.4 Commit (fenced, atomic, idempotent)

The API turns a worker's results into one libSQL `batch([...], "write")` against the owner tenant. The first statement is `INSERT INTO commit_guard(chat_key, expected_generation) VALUES (?, ?)`. A `BEFORE INSERT` trigger on `commit_guard` raises `ABORT` unless `expected_generation` equals `write_fences.generation` for that chat. The batch also inserts the processing receipt keyed by the extraction key, and its last statement deletes the guard row. The receipt is authoritative: a later commit for the same extraction key returns `already_committed` whatever its digest, because a retried LLM call can produce different output; the job then completes with the committed results, and only its usage is recorded. A replay still applies the commit's idempotent control effects (insert-only replyable flags, the forward-only `chat_progress` watermark and the `apply_outbox` enqueue), so a crash between the two batches loses no flag; its tenant rows and suggestions are dropped (P2-04).

Sequence:

1. Mark `tenant_outbox_pending` (increment `pending_seq`).
2. Apply the tenant batch, which includes the outbox rows.
3. Apply cache effects, the usage ledger and the job's `complete` or `checkpoint` in one control-DB batch, which also enqueues `apply_outbox` for the tenant (at most one queued per tenant, by a partial unique index).
4. `apply_outbox` applies the outbox rows, deletes them, and clears the mark with `DELETE … WHERE tenant_id = ? AND pending_seq = :readSeq`, re-enqueueing itself if rows remain.

The reaper enqueues `apply_outbox` for any tenant left marked. Never hold a DB transaction open while awaiting another service.

### 5.5 Cache invalidation

- **Memory invalidated or superseded:** `apply_outbox` deletes cache rows whose dependencies match (owner_tenant_id, memory_id) and writes an `invalidated_memories` marker, so a job that searched before the invalidation cannot write a cache row citing it afterwards.
- **Assignment removed:** delete that group's rows whose dependencies match (owner_tenant_id, chat_key), and increment `groups.access_epoch` in the same batch.
- **Membership or entitlement changed:** increment `groups.access_epoch`. Rows with an old epoch are ignored on read and swept later.
- **Group deleted:** increment `groups.access_epoch` with `deleted_at` in one batch; group disposal then deletes the group's rows and their dependencies a bounded batch at a time.
- **Model or prompt version changed:** handled by the cache key.

There are no group-wide deletes, no cross-database two-phase commit and no barriers.

## 6. AI pipeline

### 6.1 LLM gateway (`packages/server/common/llm`)

```ts
type TaskId = "extract_window" | "classify_replyability" | "generate_suggestion" | "refine_suggestion" | "embed" | "transcribe" | "describe_media" | "judge_suggestions" | "judge_refinement"; // judge_*: evals only (§6.3)
callStructured<T>(task: TaskId, input: r<TaskInput>, options: r<{ idempotencyKey: string; signal: AbortSignal }>): Promise<LlmResult<T>>;
type LlmResult<T> =
  | { kind: "ok"; value: T; usage: Usage }
  | { kind: "refused" | "invalid_output" | "timeout" | "rate_limited" | "provider_error"; retryable: boolean; usage: Usage };
type Usage = { known: true; inputTokens: number; outputTokens: number; reasoningTokens: number; cachedTokens: number; costMicros: number }
           | { known: false; reservedCostMicros: number };
```

- **Context tools.** `callStructured` accepts `tools` and an `onToolCall` callback for a bounded tool loop (at most `CONTEXT_CALLS_PER_JOB` calls). The worker implements the callback with the device context calls (§4.1 step 7), so the context tools (C32) stay on the device.
- **Task registry.** A config file maps each task to its model, reasoning effort, output-token cap, timeout and prompt id. The reasoning model is `gpt-6-luna` (C81). A dated snapshot name matches its family.
- **Prompts.** Prompts live in `packages/server/common/llm/prompts/<id>.md`. The prompt revision is the first 12 hex characters of the SHA-256 of the file.
- **Retries and limits.** Jittered retries on 429 and 5xx honour `Retry-After`. There are global and per-tenant token buckets and a circuit breaker.
- **Cost and usage.** A cost table covers reasoning and cached tokens. When usage is unknown, the gateway keeps the reserved cost in the ledger and still returns a valid output (the provider-failure row in [ai-provider.md](../requirements/ai-provider.md)). It never automatically repeats a funded request.
- **Spend limit (C141, C143).** OpenAI's project spend limit is the only LLM budget; the owner sets it at OpenAI and the app has no cap of its own and keeps no record of the limit: no refusal table, no hold on new paid work, no probe, no cache (AP-01); every call goes to OpenAI again. The gateway reads a bounded slice of a 429 body (`LLM_ERROR_BODY_BYTES`) and tells a spend limit (`insufficient_quota`, `credit_balance_exhausted`, any `*_spend_limit_exceeded` or `*_usage_limit_exceeded` code) from a rate limit: a spend limit returns `spend_limited` at once, with no retry and no sleep, and a plain 429 keeps the retries above. Only the code is logged, in `llm.call`; never the body. A worker that gets `spend_limited` stops before it commits the window and reports `fail` with `errorCode: "spend_limited"`; the API puts the job back to run after `LLM_SPEND_LIMIT_RETRY_MS` (about 30 s) without spending its attempts (its failure budget grows by one, as a yield's does) and writes `error_code = spend_limited` on the job row, which is the only state there is. The worker machine closes the device's socket with 1013 and exits 0. An attempt that spent nothing writes no usage-ledger row, so a limit that stands grows no table; usage the attempt did spend stays. The API's own paid jobs (`embed_backfill`) are requeued the same way. The delay bounds the recovery: work resumes within about one delay of the owner raising the limit, with no step of the owner's own, and a limit that stands costs one machine start per queued job per delay, which the owner accepts as a should-never-happen case. A request whose own call to OpenAI is refused (the memory search's query embedding) answers 503 `llm_budget_reached` with `resetsAt` and a matching `Retry-After`, and the very next request after OpenAI accepts works. The enqueue routes accept work whatever OpenAI is doing: they make no call to OpenAI. The device never gives up a deferred job: the stream-ticket route answers `llm_budget_reached` (not `queued`) for a queued job whose row says `spend_limited` and whose `run_after` is ahead, with `Retry-After` until then, read from the row so every replica answers alike; the sync service holds the item until then without spending a try or an attempt, and asks for the same job's ticket again, however long the limit lasts. The worker's 1013 close makes the device ask for a new ticket, which that answer ends. Accepted work is never dropped, and the usage ledger stays: it is content-free accounting.
- **Telemetry.** Content-free fields only: task, model, latency, token counts and failure reason. A rejected payload may go to the job's in-memory evaluation sink only; it is never logged.
- **Embeddings, transcription and vision.** These moved here from the v1 probes `legacy/tests/integration/openai-*-synthetic.ts`, deleted at P3-08.

### 6.2 Retrieval

- `searchOwnerMemories(db, { chatKeys, vector, text?, k })` is one SQL statement joining the vector index, FTS and `memory_active`. `text` comes only from a query the user typed into the app's memory search; calls made for a worker pass the vector only.
- `searchGroupMemories(ctx, { groupId, actor, query, k, deadline })` resolves the eligible (owner, chat) pairs from assignments, queries each owner's tenant in parallel, merges by score and returns `{ hits, coverage: { owners, ownersSearched, timedOut, truncated } }`.
  - It runs at most `GROUP_SEARCH_CONCURRENCY` (16) queries at once, each under `GROUP_SEARCH_TENANT_TIMEOUT_MS` (300 ms).
  - Coverage is reported to callers and stored on the cache entry. It is never a reason to refuse (requirement: bound the work and report coverage).
- Memories carry `speaker_ref` and `subject_ref`. Cross-member sharing (C18) is enabled only after this attribution lands, because other members' free text is an injection vector.

### 6.3 Evaluation

`evals/` holds JSONL datasets for English, Chinese and Malay, including code-switching, injection, timezone and long-history cases.

- **Deterministic graders:** schema, citation validity and calendar correctness.
- **LLM-judge rubric:** for suggestions and refinements.
- **Command:** `bun run eval --task <id> [--prompt <rev>] [--model <id>]` reports score and cost.
- **Gate:** a prompt or model change merges only when it meets the regression thresholds recorded in `evals/thresholds.json`.
- **Cost:** evals are the live test tier; they never run in `bun run ci`.

## 7. API conventions (`packages/server/api`)

- **Listeners.** Hono, with two listeners: public (`/api/auth/*`, `/v2/*`, and the stores' `/webhooks/*`, which carry no session and are checked against each store's own signature or token) and private Fly 6PN (`/internal/*`, `/metrics`).
- **Middleware, in order:** request id, structured access log, body size limit, app-version check (426 `upgrade_required` below `MIN_APP_VERSION`), session → `ActorContext`, error mapper.
- **Handlers.** Validate input once with the contract schema, call one domain function, and map its discriminated `kind` result to a status through one table per route.
- **Errors.** Expected outcomes are returned `kind` values. Anything thrown is unexpected: the error mapper logs it with the request id and returns 500 `{ kind: "internal_error", requestId }`. Never turn an unknown exception into a domain refusal.
- **Health.** `/health` is liveness. `/ready` pings the control DB.

## 8. Contracts

- Request schemas are closed (`"+": "reject"`).
- Clients parse responses with `parseResponse(schema, data)`. It accepts undeclared keys at every depth and turns an unknown top-level `kind` into `{ kind: "unsupported" }`, so the server can add fields and kinds without breaking installed apps. Undeclared keys pass through untyped, so callers copy the declared fields instead of storing or forwarding a parsed response whole.
- Shared primitives live once in `contracts/primitives.ts`: ids, bounded UTF-8 strings, SHA-256 hex, chat and source refs, network enum.
- CI snapshots each schema as JSON Schema. A breaking diff needs a new route version.

## 9. Observability

- **Logging.** `platform/logger` writes JSON lines. Event names are dotted lowercase constants. Field names come from an allowlist of ids, kinds, counts, durations, error class and error code. Unknown fields throw in tests and are dropped in production. This is how "no raw logs" is met: there are logs, and they cannot carry content.
- **Correlation.** Request ids propagate API → worker → device context calls.
- **Metrics.** Job states, queue depth and age, lease expiries, LLM latency, tokens and cost, tenant pool hit rate, and retrieval coverage.
- **Crash reporting.** Sentry (C111, free tier) on the API and the mobile app, errors only: message content, bodies, headers, query strings, user identifiers and breadcrumbs are dropped before sending. Adoption is in plan 064 P1-13 (API) and M2a (app).

## 10. Mobile

### Native core (Go)

| Call | Returns |
| --- | --- |
| `listChats({ cursor, limit })` | chat key, network, title, avatar, last event, unread count |
| `readTimeline({ chatKey, beforeSeq, limit })` | one chat's events, using `local_event_chat_sequence` |
| `searchMessages({ query, chatKey?, cursor })` | matches from FTS5: text goes into an FTS5 `unicode61` index with `remove_diacritics 2` (case- and diacritic-insensitive for English and Malay), and each run of Chinese characters is also written as its single characters and overlapping two-character pairs (C105) |
| `getProfiles({ refs })` | profiles for the given refs |

- **Change events** carry `{ chatKeys, maxSequence }`.
- **Database access.** One writer and a pool of WAL readers. Reads do not take the runtime mutex.
- **One schema** generates the Go structs, the TS types and the bridge dispatcher. The bridge has one generated `call(method, json)` instead of 26 hand-written methods in each of Swift and Kotlin.
- **Platform calls** come from the same schema; Swift and Kotlin answer them through one `callPlatform(method, json)`, without Go.

### Sync service (Go)

It owns the upload lock, the window planner, a durable device job queue, the long-lived context WebSocket, source-change detection and the setup checklist. The UI only reads its status.

### Setup checklist (C131)

Setup, first run and after, is a set of independent setup facts, never a chain of side effects. Each fact has one owner, an idempotent `ensure`, a state (`done`, `working`, `needs_user` with what to do, `failing` with a reason code and since when) and a budget in `limits`.

| Fact | Owner | Ensure |
| --- | --- | --- |
| signed in | app (session in the keychain) | none; `needs_user` when the session is gone |
| device registered | sync service | `POST /v2/devices` with the installation id, right after sign-in |
| push registered | app reports it (FCM token, relay) | the app's push registration, run again whenever device registered turns `done` |
| chat app linked | messenger core | none; `needs_user` to link |
| history received | messenger core | none; counts conversations received, chats created and messages loaded, with a phase (waiting for the phone, receiving, creating chats, done) |
| Space active | app reports it (API) | none; read from the API and the change feed |
| chats registered | sync service | `PUT /v2/chats` for every chat a Space selects |
| sync running | sync service | start or resume the service |
| first suggestion ready | app reports it | none |

The sync service keeps the checklist in its database and runs one reconciler over every fact on each trigger: start, foreground, sign-in, link, native change events, a change-feed read, network back, and the end of any `ensure`. A fact already true costs nothing. A failing fact retries with bounded backoff and stays visible. No API answer halts the service until a hint: `device_registration_required` runs the device fact again, and `unauthenticated` makes signed in `needs_user`. The app renders the checklist (`readSetupStatus` and its change event) and reports the facts it owns through one bridge call. A fact past its budget is stuck: the screen shows the reason and the fix, and the app reports a content-free `setup.stuck` error. The sync service sends the API a content-free setup summary (fact states, counts, reason codes, durations), kept with the device row.

First-run progress (the current step and the steps done) lives in the app's local DB, so a killed app resumes where it was. Creating a Space is one request carrying its selection, idempotent on the operation id. Connector settings are built from upstream's shipped example configuration, then the platform policy (C130); a golden test fails on any difference from upstream that is not on the reviewed override list.

### UI (React Native)

| Concern | Choice |
| --- | --- |
| Navigation | expo-router: `chats/`, `chats/[chatKey]`, `connections/`, `groups/[id]`, `settings/` |
| Data loading | TanStack Query, keyed by (connection, generation, chat) and invalidated by native change events |
| Lists | FlashList; the timeline starts from the bottom and keeps its bottom row when the keyboard shrinks it (FlashList 2 has no inverted mode) |
| Code layout | feature folders: `features/<x>/{screens,components,hooks,api.ts}`, built only from the UI library (`src/ui`) and shared logic (`src/lib`) of [ui-library.md](ui-library.md) |
| Local DB | one versioned expo-sqlite DB for filters, drafts and pending operations |

### Notifications and background work

| Platform | Mechanism |
| --- | --- |
| iOS | APNs relay plus a Notification Service Extension sharing an App Group database; BGAppRefresh/BGProcessing for catch-up |
| Android | FCM data messages, a foreground service for the connector, WorkManager for uploads |

### Data at rest (C102)

Protection is OS-level only, with the hardening checklist in plan 064 M6. There is no app-level database encryption.

- Keychain items are `AfterFirstUnlockThisDeviceOnly`. Android backups are off: `allowBackup="false"` and data extraction rules that exclude cloud backup and device transfer.
- The connector directory holds the database, its `-wal` and `-shm` files and the attachment cache (`attachments/<network>`, emptied when the connector opens), so all of them share its protection class and backup exclusion.
- On iOS the local DB and its `-wal` and `-shm` files live in their own Application Support directory (`local-database`), which the platform call `prepareLocalDatabaseDirectory` gives the same protection class and backup exclusion before the first open. Android keeps expo-sqlite's default directory, which the backup rules cover.
- The app warns while the phone has no passcode. Logs and crash reports carry no message content.

## 11. Deployment

- One Dockerfile with three targets (`api`, `ingest-worker`, `notification-relay`) on `oven/bun:<packageManager version>`, pinned by digest.
- The Fly app `api` runs at least 2 machines with no autostop. Its `release_command` migrates the control DB.
- Worker machines are created, recreated and destroyed only by the machine manager through the Machines API.
- Secrets come from Fly secrets per environment. Each service validates its environment with one ArkType `Env` schema, which also generates `.env.example`.
- The control DB is a Turso libSQL database (MVCC no-go, C115). Locally and in CI it is a local file.
- Fly provisioning stays deferred and no money is spent (C70/C71/C73/C80) until the user lifts that.

## 12. Limits

Each limit is a named constant with a one-line rationale, in the file that owns it (AP-12). Libraries (`jobs`, `memory`, `suggest`, `tenant-db`) take limits as parameters from the app that calls them.

| File | Constants |
| --- | --- |
| `packages/common/contracts/limits.ts` (shared with the app) | `BACKGROUND_SYNC_BUDGET_MS` (8 minutes), `CHANGE_PAGE_DEFAULT` (500), `CHANGE_PAGE_MAX` (1,000), `DEVICE_PAGE_DEFAULT` (50), `DEVICE_PAGE_MAX` (100), `SETUP_SUMMARY_MIN_INTERVAL_MS` (10 seconds, per network), `SUGGESTION_OPTIONS` (3, C104), `MAX_REFINE_DRAFT_LENGTH` (4,000), `MAX_REFINE_INSTRUCTION_LENGTH` (500), `MAX_FRAME_BYTES` (1 MiB), `MAX_FRAME_EVENTS` (100), `MAX_CONTEXT_CALL_BYTES` (16 KiB), `MAX_CONTEXT_RESULT_BYTES` (80 KiB), `MAX_CONTEXT_CALL_MS` (5,000) |
| `packages/server/api/src/limits.ts` | `BODY_LIMIT_BYTES`, `DEVICE_CONNECT_TIMEOUT_MS`, `STREAM_TICKET_TTL_MS`, `MAX_QUEUED_JOBS`, `LIVE_QUEUE_SHARE` (0.2), `MAX_WORKER_MACHINES`, `WORKER_START_TIMEOUT_MS`, `WORKER_IDLE_TTL_MS`, `CONTROL_JOB_CONCURRENCY`, `JOB_SWEEP_MS`, `UPLOAD_LOCK_TTL_MS`, `FLEET_MIGRATION_CONCURRENCY`, `MAX_RUNNING_HISTORY_JOBS_PER_TENANT`, `MEMORY_CONTEXT_K`, `GROUP_SEARCH_CONCURRENCY` (16), `GROUP_SEARCH_TENANT_TIMEOUT_MS` (300), `GROUP_SEARCH_DEADLINE_MS` (2,000), `GROUP_SEARCH_K` (20), `SUGGESTION_CONTEXT_BYTES`, `SUGGEST_PRIORITY`, `REFINE_PRIORITY`, `OUTBOX_STRANDED_AFTER_MS` (30,000), `INVALIDATION_MARKER_LEASES` (2), `OUTBOX_REPAIR_BATCH_SIZE` (100), `CHANGE_FEED_RETENTION_MS` (30 days), `CHANGE_FEED_SWEEP_BATCH_SIZE` (500), `GROUP_DISPOSAL_BATCH_SIZE` (500), `PUSH_REVOCATION_BATCH_SIZE` (10), `PUSH_REVOCATION_RETRY_MS` (30,000), `PUSH_DOORBELL_TTL_MS` (60,000), `FEED_DOORBELL_BATCH_SIZE` (50), `FEED_DOORBELL_MIN_INTERVAL_MS` (5,000) |
| `packages/server/common/platform/limits.ts` | defaults for library callers: `SQLITE_WRITE_ATTEMPTS` (8), `SQLITE_WRITE_BASE_MS` (5), `SQLITE_WRITE_MAX_MS` (250); callers may pass their own |
| `packages/server/ingest-worker/src/limits.ts` | `WINDOW_BUFFER_BYTES` (16 MiB), `CONTEXT_CALLS_PER_JOB`, `MAX_MEMORIES_PER_WINDOW`, `SUGGEST_CONTEXT_MESSAGES` (8), `SUGGEST_TARGET_BYTES` (4,000), `SUGGEST_RECENT_BYTES` (6 KiB), `SUGGEST_REPLIES_BYTES` (1 KiB), `SUGGEST_CONCURRENCY` (4), `SUGGEST_WINDOW_BUDGET_MS` (60,000), `SUGGEST_SEARCH_ATTEMPTS` (2), `SUGGEST_CONTEXT_CALLS` (4), `REPLYABILITY_TARGETS_PER_CALL` (100), `REPLYABILITY_SEGMENT_BYTES` (96 KiB), `REPLYABILITY_CONTEXT_MESSAGES` (8), `FAIL_DRAIN_MS` (2,000) |
| `packages/server/common/llm/tasks.ts` | `EMBEDDING_DIMS` (512), each task's output-token cap and timeout |
| `packages/client/messenger/modules/connector-runtime/go/sync/limits.go` | `LIVE_WINDOW_QUIET_MS`, `LIVE_WINDOW_MAX_MESSAGES` |
