# RFC v3: native apps, one Go core, one Go server

| | |
| --- | --- |
| Status | **Accepted and locked**, 2026-11-02. The owner ratified §16 with the amendments to D4, D6, D7 and D8; every other decision takes its default. A change now needs a proposal (§11.6) |
| Date | 2026-11-02 (revision 3, the owner's review) |
| Author | External principal engineer, with seven consultant audits and one adversarial review (working papers in `docs/scratch/rfc-2026-11/`, untracked) |
| Scope | Product architecture, codebase, testing, tooling, agent operating model |
| Replaces | `docs/architecture/target.md`, `anti-patterns.md`, `ui-library.md`; the operating model in `agents.md` and `docs/agents/*`; plan064. Companions: [the manifesto](../manifesto.md), [the team](../team.md), [the plan](../plan.md) |
| Keeps | The product requirements (consolidated in §2), prompts and eval sets, the mautrix bridge family (bridgev2 and its network connectors), the proven platform code (push, pairing surfaces, cookies, attachments), the owner's copy and design tokens |

---

## 0. Summary

telephone.computer is a phone messenger that must behave exactly like the source app, WhatsApp first, then Instagram
and Messenger as first-class networks, then any network mautrix bridges. On top it adds source-cited memories and
Space-shared reply suggestions (C150). The product is right. The system built for
it is about ten times larger than the product needs, and its size is the cause of the owner's complaints, not a side
effect of them.

**What we found** (evidence in §1):
- The backend has **never turned one real message into a memory**, two weeks after the staging deploy.
  - A window needs a phone, a freshly recreated Fly VM and two API replicas to meet over remote databases.
  - 27% of the server code is job, lease and machine machinery.
  - 80% of database traffic is idle sweeps.
- The on-device core runs the mautrix bridge framework **against its grain**.
  - It sends and marks read around bridgev2 instead of through it, turns batch sends off, and never reads the pin and
    archive tags it is given.
  - It caps history at 1,000 messages per chat by its own setting.
  - Every walkthrough defect but one sits on our side of that seam. The one upstream bug, a history hot loop, was
    patched from outside with writes into upstream's private tables instead of being fixed upstream.
- The app draws native controls as islands inside React Native. Each island is a measurement boundary, and that is
  where the jumps come from.
  - It runs three animation systems and several writers of one scroll offset.
  - Six resume handlers run with nothing ordering them.
  - **iOS does nothing in the background at all.**
- Per-file tests are fast. The loop is slow because of a ~97 s serial static gate, multi-process e2e under load
  averages of 40–120, retries that hide flakes, and capture loops. Most proof ran against fakes that shared our
  assumptions.
- The agents did what the operating model told them: "the card is your approved scope", "smallest change", file
  allowlists, and prose rules with no recipes. Owner answers to agent-written option lists became untouchable
  invariants.

**What we propose:**
1. **Three deliverables, one shared core.**
   - An iOS app in SwiftUI and an Android app in Jetpack Compose (Material 3 Expressive).
   - Both link one **Go core** (gomobile).
   - The core owns every non-visual behaviour: connectors, storage, timeline composition, outbox, sync, lifecycle and
     the server client.
2. **Every network through mautrix bridgev2: one layer, one target.**
   - A purpose-built Matrix side writes the product's read model directly, and replaces `localmatrix`.
   - Sends, receipts, tags and history go through the framework as it was designed.
   - Upstream bugs are fixed upstream.
   - WhatsApp ships first. Instagram and Messenger are first-class and follow, and any bridgev2 network after them is a
     recipe.
3. **One Go server binary.**
   - **Storage.** A SQLite file per tenant plus one control file, on a Fly volume, continuously replicated to object
     storage.
   - **The device is the durable queue.** Windows are accepted into a bounded RAM buffer and processed apart from the
     connection. Interactive calls are synchronous.
   - **No job system.** No leases, fences, outbox, worker VMs, tickets or WebSockets. One small deferred-work table
     holds a handful of follow-up kinds.
   - **Raw content stays in request memory.** It is never persisted, and types and lint enforce that.
   - **The push relay** folds into the same binary.
4. **One schema** (`schema/`, Protobuf + Buf) generates the types for every boundary.
   - SQL migrations plus sqlc generate the database code.
   - Validation happens once, in boundary decoders. Nothing is hand-copied.
5. **Tests at the seams that break, with real data.**
   - Recorded, scrubbed WhatsApp traffic replays through the real connector code.
   - Snapshots are generated from previews.
   - Backend tests run in process on the real database engine.
   - Per-commit check ≤ 30 s, merge gate ≤ 5 min, nightly ≤ 30 min. No retries.
6. **An operating model that makes the happy path the only path.**
   - A short `agents.md`, one recipe per kind of change, one reference module per shape.
   - Rules move up from prose to lint to types, under a shrink-only audit.
   - Agents refactor by the rule of two and write proposals instead of workarounds.
   - Flow owners replace slice cards.
   - Docs describe only the present.
7. **Migration: a clean rewrite in parallel tracks, judged by gate exit criteria on real platforms.**
   - The first gate: a real WhatsApp message becomes a memory on the new server, driven by the new core.
   - iOS first for platform machinery; one session builds each screen on both apps (owner, 2026-12-09).
   - Nothing is migrated; the owner's phone pairs again at cutover. There are no production users.

| | Today | Target (estimate) |
| --- | --- | --- |
| Production code | ~157k TS + 27k hand-written Go + 6.7k Swift/Kotlin | ~19k Go core + ~15k Go server + ~22k Swift + ~22k Kotlin |
| Test code | ~225k lines | ~35–45k lines |
| Deployables | 3 Fly apps, N+2 Turso DBs, a VM pool | 1 Fly app, 1 volume, 1 bucket |
| Server work per live window | ~25 control + ~5 tenant network round trips, 4 Fly API calls, a VM boot, the phone online throughout | 1 HTTPS request, ~4 local SQLite transactions; the phone may sleep once the upload is accepted |
| Languages in the product | TS, Go, Swift, Kotlin, SQL, ArkType | Go, Swift, Kotlin, SQL, Protobuf |
| Docs an agent reads before a change | 6–30k words | ≤ 2k words: `agents.md`, one recipe, one reference |

The server and core decisions do not depend on the UI decision. Native UI is locked (D1). §15 keeps Plan B, React
Native restructured, on record as the alternative that was weighed.

---

## 1. Diagnosis

### 1.1 Measured state (2026-11-02)

| Area | Fact | Source |
| --- | --- | --- |
| Backend outcome | P4-04 "real backfill run" still `todo`; no window ever completed on staging | plan064:130-131, ledger 2026-10-30 |
| Backend size | 48.6k lines TS, 13.1k of it job/lease/machine/stream/outbox/fleet machinery; 44 control tables, 13 tenant tables, 10 triggers, 12 job kinds | 02 F2–F3 |
| DB load | 20.3 control-DB calls a second idle across 2 replicas; a hot-row write every second per replica; ~25 control round trips per live window | 02 F4 |
| Tenant bytes | 9 MB per 1,000 messages at the live yield (0.315 memories per message). In the 1M-message run (yield 0.1) the DiskANN index was 59% of tenant bytes | 01 F6, 02 F7 |
| Core | 32k lines of our Go on 118k upstream; 73 tables in 4 schema owners; ~10 dead tables; 1,000-message cap; pins and archives dropped | 04 F1–F4 |
| App | 100k TS; a 49k-line kit with ~397 components; 160 platform branches in 98 kit files; 6 foreground handlers; no iOS push, NSE or background task | 03 F1–F6 |
| Tests | ~1,010 files, ~225k lines, 1.2× the code under test. Unit median 0.17 s a file; full suite ~13 CPU-minutes. 0 XCTest or JUnit targets; ~400 assertions on Swift/Kotlin source text | 05 F1–F5 |
| Docs | 525k words tracked: plan064 61k over 248 cards, ledger 98.5k, 151 decisions. 30% of commits are "Record …"; 2,480 card/decision ids in production code | 06 F4 |

### 1.2 Five failure patterns

**1. A distributed system for a one-process workload.** The work per window is a few KB of text, one to three LLM
calls and two small transactions. The design spreads it across:
- two API replicas that agree through a remote database;
- N remote tenant databases that share no transaction with the control DB, which forces outboxes, pending marks,
  repair sweeps and invalidation markers;
- a VM pool driven through Fly's eventually consistent Machines API;
- a phone that must stay in the foreground for the whole job.

Each choice was locally defensible and is recorded as an owner decision (C96, C101, C103, C32, AP-01). Tests proved the
design on local files and a Fly fake (P2-09: 1M messages, 110 seeded kills). The platform then broke it four ways:
- 69 recreate loops;
- hosted libSQL rejecting `ORDER BY` inside aggregates;
- claims slower than their timeout;
- `device_absent` as the normal iOS case.

**2. A framework used against its grain.** C74 chose the mautrix bridge family, so the core runs bridgev2 with an
in-process Matrix side (`localmatrix`). bridgev2 is built for exactly this: its `MatrixConnector` interface exists so
the Matrix side can be replaced. Ours emulated a homeserver in tables and then worked around the framework:

| Walkthrough defect | Where it came from (04 F2–F3) | Whose side |
| --- | --- | --- |
| Own sends shown as received | `readmodel` compared the sender with the phone-number id; WhatsApp names the user by LID | ours |
| In-app sends never echoed, no ticks | sends went to whatsmeow directly, around `QueueMatrixEvent`, so bridgev2 never recorded them | ours |
| No read receipts to WhatsApp | the Matrix side never raised read receipts for bridgev2 to forward | ours |
| No reply quotes | `readmodel` looked targets up by sender ids that differ between phone number and LID | ours |
| Pins and archives lost | `TagRoom` wrote `local_room_tag`; nothing reads it | ours |
| History capped at 1,000, the rest deleted | our constant `whatsAppBackfillInitialMessages`, with the backward queue off and `BatchSending` false | ours |
| Formatting flattened | the Matrix side stored `body`, not `formatted_body` | ours |
| Backfill stuck at 0% | mautrix-whatsapp's `historySyncLoop` hot-loops on a failed download | **upstream** |

Instead of fixing the one upstream bug upstream, the core wrapped it: deletes in upstream's private tables, dispatch
through `DangerousInternals`, interception of HTTP transports. The lesson is the same as pattern 5's: the local patch
was always cheaper than the fix at the owner.

**3. A cross-platform UI fighting the native look.** C132, C137, C147 and C150/C151 asked for Liquid Glass, M3
Expressive, the system scroll edge and WhatsApp scroll, keyboard and swipe behaviour. React Native views cannot produce
these, so each requirement became one of three things:
- a SwiftUI or Compose island measured back into Yoga a frame late;
- a hack into private UIKit views (`search-glass`);
- a hand copy of a system effect (`BarBlurView`, the long-press menu).

JS also rebuilds the core's read model:
- page merging;
- echo matching "by the same words";
- a second outbox;
- a `last_known` copy.

So the first frame waits on six flags, and "no jump" becomes a matter of timing. The resume bugs come from three
places:
- machinery started inside a cache library's `queryFn`;
- six unordered foreground handlers;
- a core with no lifecycle API (03 F4–F7, 04 F6).

**4. Proof against fakes that shared our assumptions.**
- `fakeconnector` replaced the network connector *above* the code that broke. It assumed `senderId == ownId`, instant
  history and no receipts.
- The Fly fake booted on any update.
- The local `file:` database accepted SQL that Turso rejects.

The real failure classes (platform semantics, protocol shapes, background limits) were invisible until a real phone or
account arrived (05 F5e, 02 F8.9).

**5. An operating model that rewards local patches.**
- The SOP said "the card is your approved scope" and "implement the smallest change". Cards carried file allowlists,
  and the only off-ramp was `blocked`.
- 114 UI cards owned slices of one chat. The conversation was touched by 28 cards and 171 commits, and nobody judged
  it end to end against WhatsApp.
- Rules were bans with incident stories. Lint-enforced rules hold at 100%; prose rules drifted.
- Docs only grow, and stale text contradicts the code: `agents.md` still lists free groups as an invariant.
- Owner answers to agent-written option lists (C96, C101, C103, C114, C120) were then listed as *product* invariants,
  so no later card could question them (01 F9, 06 F4–F5).

### 1.3 Verdict on the owner's hypothesis

| Claim | Verdict |
| --- | --- |
| Agents became myopic, fulfilling cards instead of the convention | **Right**, and the SOP prescribed it (§1.2 item 5). |
| Fragile code was maintained instead of replaced | **Right** for the core (wrappers around upstream) and the backend (each card optimised inside the VM-per-job constraint). Half right for the UI: the timeline was replaced twice, each time inside the same design. |
| Lots of extraneous validation and defensive programming | **Real but small** in lines: ~340 lines of strictly redundant checks, mostly forced by string job payloads with no decode-once step. The bigger problem is **duplicated truth**, ~5–7k lines: enums in 5–20 places across 5 languages, 14 Go copies of TS limits, chat key and canonical JSON implemented 3 times, bridge types in 4 layers (06 F1–F2). |
| No convention for adding a feature or a test | **Right.** "How to add" appears zero times in the agent docs. Background work has 3 mechanisms, screens load data 4 ways, tests use 12 API harnesses (06 F3). |
| The test system is super slow | **Mostly wrong as stated, right in effect.** Tests are fast per file. What is slow: fixed static-check cost, multi-process e2e on an overloaded shared machine, retries, and capture and art-director loops. The bigger defect is that tests could not see what breaks (05 F2, F8). |
| The DB holds too much data | **Right for tenant DBs** (vectors and index, per-message source rows). **Wrong for job bookkeeping**: its cost is code and round trips, not bytes (02 F7). |

The common root: **constraints were treated as fixed, and the cheapest local move was always to add** a check, a
wrapper, a timer, a sweep or a rule.

---

## 2. Requirements this design serves

The consultant consolidation (`01-requirements.md` §3.1) becomes `docs/product.md` in Phase 0. It is the single product
spec, with stable ids (PU, CN, CH, HI, ME, SU, SP, ID, BI, NO, FR, NF) and no mechanism text. The appendix traces every
group to the section, test tier and gate that delivers it. Summary:

- **Purpose.** One list of the user's chats from every linked network that behaves exactly like each source app
  (C150). WhatsApp ships first; Instagram and Messenger are first-class networks, not add-ons; any network mautrix
  bridges can follow. On top of it:
  - source-cited, immutable memories from chats in a paid **Space**;
  - reply suggestions that may use the memories every member shares in that Space. C104: three options; tapping one
    fills the composer; sending is always explicit.
- **Chat parity** (CH-1…CH-13):
  - own sends from any device shown as the user's;
  - ticks, quotes and reactions;
  - the source's order, unread counts, pins and archives;
  - all local history, with no unapproved caps;
  - no visible jumps.
- **Two imports.** The phone import puts history onto the phone. The memory import turns history into memories for
  chats in a Space. The memory import (HI-1…HI-4):
  - is bounded and resumable;
  - is quota-aware: gift first, auto-pause at gift + 50%;
  - can be paused, resumed and cancelled;
  - reports coverage honestly;
  - always lets live messages go first.
- **Spaces** (SP-1…SP-7, BI-1…BI-8):
  - paid and store-billed, one subscription per Space;
  - capped in membership by seats, with roles owner, admin and member;
  - members see memories from assigned chats, never raw messages;
  - unassigning revokes at once.
- **Identity** (ID-1…ID-4): Apple or Google sign-in only; one user is one tenant; several phones per account, each
  message processed once.
- **Notifications** (NO-1…NO-4): background on both OSes, through pushes nothing but the phone can read (a network's
  own push relayed as bytes only the phone's keys open, or a doorbell), after which the device fetches and decrypts
  locally (owner, 2026-12-07).
- **Platforms** (NF-5, NF-6): iOS 26+ (iOS 27 design language) and Android phones (Material 3 Expressive). The UI is
  in English; the AI understands English, Chinese and Malay.

### 2.1 Threat model

It was never written down. This is 01 §3.3, with the residual risk of D2 stated. It becomes `docs/product.md`
§Privacy.

| Threat | 01's minimal defence | v3 default (D2) | Residual risk accepted by D2 |
| --- | --- | --- | --- |
| T1 A server breach takes over users' WhatsApp/Meta accounts | Source sessions and keys never leave the device | Same | — |
| T2 Bans or ToS exposure from bridging in a datacentre | Traffic comes from the user's phone | Same | — |
| T3 A breach or legal demand yields bulk history | No raw content persisted server-side | Same, enforced by types, lint and hardening (§7.4) | — |
| T4 One tenant's raw residue visible to another's processing | The process holding raw content never holds two tenants, and nothing survives the job | No shared mutable state in the content path, no disk, request-scoped values | A logic or memory-disclosure bug in the server process could cross tenants. The process-per-request option (§7.4) restores 01's defence |
| T5 Hostile content compromises the pipeline and pivots | The process holding raw content has only a job capability and the LLM key | No native decoders; media goes unparsed to OpenAI; a memory-safe runtime | An exploit would land in the process that holds every tenant file and the push and store keys. Same option |
| T6 Push providers read content | Payload-free doorbells | A doorbell carries at most the network's own push, as bytes only the phone's keys open (owner, 2026-12-07) | — |
| T7 Prompt injection: a hostile message becomes a memory, is shared into a Space and steers other members' suggestions | (not treated) | Memories are quoted as data with role-labelled speakers. Extraction treats content as data. Suggestions never send. Injection cases are in the eval set. Provenance shows in the Sources sheet | Some steering of suggestion *text* is possible; the user always reviews before sending |
| Accepted by the owner | OpenAI sees the raw text of chats in a Space (C83, C136) | | |

### 2.2 Self-imposed complexity this RFC removes

Rows in **bold** were ratified by the owner (§16).
- **The per-job VM (C96, C103).**
- **Live context calls back to the device (C32).**
- **Two API replicas (AP-01).**
- **The mutability convention (C100).**
- `localmatrix`'s emulated homeserver: its six `local_*` tables, made-up room ids and the workarounds around upstream.
- The calendar table: no screen reads it.
- The upload lock with leases.
- The change feed's per-member entries.
- The server-side import queue.
- The DiskANN index.
- The per-message `source_messages` table, replaced by a ~40-byte processed set.

---

## 3. Principles

1. **One owner per fact, and the owner is a data structure, not a convention.** Everything else is generated from it
   or asks it.
2. **The happy path is the only path.**
   - Every kind of change has one recipe and one reference module.
   - A misfit becomes a proposal, never a workaround.
3. **Validate once at the boundary, then trust the types.** The boundaries are where bytes enter a process: the
   network, the bridge and the database.
4. **No distributed machinery without a measured need.**
   - One process, local files and requests come first.
   - A queue, a replica or a lease needs a number behind it.
   - Where state must outlive a request, its durable copy is the one that already exists: the device's.
5. **Native where the user touches, shared where they don't.** Views, gestures, motion, keyboard and system services
   are per platform. Behaviour is written once, in Go.
6. **Test the seam that breaks, with data from the real world.**
   - Use recorded protocol traffic, real database engines, real renderers through previews, and real platforms at
     every gate.
   - A fake is allowed only where its shape is captured from the real thing.
7. **Product decisions are the owner's; engineering decisions are revisable with evidence.** An engineering choice
   never becomes an invariant because the owner picked it from an agent's list.
8. **Docs describe the present; git holds the past.**
9. **Delete as soon as replaced.** No legacy exemptions, frozen files or spikes left in the tree.
10. **Use a framework as designed, and fix it at its owner.** An upstream bug gets an upstream fix. Never wrap, intercept
    or write into a framework's private state.
11. **Beeper is the benchmark for what is acceptable.** Beeper runs the same bridge family. When the question is what
    the networks, stores or users tolerate (ban risk, notification fidelity, history depth, store review), check what
    Beeper ships before inventing a stricter or looser rule.

---

## 4. System overview

```mermaid
flowchart LR
  subgraph Phone
    UI_iOS["iOS app (SwiftUI)"]
    UI_And["Android app (Compose)"]
    Core["Go core (gomobile)\nbridgev2 + network connectors · Matrix side\ncore.sqlite · outbox · timeline · sync · lifecycle · server client"]
    UI_iOS -- "commands / observed queries" --> Core
    UI_And -- "commands / observed queries" --> Core
  end
  WA["WhatsApp · Instagram · Messenger · …"] <-- "mautrix connectors (companion device or web client)" --> Core
  Core -- "Connect over HTTPS" --> Server
  subgraph Fly["Fly app (one machine)"]
    Server["server (Go binary)\nAPI · ingest · suggestions · billing · push relay · ticker"]
    Vol[("volume\ncontrol.db\ntenants/<id>.db")]
    Server --- Vol
  end
  Vol -. "continuous replication" .-> Bucket[("object storage")]
  Server -- "raw text, in request memory only" --> OpenAI["OpenAI"]
  WA -- "web push (encrypted, opaque)" --> Server
  Server -- "doorbell (the push it cannot read)" --> APNs["APNs / FCM"] --> Phone
  Stores["App Store / Play"] -- "server notifications" --> Server
```

| Component | Source of truth for | Never holds |
| --- | --- | --- |
| Go core (phone) | Source sessions and keys, and upstream's bridge state (`networks/<network>.sqlite`, owned by upstream code). Raw history, chat state, drafts, outbox, local search, the memory-import plan and every window until its receipt, first-run progress and cached server answers (`core.sqlite`, ours) | Space or billing rules: it asks the server |
| iOS and Android apps | View state only | Data copies, caches, business logic |
| server | Identity, sessions, devices, Spaces, roles, assignments, entitlements, usage, suggestion cache, replyable flags, epochs (`control.db`). Each user's memories, citations, supersessions, invalidations, vectors, FTS, processed set and receipts (`tenants/<id>.db`) | Raw content beyond one request; source credentials |
| Object storage | Replicas of the SQLite files | Anything else |

---

## 5. The on-device core (Go)

### 5.1 Responsibilities

The core does everything that is not drawing:
- it connects to the source networks;
- it stores and composes what the user sees;
- it sends, and keeps the outbox;
- it plans and uploads memory windows, keeping each until the server acknowledges it;
- it talks to our server;
- it owns the lifecycle;
- it answers the UI through one API.

There is one `Core` per app process, created by the app (`App.init`, `Application.onCreate`), never by a screen.

### 5.2 Layout

```text
core/                         Go module telephone.computer/core; its root package `core` is the Core, one per process,
                              which composes a package per service over the lifecycle's reads (proposal 0030)
  api/        generated dispatcher + types from schema/core/*.proto; Call(method, bytes, sink); Subscribe(...)
  lifecycle/  LifecycleService: Start, Foreground, Background, Wake(deadline, doorbell, kind), NetworkChanged; owns what
              Start opens, which the other services read through it
  account/    AccountService: linking, a link run per link in progress
  inbox/      InboxService: the chat list
  chat/       ChatService: one chat's bar, timeline and history sync
  message/    MessageService: what the user does to one message, reactions first
  contact/    ContactService: the picker's contacts
  session/    SessionService: sign-in with a provider's ID token, sign-out, and the session the root shows
  push/       PushService: the gateway token proven to our server, and each account's push reference and endpoint
  store/      core.sqlite: one baseline schema, sqlc queries, one writer + WAL readers, observe → diffs, FTS
  bridge/     our Matrix side: bridgev2's MatrixConnector and MatrixAPI, writing product rows directly; outgoing
              commands enter through QueueMatrixEvent; the C130 policy; link steps; per-chat capabilities
  networks/   one small package per network: the upstream connector, its config overrides (golden-diffed against
              upstream's example config), its liveness probe, its recorder tap and replay cases.
              whatsapp (v1), meta (Instagram and Messenger), then any bridgev2 connector
  sync/       window planner and upload queue, state and chat-state refresh, suggestions, setup facts (C131)
  notify/     the notification pass shared by the NSE and FCM entry points
  replay/     the player (tests, and app builds with the replay tag for the L6 journeys), the recorder framework
              the network taps plug into (recorder tag), and the scrubber
  cmd/devclient/  a Mac CLI over the same core: link by pairing code, record (recorder tag), receive, upload (G1, debugging)
third_party/patches/          upstream patches we carry, each with its upstream PR link; the audit counts them
third_party/gen/              each patched module: upstream plus its patches, generated (§5.3)
shared/                       Go module used by core and server: generated server-API types, searchtext, chat key,
                              digests, `sensitive` types, limits
```

### 5.3 Networks: mautrix bridgev2 is the one layer

**Why (D4).** It is the owner's direction, and the evidence in §1.2 agrees:
- **One layer, one target.** Every network reaches the core as bridgev2 events carrying Matrix content: messages,
  relations, receipts, tags and room state. The Matrix side maps that one model into product rows, and both UIs are
  written once against those rows and the chat's capabilities. A network-specific branch in a UI, or in the core outside
  `networks/`, fails lint.
- **Features we do not write.** mautrix-whatsapp's 13k lines already map polls, view-once, stickers, locations,
  contacts, edits, reactions, group admin and disappearing timers. A direct whatsmeow adapter would make each of them
  ours, once per network.
- **Maintenance we do not carry.** When WhatsApp or Meta change, mautrix and Beeper fix the protocol library and the
  connector. We bump a version, guarded by the replay suite.
- **Every network mautrix bridges** joins through the same door (§11.3 `add-network`).
- **Speed is not the cost.** Converting content takes microseconds. History speed comes from batch sends, which the new
  Matrix side supports.

**The Matrix side** (`core/bridge`, about 2–3k lines). It replaces `localmatrix`'s 6.2k lines and about 1.8k lines of
workarounds. It implements `bridgev2.MatrixConnector` and `MatrixAPI` directly, with no homeserver emulation:
- `SendMessage` and `BatchSend` (`BatchSending: true`) write `message` rows, one transaction per batch. The event id
  bridgev2 stores is our row key, so no id is translated twice.
- Room state, ghosts and accounts write `chat`, `person` and `account` rows. bridgev2 decides who sent a message: the
  user's own account (from any device) or a ghost. No code of ours compares ids.
- `TagRoom` sets `pinned_rank` and `archived`; the config sets `pinned_tag` and `archive_tag` explicitly. `MuteRoom`
  and `MarkUnread` set their columns.
- `MarkRead` writes a receipt row for a ghost. For the user's own account it clears unread: the chat was read on another
  device.
- `formatted_body` becomes `markup` through one sanitizer. `body` stays as plain text for search.
- Per-chat capabilities (`event.RoomFeatures`) are stored on the chat and reach the UI through `ObserveChat`. The UI
  shows edit, react, reply, media and formatting by capability, never by network name.

**Outgoing.** The outbox turns each command into a Matrix event and hands it to `QueueMatrixEvent`. That covers
messages, edits, redactions, reactions, read receipts, typing and tags. bridgev2 dispatches to the connector, and
`SendMessageStatus` updates the row in place. Whether a network echoes sends is upstream's concern. A send is a
`message` row from the tap, so nothing is matched by words.

**The C130 policy covers that one door, for every network** (owner, 2026-12-07: "human-paced" means each send is the
person's own act, not a gap):
- every send is the person's own act: no bulk, scheduled or agent sends, and no pause of ours between sends;
- a chat's sends go in the order the person made them, and no send waits on another chat's. bridgev2 already handles a
  portal's events one at a time (`PortalEventBuffer` 0), so the outbox hands each chat's sends over in order and
  orders nothing across chats;
- a network's rate-limit answer backs off that account's sends, by what the answer says;
- a ban or checkpoint stops sync, with no automatic re-pair;
- the "open WhatsApp on your phone" reminder, a local notification only while the account's network reports its
  primary phone unseen (mautrix-whatsapp's bridge state at 12 days, which the network package maps to the account's
  reason), as Beeper does; no timer of ours (CN-5).

**History.**
- bridgev2's backfill queue is on, with no cap. The first screen's worth arrives at link, then the queue runs newest
  first through `BatchSend`, with `queue.max_batches: -1`.
- Lost WhatsApp chunks are re-requested.
- **The default is what the phone sends** (C130's full sync off), kept with no cap; older history is fetched on demand
  where the network allows it. Beeper keeps about a year, which is the benchmark.
- **Full sync is the user's choice, per chat** (owner, 2026-11-02). The conversation's history ring and its drawer
  (§6.4) switch the chat to full sync. For WhatsApp that means repeated on-demand history requests to the phone until
  the chat's start. There is no account-wide full sync at link (owner, 2026-12-07).

**Linking is generic.**
- bridgev2's link flows reach the apps as steps, through `ObserveLink` and `SubmitLinkStep`.
- The apps draw each step type once:
  - display-and-wait: a QR code or a pairing code;
  - user input;
  - cookies, through a web view;
  - complete.
- A new network adds no link screen.

**Rules that keep the framework whole** (lint and arch tests, §10.3):
- No `DangerousInternals`, no SQL against upstream tables, and no transport interception.
- Protocol clients (whatsmeow, messagix) are imported only inside `networks/`.
- **An upstream defect** goes through four steps:
  1. a replay case that reproduces it;
  2. the fix;
  3. an upstream pull request, which the owner authorizes because it is publication;
  4. a carried patch, `third_party/patches/<module>/NNNN-<slug>.patch` (the pull request's text, then its diff), until
     the bump to the first release that holds the merged pull request. `mise run gen` applies a module's patches to its
     copy at `core/go.mod`'s version, committed in `third_party/gen/<module>/`, which `core/go.mod` replaces the
     module with; `check:gen` holds the copy to upstream plus the patches, and no lint reads it. The copy and its
     replace go with the module's last patch.

  The patch count is an audit metric that only shrinks.
- **Every upstream bump** (whatsmeow, mautrix-go, any connector) re-runs the replays, and its changelog is read.

**Instagram and Messenger** run mautrix-meta through the same Matrix side, with cookies read through the generic step.
They join the replay suite as soon as test accounts exist, so the design never becomes WhatsApp-shaped. They release
after WhatsApp v1 (D6).

**Licence.** mautrix-whatsapp and mautrix-meta are AGPL-3.0, and whatsmeow needs `go.mau.fi/libsignal` (GPL-3.0).
**Every option ships a GPL-family app**, so licensing does not choose the architecture. It is a distribution decision
for the owner (§16 D9).

### 5.4 Storage on the device

- **`networks/<network>.sqlite`** is upstream's, with no table of ours in it. It holds:
  - the protocol library's store (keys, sessions, contacts, the LID map, app state);
  - bridgev2's tables (portals, ghosts, the message id map, accounts, the backfill queue);
  - the connector's tables.

  Unlinking logs the account out through bridgev2. The file is deleted with the network's last account.
- **`core.sqlite`** is the product schema, the single truth for everything a screen shows.

```text
account(id, network, login_id, self_id, name, state, last_data_at)
chat(id, key, account_id, kind, title, avatar, pinned_rank, archived, muted_until, unread, marked_unread, last_seq,
     sort_ts, capabilities)                          -- the network's RoomFeatures for this chat
message(rowid, chat_id, source_id, part, sort_ts, seq, sender, from_me, text, markup, reply_to, media_json, status,
        failure, edited_ts, deleted, command_id)
  -- status: pending | waiting_network | sent | delivered | read | failed_retryable | failed_permanent | unknown (CH-4)
reaction(chat_id, source_id, sender, emoji, ts)       receipt(chat_id, source_id, reader, kind, ts)
person(network, id, pn, lid, saved_name, push_name, business_name, avatar)   -- ghosts; C122 naming, in one place
outbox(seq, command_id, chat_id, message_rowid, kind, event, state, attempts)  -- the only outbox; event holds what
                                                     -- no row holds; attempts counts hand-overs begun; seq is the
                                                     -- order a chat hands its commands over in
media(ref, path, size, pinned_by_command)            -- cache the user can clear; a pending send's files are pinned (CH-9)
history(account_id, chat_id, progress, state, reason)                      -- the phone import's progress per chat (HI-1)
upload(window_key, chat_id, kind, rowids, first_ts, next_at, failures)  -- memory windows held until their receipt
draft(chat_id, text, reply_to, revision)             app_state(key, value)   -- first-run progress, recent searches
setup_fact(id, state, reason, since, budget)         -- C131's checklist, one per device
server_cache(key, etag, version, body, fetched_at)   -- state
message_fts                                          -- FTS5 with the C105 tokenizer from shared/tokenizer
```

- **Rows name their chat by `chat.id`**, a local integer that never leaves the device. The core API and the server
  name a chat by its key, which `chat` maps once. A 64-character key in every message row and its two indexes doubled
  the file: 22.9 MB against 12.1 MB for a 50k-message chat.
- **One writer connection and a pool of WAL readers.** The UI never opens the database: two SQLite copies in one
  process corrupt files, and a shared database would couple both UIs to the schema (04 §3.5).
- **Data at rest** as C102 specifies: OS protection, keychain `AfterFirstUnlockThisDeviceOnly`, backups off. Drop the
  `isProtectedDataAvailable` gate that blocks background opens; the files' protection class does that job.

### 5.5 The API the apps use

It is defined in `schema/core/*.proto` (§8.1) and generated into a Go dispatcher plus idiomatic Swift and Kotlin
clients. The transport is three gomobile functions: `Call(method, bytes, sink)`, `Subscribe(method, bytes, sink) →
handle`, and a `PlatformHost` callback interface.
- **Answers reach a sink** (`Next(bytes)`, then `Done(error)`), never a return value: gomobile passes an empty answer
  as nil, which Swift reads as a failure. `Call` gives one answer and `Subscribe` many. Both return at once, so no app
  thread waits on the core and a host method may hop to the main thread without deadlock. A command is never
  cancelled: it runs to its end whether or not its screen remains. Calls run concurrently, so only awaiting an answer
  orders them, except the lifecycle's. The core counts each lifecycle call as `Call` receives it, so the order the app
  hands them over in decides how they meet (§5.6), and each app's client hands a lifecycle call over before it can
  suspend.
- **gomobile lends bytes and never copies them.** Each side reads the bytes the other passed only until that call
  returns, so the core copies each request before `Call` or `Subscribe` returns, and a Swift sink or host copies what
  it keeps (JNI hands Kotlin copies).
- **Host calls are bounded.** The core bounds each host call by its caller's deadline and never waits on one inside a
  write transaction. A call that runs out is abandoned and its late answer dropped, so a host call that changes state
  is safe to repeat.

| Family | Examples (~60 in all) |
| --- | --- |
| Lifecycle (5) | `Start(config)` (the data directory among it), `Foreground()`, `Background(deadline)`, `Wake(deadline, doorbell)`, `NetworkChanged(online)` |
| Session (4) | `ObserveSession()`, `BeginSignIn(provider, via, purpose)`, `FinishSignIn(result)`, `SignOut()` |
| Observed queries (~15) | `ObserveInbox(filter, limit, space_key)` (all networks merged in the core; an empty `space_key` is every chat, else one Space's; `limit` is how many chats the list holds, first in its order, grown a page at a time), `ObserveTimeline(chat, anchor, window, space)`, `ObserveChat`, `ObserveChatInfo`, `ObserveSetup`, `ObserveSyncStatus`, `ObserveAccount`, `ObserveSpaces`, `ObserveSpace`, `ObserveMemories`, `ObserveSearch(query, scope)`, `ObserveDraft`, `ObserveGallery`, `ObserveLink(flow)`, `ObserveContacts(account, query)` |
| Commands (~35) | send, send attachment, retry, react, mark read, forward (one chat), `StartChat(account, contact)`, edit, delete, pin/archive/mute, the chat actions its connector handles, link/unlink, `SubmitLinkStep` (any network), Remember this, Ask, memory import pause/resume/cancel/continue, create Space, assign chats, Select All, make or revoke the Space's link, ask to join, accept or decline a join request, role changes, plan actions, settings, erase |
| Platform host (~12, answered by Swift/Kotlin) | keychain, push token, notification post, background scheduling, the background time the OS states, open file, device security, time zone, store purchase hand-off |

- **Observed queries** return a complete first snapshot (a page read from WAL readers in milliseconds), then keyed
  diffs: insert, update, remove, move. This is the model Element X uses over matrix-rust-sdk's timeline.
- **A timeline row carries everything it needs:** sender, quote, reactions, ticks, send state, memory mark,
  suggestions. The first frame is complete, and no screen holds or waits on flags.
- **No re-validation in process.** Types are generated on both sides. The core validates only data from the networks
  (in the Matrix side) or from our server.
- **Limits and capabilities reach the UI from the core** (`ObserveAccount`, `ObserveChat` with the network's per-chat
  capabilities), so no constant and no network name is copied into Swift or Kotlin.
- **New chat goes through bridgev2** (CH-14). `ObserveContacts` lists an account's contacts from the connector's
  `GetContactList` and `SearchUsers`, and `StartChat` calls `ResolveIdentifier` with `createChat`, so no network adds
  code for it. The compose button shows only for accounts whose connector implements them.
- **Chat info shows only what the connector handles** (owner, 2026-12-07, as Beeper does). `ObserveChatInfo` reports
  each chat action the chat's connector handles (the bridgev2 interface it implements and the chat's `RoomFeatures`),
  and the apps draw only those, never by network name. Star is not in v1.

### 5.6 Lifecycle and background

| Event | Core call | iOS | Android |
| --- | --- | --- | --- |
| Process start | `Start(process)`: the app's settles interrupted sends and runs the loops below; the extension's runs neither | `App.init`; the extension's own core in the Notification Service Extension | `Application.onCreate` |
| Foreground | `Foreground`: probe each account (the network package's liveness probe, for WhatsApp a keepalive IQ, with a 3 s deadline; reconnect at once on failure), then wake the outbox and sync | `scenePhase == .active` | `ProcessLifecycleOwner` ON_START |
| Background | `Background(deadline)`: flush the outbox; keep the connections for a grace of at most 30 s, ending before the deadline the OS states, with the call or later (below); then disconnect, let open transactions finish, hold new ones, and answer | inside `beginBackgroundTask`, ended after the answer | ON_STOP |
| Push doorbell | `Wake(deadline, doorbell)`: connect the one account the doorbell names, wait for its offline sync, run `notify`, stop; in the app's process, plan and queue windows too | Notification Service Extension (§5.8) | FCM data message → short foreground service or expedited WorkManager |
| Catch-up | `Wake(deadline)`: connect every account for at most 20 s, ending before the deadline | `BGAppRefreshTask` | WorkManager |
| Long run | `Wake(LONG)`: connect every account and run the imports and the memory windows until nothing is left or `Background` ends it | `BGProcessingTask`, needing network and power | one-time WorkManager work, needing network and charging |
| Work a person started (owner, 2026-12-07): a link's import, a chat's full sync, the memory import | the same long `Wake`; the app shows the core's own progress (§8.4) | `BGContinuedProcessingTask` (iOS 26), submitted only at the person's action on screen: the system's progress banner | from API 34, a user-initiated job (JobScheduler) with its notification, started at the person's action; below 34, the quiet run above |

- **One platform adapter** maps OS events to these calls, in order: it awaits each call's answer before it makes the
  next, except `Foreground`, which it sends at once and which ends a running `Background` or `Wake`. It passes on the
  deadline the OS states as it hands the call over, and never picks one. Where the OS states none, as Android's ON_STOP
  and iOS's move to the background do, it sends none, and the core bounds the call by a constant of its own (§8.4).
  For a `Background` sent without a deadline that holds the connections, the core asks the platform host once, a
  margin before that bound ends, for the deadline the OS states by then. A stated deadline replaces the bound, as on
  iOS, which states its time only after the move. Without one, the bound stands, as on Android. The host passes on
  what the OS states, as the adapter does. Screens never start or stop machinery.
- **The lifecycle drives bridgev2's own calls.** Each account's client connects and disconnects. `Wake` with a doorbell
  runs `ConnectBackground` for the one account the doorbell names, with the `RawData` that account's network package
  makes from the doorbell's push (`{}` when it carries none, §5.8), or connects that account
  for at most 20 s when its connector has no background mode. Without a doorbell, `Wake` connects every account for at
  most 20 s. Those are `RunOnce`'s two branches, 20 s included, but `Wake` does not call it: `RunOnce` serves a process
  that runs the bridge once, so it starts the connectors and stops the whole bridge when it returns, while the core's
  bridge outlives a `Wake`, and a `Foreground` keeps a refresh's connections. A failed probe or a new network calls the
  bridge's `ResetNetworkConnections`. The network package adds only the probe (§5.2).
- **No lock at suspension.** Outside the foreground, `Background` and `Wake` answer only once no account is connected
  and no SQLite transaction is open in the data directory. Connections stop before writes do, and the network
  redelivers what was not acknowledged. Outside the foreground the core trusts no connection: its timers stop while
  the OS suspends it.
- **What iOS can do in the background**, stated plainly:
  - a suspended iOS app cannot *plan* new windows; that needs the core running;
  - the memory import advances in the foreground and in BG tasks;
  - because the server processes apart from the connection (§7.3), the phone may sleep the moment an upload is
    accepted.
- **Process death is already handled well**, and that handling is kept:
  - sends are claimed durably before dispatch;
  - interrupted sends reconcile as the app's `Start` opens core.sqlite, before any network can answer: a send that
    had started dispatch becomes `unknown`.
- **Two processes on one data directory.** On iOS the Notification Service Extension starts its own core over the
  App Group's files, and its `Start` names it. Only the app's `Start` reconciles sends, since the app may be
  dispatching one while the extension runs; the extension never sends. Its bridge opens in bridgev2's background mode:
  no backfill queue, disappearing-message loop or post-start pass. It runs no memory windows, sweeps no staged file
  and takes no keychain token, and it starts only over a core.sqlite the app's has made.

### 5.7 Talking to the server

The core is the only server client.
- **Client.** Connect clients are generated from `schema/api`. The session token sits in the keychain through
  `PlatformHost`. Each method has an explicit deadline; nothing relies on library defaults.
- **Web sign-in.** The session token and every memory window go only to the server Start names. The core's Google
  code exchange goes only to `https://oauth2.googleapis.com/token`, with the authorization code, PKCE verifier
  and public OAuth parameters. The exchange follows no redirects and carries no content or session token.
- **Memory windows.**
  - **Planning.** The planner cuts windows by day and token budget, newest-active chats first, live always first. It
    writes each window to `upload` with a stable `window_key` (a digest of chat, kind and source ids).
  - **The upload.** `UploadWindow` carries the messages and a bounded context bundle: K preceding messages and every
    quoted target.
  - **The acknowledgement.** The ack is the server's receipt, given once the bucket holds it (§7.3). The core keeps a
    window until it sees that receipt: in the upload's answer or after a doorbell.
  - **Retries.** Re-uploading an unacknowledged window after `next_at` is always safe: it joins the server's in-flight
    run or hits its receipt.
- **State.** `GetState` runs with its version at start, on foreground, on a doorbell and after the core's own
  mutations (§7.8).
- **Suggestions.** The core asks `SuggestionService.Get` for an observed window's incoming messages on chat open, on
  foreground and on a doorbell. A miss or Ask sends the target with its context in one request.
- **Setup facts** (C131) live in `setup_fact`, with an owner, an `ensure` and a budget each. One reconciler runs on
  every trigger, and `ReportSetup` sends the content-free summary (FR-2).

### 5.8 Notifications

The existing design is kept, and it generalizes. bridgev2 already has a push-registration interface
(`PushableNetworkAPI`), which mautrix-whatsapp and mautrix-meta implement for Beeper.
1. Each account registers its network's push channel with our endpoint through `PushableNetworkAPI`, WhatsApp included.
   For WhatsApp that is web push to `https://<server>/push/<secret>`.
2. The network posts encrypted, opaque pushes to it.
3. The server rings an APNs or FCM doorbell at once, carrying the network's push as it came (its body and its
   encryption headers, unread) when the gateway can carry it, and otherwise a doorbell with nothing of it (owner,
   2026-12-07; §7.7). Either names the account by an opaque reference, which the core minted when it registered the
   channel.
4. The phone wakes the core, which connects that account alone, fetches and decrypts locally and decides what to show.
   The account's network package turns the doorbell's push into its connector's `RawData`: mautrix-meta opens its own
   relayed push (draft web push, whose keys travel in its headers). mautrix-whatsapp opens none and reads only an
   opened push, so WhatsApp's gets `{}` until a carried patch opens it with the login's own push keys, written only if
   track N shows an unanswered `pn` costs deliveries. No code of ours decrypts a push.

**Android** already works: 0.73–0.87 s median from push to notification.

**iOS is the largest product risk in the plan** (§14 R1). The owner buys the Apple Developer Program at the end of the
development cycle, once everything else is verified (D7). The plan follows from that:
- **Beeper is the benchmark, with one difference.** We cannot confirm whether Beeper holds
  `com.apple.developer.usernotifications.filtering`, so we plan as if we will not. Beeper's cloud bridges decide what to
  notify on its servers. Our custody rule (C21) closes that route, so the on-device path is ours to prove.
- **The design works without the filtering entitlement.** Without it, every doorbell must show something:
  - the extension replaces the generic line with sender and preview whenever the core decrypts in time;
  - before first unlock, or when nothing decrypts in time, it shows a generic line;
  - doorbells for receipts, reads on other devices and muted chats are the cost. Without the entitlement, **iOS cannot
    keep muted chats silent**, which is an exception to the notification decision in §16. Their rate is measured on Android now,
    with a content-free counter by reason (track N, §13), so the owner decides with numbers whether to request the
    entitlement with the account.
- **Done now, without the account:**
  - the core's doorbell `Wake`, shared by both platforms, tested on Android and in the dev client;
  - the extension target built;
  - its memory under `Wake` measured with a desktop harness held to the extension's limit;
  - simulated pushes on the Simulator, where Xcode supports them.
- **Done at the end, with the account (G2b, Phase 4):**
  1. **Memory.** The core runs inside the extension's memory limit (about 24 MB, to measure). If the full bridge stack
     does not fit, the extension build stops after decryption and leaves the event for the app to apply.
  2. **One owner of the connection.** The app and the extension share the network files through the App Group. One
     cross-process file lock decides which of them is connected, so two processes never run the same session or write
     Signal ratchets concurrently.
  3. **Lock discipline.** No SQLite lock is held in the App Group at suspension, or `0xdead10cc` kills the process.
  4. **Silence.** If the measured rate of wrong doorbells is high, request the entitlement then.

  If G2b fails, the fallback is `BGAppRefreshTask` catch-up plus honest copy, and the owner decides NO-1's iOS scope.
  This risk now surfaces late, by the owner's choice. Everything that can be proved without the account is proved
  early.

**State doorbells** for a suspended iOS app are silent pushes, which iOS throttles, and drops after a force-quit. They
are hints only. Truth is re-read on foreground.

---

## 6. The apps (SwiftUI and Compose)

### 6.1 Why native

| Option | Native feel | Verdict |
| --- | --- | --- |
| **SwiftUI + Compose over the Go core** | Best: system components, Liquid Glass, scroll edges, keyboard, context menus, predictive back | **Chosen** (D1, locked). The UI is written twice (~22k lines each); logic once in Go |
| Keep React Native, restructured | Better, still hybrid: every island keeps a Yoga↔native boundary | Plan B (§15), ~60% of the cost |
| Kotlin or Compose Multiplatform | Fails C132/C137 on iOS: Compose draws its own widgets there | Rejected. It would also add a second shared-logic language beside Go |
| Flutter (the sibling's stack) | Same problem: no real Liquid Glass or M3 Expressive | Rejected. Copy its process, not its renderer |
| Skip (SwiftUI → Compose) | iOS genuine; Android gets Material 3, not M3 Expressive | Only if the owner relaxes C137 on Android |

**Order.** iOS goes first for platform machinery (the lifecycle adaptor, push extensions, background work, store
billing, sign-in providers, link verification): the owner's phone is an iPhone. A screen is one slice that one
session builds on both apps, on the same core API and view-model contracts; Android no longer runs a milestone behind
(owner, 2026-12-09).

### 6.2 Layout

```text
ios/                                   project.yml (XcodeGen; no hand-edited pbxproj)
  .swiftlint.yml                       the SwiftLint rules (§10.3)
  App/                                 @main, scene phase → core, AppDelegate adaptor (APNs, BGTaskScheduler), deep links
  Packages/CoreBinding/                CoreClient's transport over the bound core, shared with the extension
  Packages/CoreClient/                 generated client over the xcframework + a generated fake for previews and tests
  Packages/DesignSystem/               generated tokens, ~20 components, previews
  Packages/Features/<Area>/            Chats, Conversation, Spaces, Settings, FirstRun, Search, Memories, Billing
  Packages/Media/                      the one preparer: a pick becomes what the chat accepts, by the platform's codecs
  Packages/Platform/                   the adaptor's sequencing, the host and the data directory; app and extension link it
  Extensions/NotificationService/      slim core, Wake with a doorbell
  Extensions/PairingLiveActivity/      kept
android/                               one Gradle build
  app/  core-client/  core-binding/  designsystem/  feature/<area>/  push/ (kept)  pairing/ (kept)
  media/                               the one preparer: a pick becomes what the chat accepts, by the platform's codecs
  build-logic/                         the convention plugins every module applies
  lint/                                our detekt and Konsist rules and their tests (§10.3), compiled by this build
```

### 6.3 State and navigation

- **One view model per screen.** iOS uses `@Observable`; Android uses a `ViewModel` exposing `StateFlow`.
  - It subscribes to core queries for the screen's lifetime (`.task {}`, `collectAsStateWithLifecycle`).
  - It sends commands.
  - It holds no other cache, no copy of data, and no connection generation in any key.
- **Optimistic state lives in the core.** A send is a row from the tap.
- **One route table in the schema** (name, parameters, deep link) generates a Swift enum and a Kotlin sealed type.
  - iOS: `NavigationStack` with a typed path.
  - Android: type-safe Navigation Compose or Navigation 3, with predictive back.
  - C151's back-gesture rule is one stack-level setting.
- **New chat (CH-14).** The compose button at the top right of Chats opens the contact picker, a route over
  `ObserveContacts` for a linked account. Picking a contact sends `StartChat`, whose outcome names the chat the picker
  replaces itself with.
- **Write outcomes are a closed type per command** (for example `Sent | Refused(code) | Unconfirmed | Denied`). It is
  classified once in the core, and each screen has one exhaustive `switch`/`when` (the sibling's `WriteOutcome`). This
  removes the reason to write defensive code.

### 6.4 The chat timeline

The highest-risk screen is built first, as a measured spike (gate G3).
- **iOS candidates:**
  - a `UICollectionView` with a diffable data source and SwiftUI cells (`UIHostingConfiguration`), the expected winner
    for prepending without a jump;
  - SwiftUI `ScrollView` + `LazyVStack` with `defaultScrollAnchor(.bottom, for: .initialOffset)`,
    `defaultScrollAnchor(.top, for: .alignment)` and `scrollPosition`.

  The list is never inverted, so the system scroll edge, status-bar tap and bar insets work unchanged.
- **Android:** `LazyColumn(reverseLayout = true, verticalArrangement = Arrangement.Top)`, stable keys,
  `Modifier.animateItem()`.
- **A short chat**, one shorter than the list's room, starts at the top, under its date chip and notices, as
  WhatsApp's does (C150); a longer one opens at its newest row. Both platforms.
- **Rules for no jumps:**
  - stable ids;
  - heights from content only;
  - a complete first snapshot;
  - late suggestions enter through the list's own item animation;
  - **exactly one writer of the scroll position.**
- **Keyboard.** The composer plus the reply strip or sheet is one bottom inset: `safeAreaInset(edge: .bottom)` or the
  keyboard layout guide on iOS; `imePadding()` with `imeNestedScroll()` on Android. The list shrinks in the same frame
  as the keyboard, and interactive dismissal is the platform's.
- **The history ring** (owner, 2026-11-02). It sits top-right in the conversation bar, left of the search button. It
  has three arms:
  - a faded background arm: the total loadable;
  - a filled arm: what is loaded;
  - a dashed arm: what is discovered and being loaded.

  All three count this chat's messages (owner, 2026-11-03). Tapping it opens a drawer that switches this chat between
  the default and full sync. For a large chat, a confirmation states the credits it will use, which are the Space's
  memory-import quota. The same drawer opens from **Study mode**, under Memories in the chat's settings. The core
  supplies the three numbers through `ObserveChat`, and the UI only draws them.
- **Long-press.** The system `contextMenu` where the design allows. The reaction palette is an overlay in the same view
  tree.
- **Motion is owned by the design system:** one `ContentSwitch` (SwiftUI `.transition` on a `switch`, Compose
  `AnimatedContent`) and one scroll glide, which moves a list to where it stands on the glide spring. Lint bans ad-hoc
  `withAnimation`, `UIView.animate` and `animate*AsState` outside them.

### 6.5 Design system

- **Tokens.** Today's theme values (grey ladder, type roles, spacing, radii, springs) move to
  `schema/design/tokens.yaml`, which generates `Tokens.swift` and `Tokens.kt` (the latter feeding
  `MaterialExpressiveTheme`).
- **Components.** About 20 per platform: Bubble, Composer, ReplySheet, pills, Avatar, Callout, EmptyState, the skeleton
  row, the Space tile. Everything else is a system component.
- **Rules.** ui.md R-1…R-13 become root defaults (list and button styles, tint) plus lint. Feature modules may not use
  literal colours, fonts, spacing or platform checks (AP-24's intent, enforced per language).
- **Previews are the catalogue and the art director's board.** Snapshot tests are generated from them (§9).
- **Owner rules that fight system components** cost custom code natively too: R-5 (radio on iOS), R-3 (glass on
  in-row buttons), R-9 (long-press preview without the system shadow), R-1 (raised surfaces on Android), and C151
  (disabling iOS's full-screen back swipe). §16 D13 asks which become system defaults.

### 6.6 Kept platform code

**Kept** (moved, not rewritten):
- Android push, background, pairing PiP, cookie and attachment Kotlin;
- iOS Live Activity, pairing, cookie, attachment, database-directory and notification-permission Swift.

**Deleted** (03 §3.6):
- `search-glass`, `scroll-edge`, `segmented-control` and `context-preview`;
- the Expo config plugins and the `@expo/ui` patch;
- the Reanimated flag;
- TanStack Query;
- `last_known`;
- the text balance passes and the arrival machinery.

---

## 7. The server (Go)

### 7.1 Shape

**One Go binary, `server`, on one Fly app, on one machine with a volume.** It contains:
- the API;
- ingest: windows, edits, deletes, Remember this;
- Space search, the suggestion cache, and Ask;
- identity, devices and state;
- store webhooks and billing;
- the push relay and the APNs and FCM senders;
- a ticker over a `deferred` table, which runs each row as it falls due.

There are no worker app, relay app, deploy CLI or VM pool: one `fly.toml`, one Dockerfile stage producing a static
binary, `fly deploy`.

**Why Go:**
- One language across the wire with the core: schema types, `searchtext`, chat keys, digests and limits are shared code,
  not generated copies.
- A standard library that covers HTTP, `context` deadlines and `database/sql`.
- `go test -race` in seconds on real SQLite files.
- A ~20 MB binary.
- An error style that is verbose but hard to misuse.

**Rejected:**
- Rust: no shared code, a slower loop, and speed that does not matter for an LLM-bound service.
- Staying on Bun/TS: it keeps two languages across the wire, the ArkType re-validation culture and the native-binding
  issues (C89). Defensible only under Plan B.

### 7.2 Storage: a SQLite file per tenant

```text
/data/control.db            identity, sessions, devices, push registrations, chats (canonical ids),
                            Spaces, members, roles, assignments (incl. select_all), invite links, join requests,
                            entitlements, store subscriptions and events, space usage + committed windows,
                            suggestion cache + dependencies, epochs, replyable targets, state versions, deletion
                            log, deferred
/data/tenants/<uuid>.db     memories (active flag, vector BLOB), citations, supersessions, invalidations,
                            processed(chat_key, source_id, revision, outcome), deleted_source, receipts, memory_fts
```

- **Separation is physical**: one file per user. Erasure is in §7.7.
- **Migrations run for every file at boot**, before the server serves, and a failure fails the deploy. Each file takes
  milliseconds. Files created later are migrated on creation. This deletes the fleet migrator, canaries, schema gates,
  `schema_migrating` and `provision_tenant`.
- **Control schema**: about 24 tables, from 44. Deleted: the jobs tables, guards, machines, tickets, outbox marks,
  reservations, history runs, the fleet tables, Better Auth.
- **Tenant schema**: about 8 tables, from 13, with no triggers.
  - `source_messages` gives way to inline citations, plus a **processed set** of about 40 bytes per message. The set
    makes "each message processed once, whichever device uploads it" exact (§7.3).
  - Vectors are a BLOB on `memories`: 2 KB at today's 512 dimensions, 0.5 KB at 256-d float16 if `eval-recall` holds.
    Against 26.5 KB today, there is no DiskANN shadow table.
  - Calendar entries are dropped unless the owner keeps them (D15). C86/C87's date rules stay in extraction.
- **Engineering rules:**
  - one writer connection per open tenant file, WAL, `busy_timeout`, and a read pool;
  - Space search opens member files read-only from an LRU of handles: a sub-millisecond local open, with no token and
    no network.
- **Replication**: `server/replica` copies the volume to a bucket, its only backup. Litestream, measured first, needs
  several GB to watch 5,000 files against a 256 MB machine; `server/replica`'s doc holds the measurements.
  - A pass copies each file that changed since the last complete pass whole: a `VACUUM INTO` snapshot, then one PUT.
    Passes run every 10 s for `control.db` and every 60 s for tenant files, and alerting watches their lag (§7.10). If
    a `control.db` pass outgrows its interval, `control.db` alone moves to WAL shipping.
  - A copy leaves the bucket only through erasure (§7.7), never because its file is missing. The bucket keeps no
    versions, and Fly's scheduled volume snapshots are off: an older backup would bring back deleted accounts, revoked
    sessions and unassignments (C12).
  - A move of `REPLICA` leaves its old location just such an older backup. control.db records the location the
    server last copied to, and a boot whose `REPLICA` differs refuses to serve until `REPLICA_PURGED` names the old
    one, which the operator has purged; the server never deletes it itself (chief architect, 2026-12-08).
  - A restore drill with thousands of files is a Phase 1 gate.
- **Restores** run on a boot that finds no `control.db`, once the lost machine and its volume are destroyed: tenant
  files first, `control.db` last, then the suggestion cache is emptied, since its rows may cite memories newer than
  their tenant file's copy. A restore goes back by up to a pass, so what that gap loses must fail closed:
  - a window is acknowledged only once the bucket holds it (§7.3);
  - a write that removes access answers once a copy of `control.db` holding it has landed: account deletion (§7.7), a
    device's revocation, a chat's unassignment, a member's removal;
  - state versions are drawn from the clock, so a restored server never issues one a device already holds.

| | Turso DB per tenant (today) | **SQLite file per tenant (chosen)** | Postgres + `tenant_id` + RLS |
| --- | --- | --- | --- |
| Separation | Physical | **Physical** | Logical: one missing policy leaks |
| Hot path | Network per statement; token mint when cold | **Local disk, microseconds** | ~1 ms; full transactions |
| Test fidelity | Low: local file ≠ hosted dialect | **Exact: same engine and files in tests and production** | High with a real Postgres in tests |
| Availability | Managed HA | **Single host**: seconds per deploy (plus boot migration), minutes to restore after host loss | Managed HA, stateless replicas |
| Moving parts | Platform API, tokens, fleet migrations, dialect gaps | **One machine, one volume, one bucket** | One managed instance |

- **Scale-out path**, taken when a number demands it:
  - shard tenants across machines by id, each owning its files, with `fly-replay` to the owner;
  - `control.db` moves to a managed database;
  - Space search becomes a bounded network fan-out across shards.

  Tenant schema and pipeline code do not change; the search transport does.
- **If the owner needs HA now**, Postgres with RLS is the right second choice, not Turso (D3).

### 7.3 Work model: the device is the durable queue

**Windows** (live, history, edits) go through `ChatService.UploadWindow(window_key, chat, kind, messages, context,
wait_ms)`.

1. **Authenticate and authorize** through `authz`: the chat is assigned to an active, entitled Space of its owner. The
   funding Space follows C48: the oldest assignment.
2. **Admission** happens in memory, before any paid work:
   - **Quota** is checked and reserved per *Space* under that Space's mutex, against committed usage, the import gift,
     the history share and pauses (C134, BP-03/04).
   - **Windows larger than what remains** are refused with the remaining count, so the device sends a smaller window
     (bounded work, AP-03).
   - **Interactive work** keeps reserved slots.
   - **A global byte budget** covers the RAM buffer (16 MiB of media per window × concurrency, sized to the machine).
   - **Refusals** answer `ResourceExhausted` with a retry time: `resets_at` for quota and pauses, 30 s for the OpenAI
     spend limit (C143), short for a full buffer.
   - **A restart** forgets reservations. That is harmless, because counts are committed with the work.
3. **Accept.** The window joins a single-flight map keyed by `window_key`. A duplicate upload joins the run in flight,
   or is answered from the receipt.
4. **Process apart from the connection**, under `context.WithoutCancel` with the server's own deadline, serialized per
   (tenant, chat):
   1. drop messages already in `processed` and sources in `deleted_source`;
   2. run the pipeline (§7.5);
   3. commit one **tenant transaction**: memories, citations, supersessions, invalidations, `processed` rows for every
      message in the window (outcome processed, skipped or failed), and the receipt. The receipt also stores the
      window's content-free control effects: the replyable target ids and the usage count, with no options and no
      dependencies;
   4. commit one **control transaction**, idempotent on `committed_windows(window_key)`: usage and replyable flags
      (no cache rows, no per-chat counters).

   The device's acknowledgement is the window's receipt, given once the control row exists and copies of both files
   taken after it have landed in the bucket (§7.2). After a crash between the two transactions, the next upload of the
   same window re-applies the control effects from the tenant receipt without calling the LLM.
5. **Answer.**
   - If processing finished within `wait_ms`, the answer is the content-free summary, with a `next_at` while the
     bucket does not yet hold the receipt. Foreground live windows wait about 20 s.
   - Every summary, a replay's too, names the upload's messages that a current memory cites, read when it answers:
     the phone's memory marks. Nothing stores them, so a second phone or a reinstall gets its marks back by uploading
     messages the processed set skips, with no model call.
   - Otherwise the answer is `accepted`. The device keeps the window, learns of the receipt later (§5.7), and
     re-uploads idempotently if none appears.

   A restart, or a restore after losing the host, loses only unacknowledged work, which devices send again (NF-9).

**What this replaces:**
- the upload lock with leases and generations;
- fences and the commit-guard trigger;
- tombstones racing citations, which become `deleted_source` checked in the same serialized lane;
- usage reservations and their sweep;
- the jobs table.

**Several devices.** Each of the user's phones may upload the same chat. The processed set deduplicates by message,
before any LLM call or quota count (ID-3). Late and gap-filling messages are processed whenever they arrive.

**Throughput.** History runs at up to 4 chats in parallel per tenant (each chat serial), behind live work. Windows are
sized by token budget, not message count.

**Interactive calls are synchronous**, with explicit client deadlines (60 s) and the same detached, single-flight
execution, so a retry joins the run:
- `Generate`, the suggestion miss;
- `Ask`;
- `Remember`.

**Edits and deletes.**
- A delete writes `deleted_source` and invalidates the citing memories in one tenant transaction, in the chat's lane.
  A window in flight that cites the message drops it at step 4.1, or commits first and is then invalidated.
- An edit carries its new window and re-extracts (ME-3).

**`deferred(kind, key, due_at, attempts, payload)`** holds only the work that must outlive a request. A ticker runs each
row as it falls due: it wakes at each commit to `control.db` and at the next row's `due_at`, and reads at least once a
minute, so an idle server makes one query a minute:
- store rechecks (C38);
- account-erasure steps (§7.7);
- deletion of a cancelled Space's state 30 days after cancelling (BI-6, C49);
- doorbells (§7.8).

This table is the only job-like structure, and it is named so it is not mistaken for none.

### 7.4 Content handling and isolation

**Default (D2): in-request handling in the `server` process**, held to rules that lint, types and configuration
enforce:
- **Types.** Raw content lives only in `shared/sensitive` values (`Text`, `Media`), and a credential in a `Secret`:
  each `SECRET` field of a request (§8.1), and each key from the server's configuration that would let whoever holds
  it read our data, act as us or a user, or spend our money. Their `String`, `GoString`, `MarshalJSON` and
  `slog.LogValuer` print `[redacted]`. A key that only submits events, as Sentry's DSN key does on the free tier
  (C111), is no credential. The session token in a call's Authorization header is no `Secret`:
  `server/identity/session`'s `Gate` reads it, deletes the header and digests it before any interceptor or handler
  runs, so the call keeps only the device row the digest finds.
- **Access.** Only `server/ingest` and `server/llm` may unwrap content. Only the packages that check or use a
  credential, which `scope.SecretReaders` lists, may unwrap a `Secret`, and the server stores a credential only as its
  `shared/digest` digest.
- **Logging.** The logger accepts only allowlisted attribute keys.
- **Upstream errors.** OpenAI error bodies are `sensitive`, because they may echo input.
- **No disk.** No temporary files; media is buffered in memory under the 16 MiB cap.
- **No shared state.** No package-level mutable state in `server/ingest`.
- **No parsing.** Media bytes go unparsed to OpenAI.
- **Process hardening:**
  - no swap on the machine;
  - core dumps disabled;
  - `GOTRACEBACK` never `crash`;
  - runs as `harden.User`, never root, and its data directory is its own;
  - panics recovered only where a call or a deferred job enters, failing that one alone and logging the stack
    without arguments;
  - a crash reported as its frames alone: Fly's process is a monitor that, once hardened, starts the server from its
    own binary, the one process product code starts, and logs what the runtime prints of the server's crash as one
    `crashed` line of the last goroutine's frames under a constant type. The monitor holds Fly's whole environment,
    every secret included, and loads it into `server/config`'s Config as the server does; the security engineer
    accepts this, since the monitor is as undumpable as the server and the machine has no swap;
  - Sentry gets only the fields `server/sentry` builds from the logger's report: no request, body, header, user or
    local variable (§7.10). A frame's file is its import path because every build passes `-trimpath`; a binary built
    without it, which would name where its builder's machine keeps each file, refuses to boot while `SENTRY_DSN` is
    set.
- **TLS** terminates at Fly's edge, which is an accepted transit point. Terminating TLS in the binary (a Fly TCP
  service) is the option if the owner wants none.

**Why not the VM per job.** It protected less than it seemed:
- content already transits Fly's edge and OpenAI;
- the API process already held every tenant's data.

It cost a great deal, measured:
- two weeks of staging without a single memory;
- an 8-machine ceiling shared with imports;
- about 4 s on every interactive suggestion;
- a phone that had to stay online through processing.

**Hardening option, which restores 01's T4/T5 defence:**
- `server` execs itself in `ingest` mode for each content request and pipes the window in.
- The child holds only the OpenAI key and has no file access: a separate uid, no permission on `/data`.
- It asks the parent for context over the pipe, returns derived results, and exits.
- Cost: about 10–20 ms a request and about 400 lines.
- The API does not change, because `ingest.RunPipeline(ctx, *llm.Gateway, Window, ContextFn) (Result, error)` is a pure
  function either way.
- Space search's file reads stay in the parent (`server/search`). The child's one search step, turning words into the
  MATCH expression, is the only value that crosses the pipe for a parent read. The security engineer decides how it is
  bound when the option is built.
- The parent also writes what the model wrote. The memories and reply options the child returns are derived results,
  and the parent binds each into its row, on a transaction it opened, through `ingest.AddMemory` and
  `ingest.AddOption`. The security engineer decides how they are bound when the option is built.

### 7.5 AI pipeline

- **Kept verbatim:**
  - the prompts (`common/llm/prompts/*.md`) with their revision hashing, except that `generate_suggestion` replaces
    v1's paragraph on the device's context tools with one on its `search_memories` tool;
  - the task registry: model `gpt-6-luna` per C81, effort, caps, timeouts; `generate_suggestion` also offers its one
    tool;
  - the eval datasets and thresholds (C98).

  The evals are the regression oracle for the port.
- **Per window:**
  1. normalize;
  2. turn media into text;
  3. embed;
  4. retrieve the chat's relevant active memories;
  5. extract, in one call returning 0..k memories, each with citations, which the gateway checks against the window
     the call showed (§8.3);
  6. classify replyability for incoming messages.

  Options are made for a live window's new flags once its run has answered, for the funding Space, and otherwise on a
  miss from the phone.
- **Retrieval at Space scale.** Company plans add about 1.6M memories a month to a Space, so an exact scan of
  everything does not hold. Each member's file supplies candidates:
  - FTS5 BM25 over the terms of the model's query (C105 tokenization);
  - the target chat's recent memories;
  - memories about the same people.

  The top N per tenant are then reranked exactly by the query's embedding. An ANN index is added only if L5 at Company
  volume misses the p95 budget.
- **Context.** Bundles replace live context calls (C32). The measured rate was one context call in 200 extraction
  windows. Ask and suggestion misses send the target, its K preceding messages and its quoted messages. If evals show a
  loss for Ask, the bundle grows, or a "need more context" answer lets the device send a second, larger request. No
  socket comes back.
- **Space memories.** While writing options or answering Ask, the model searches the Space's memories on the server
  through one tool, `search_memories(query)`: an answer's first call must search, and later calls search as often as
  the model needs (SU-4). The device is asked nothing more.
  - An answer starts with one control read: authz's paid decision, the Space's month, the target's flag and its
    `target_rev`, and the epoch of the chat the target was read from.
  - `server/ingest` runs the loop and embeds each query. Each search is one Space search, which decides its grant
    and reads its epochs in one control read (§7.6).
  - An answer makes at most 20 searches. A round's calls past the 20th run none, and the call after offers no tool,
    so every answer ends in options.
  - Refs are numbered across the answer. An option cites only memories the answer showed, and every memory shown is
    a dependency of the answer's cache row (§7.6).
  - An answer ends with one control write: its count, five messages plus one a search, whether or not it wrote
    options (BI-4), and for a generation the cache write.
  - An answer leaves the server only as the cache holds it. Each caller of a generation answers what the cache
    answers it after that write, and Ask answers only if the cache write's check passes.
- **The gateway** (`server/llm`) is the only OpenAI client, and the boundary its answers enter by (§8.3). It applies
  timeouts and structured outputs, writes one usage record per call (`usage_ledger`), and defers on the project spend
  limit (C141, C143).

### 7.6 Spaces, sharing and the suggestion cache

**Authorization has one door:** `authz.Check(actor, action, resource)`, for reads and writes. authz decides once per
transaction that acts on the decision; Space search and the suggestion cache ask one decision for many chats at once
(`authz.FilterSharedChats`), so they never disagree on a grant.
- **Actions:**
  - read memories;
  - assign or unassign a chat;
  - set Select All;
  - invite: make or revoke the Space's link (link only, owner, 2026-12-07);
  - accept or decline a join request;
  - remove a member;
  - set a role;
  - transfer ownership;
  - delete the Space;
  - see usage and seats;
  - change the plan.
- **Rules (SP-5, SP-6).** Owner and admin may invite, accept or decline join requests, remove members, and see usage
  and seats. Only the owner, who holds the store subscription, may change the plan, set a role, remove an admin,
  transfer ownership (§7.7) or delete. Accepting a request needs a free seat (BI-3). The last
  owner cannot be removed or leave.
- **Reads** require membership, an active entitlement, and the chat assigned to the Space by its owner (C17, C45).
- **Enforcement.** The queries that read `space_members` or `space_assignments` are `server/authz`'s own, generated
  into its `internal/gen`, so Go lets no other package call them. An arch test asks SQLite which tables each query of
  every other sqlc entry over control.db reads, and fails one that reads either. A write with no SELECT or RETURNING
  passes, since `server/spaces` writes assignments, and its caller learns only how many rows it changed. No view or
  trigger of control.db names either, and an analyzer fails a string naming either in product code outside
  `server/authz`.

**Select All (C55).**
- An assignment row `(space, owner, select_all)` makes `authz` treat every chat that owner registers as assigned.
- `RegisterChats` therefore covers new chats at once, and the owner's planner starts their memory import.
- Deselecting one chat writes the explicit list in one transaction, which freezes it.

**Space search** (`server/search`) fans out to the members' tenant files (at most 100 by seats). Each read:
- has a deadline;
- is filtered to assigned chats;
- uses §7.5's candidates and rerank.

Coverage is reported (NF-11).

**The suggestion cache** stays group-common (C42, C104).
- **Rows.** Rows in `control.db` are keyed `(space, target, model_rev, prompt_rev)`. Each row records:
  - its dependencies: the chat its target was read from, as the asker's (tenant, chat), and each memory the
    generation was shown, as (tenant, chat, memory);
  - the `chat_epoch` of every dependency chat;
  - the target's `target_rev`;
  - the producing generation id (an upsert keeps the newer one).
- **Validity on read.** A row is valid only while its two recorded epochs still match and authz grants the reader every
  dependency chat, decided in the transaction that reads it: one control-DB transaction with no tenant reads. A stale
  or ungranted row is a miss, so an entitlement that lapses with no write ends its rows at the clock read.
- **Conditional write.** A generation's cache write is conditional on the epochs it read at search time, and on authz
  granting the writer every dependency chat, in the same control transaction. Nothing is written while a dependency
  chat or the target is marked in flight. A row depends on every memory the generation was shown, cited or not. An
  answer of several searches carries the `target_rev` and the target's chat's epoch its start read and, for each other
  chat, the epoch read by the first search granted it, so a change between two searches refuses the write. A
  generation racing an invalidation therefore never writes a stale row.

| S06 trigger | Effect |
| --- | --- |
| A memory is invalidated or superseded, or a source is deleted or edited in chat C of tenant T | Before the tenant transaction, in one control transaction: bump `chat_epoch(T, C)` and mark it in flight. After the tenant transaction, whatever its outcome, in one control transaction run once: bump it again, clear the mark and delete the dependents. A delete or edit of a source, or a delete of memories, checkpoints before it answers, and a delete rings every member of each Space it deleted rows from. Validity does not depend on the delete |
| A real reply to the target, or an edit or delete of the target message | The same for `target_rev`, in the same two transactions as the change's chats (the reply is shown before the options, SU-2) |
| An unassign, Select All turned off, a member leaving or removed, or the Space deleted | In the same control transaction, delete the Space's rows depending on each chat that lost its grant, decided by membership and assignment alone, so a lapse deletes none, and ring every member's devices; checkpoint before it answers. Validity does not depend on the delete: the grant check refuses those rows already |
| A contributor deletes their account | Delete the rows built from their chats or memories, and their chat epochs, in the deletion's transaction (§7.7) |
| A model or prompt change | Handled by the key |

control.db and a tenant file share no transaction, so a search can read a bumped epoch beside the old memory. Each
epoch row therefore keeps one in-flight count. The change's own two control transactions set and clear it, and
control.db's one writer orders them with every cache write. An access change needs no count, since the grant check
reads its state in the cache's own transaction. A clear that fails leaves the count, which keeps that chat's cache
shut, never open. Every boot, before serving, does what each interrupted clear would have done: bump, clear, delete
and ring, then checkpoint. That is sound only because one process owns control.db (§7.1) and no search outlives it.
Nothing else marks, queues or sweeps: the outbox, `apply_outbox`, repair sweeps and invalidation markers stay deleted.

**Replyable flags** stay insert-only (C47) in `control.db`, and so does the per-chat watermark that tells "not processed
yet" from "no reply needed" (SU-6, S11).

### 7.7 Identity, devices, billing, push and email

- **Sign-in.**
  - The server verifies an Apple or Google ID token: JWKS cached; issuer, audience, expiry and issue time checked; the
    nonce accepted once.
  - In the transaction that takes the token's nonce, it registers the calling device and issues an opaque 256-bit
    session token, kept hashed in the device's row. A session is its device's: signing out or revoking deletes both.
    Better Auth goes.
  - A `dev` provider exists only in dev and staging configuration, for the dev client, e2e and gate G1 (fake sign-in is
    allowed there).
- **Account deletion** re-confirms with a fresh provider token (C126). It then:
  1. writes `deletion_log(user, at)`, revokes devices and sessions, and deletes the suggestion cache's rows that depend
     on any chat of the user's, as the asker's or as a memory's, and the user's chat epochs, in one transaction, then
     truncates the WAL;
  2. answers once a copy of `control.db` holding that transaction has landed in the bucket (§7.2);
  3. queues a `deferred`, resumable erasure: the tenant file, then one last write that marks the deletion finished and
     deletes the user's cache rows and chat epochs again, which a window run admitted before the deletion may have
     written back.

  One function erases a tenant file, for these steps and for the boot: holding the replica's lock on its key, it
  removes the bucket's copy, then the file and its WAL, so a file still present means its erasure is unfinished. Every
  boot, before serving, erases the file of every logged deletion and re-queues every erasure not finished. With no
  other backup (§7.2), the deletion screen states how long these steps take, not a backup retention (ME-7, NF-2).
- **A Space owner cannot delete their account** until they transfer ownership of each Space they own or delete it
  (ID-5, C126, §16).
- **Billing.**
  - App Store Server Notifications v2 (JWS verified) and Google Play RTDN (Pub/Sub push, OIDC verified), plus the
    stores' APIs for rechecks.
  - `store_subscriptions` and `store_events` are ported from today's state machine.
  - Plans, seats, quotas, the import gift and the history share follow C134 and BP-03/04.
  - Only the Space's owner changes the plan, since they hold the store subscription; admins see usage and seats,
    read-only (SP-6).
  - A transfer does not move the subscription. Before `TransferOwnership`, the app tells the owner that the new owner
    must subscribe and the old subscription must be cancelled; the Space runs through the current period.
  - The staging-only payment bypass by phone number (BI-8) is a configuration flag absent from production config. It
    checks the account's own id, which `RegisterChats` carries.
- **Push relay.** `POST /push/<secret>` receives a source's web push and finds its endpoint. It rings the endpoint's
  device at once, with the push's body and encryption headers copied unread into the doorbell, and writes nothing of
  them (owner, 2026-12-07). A push the gateway cannot carry, or a ring that fails, queues the content-free doorbell
  instead (§7.8). Either names the endpoint's linked account reference. Revoking a device deletes its registrations in
  the same transaction.

### 7.8 How devices learn of server changes

- **`StateService.GetState(etag)`** returns the caller's user-level state: Spaces, roles, members, assignments
  (including Select All), pending join requests (to owners and admins), entitlements, usage *states*, devices. It is
  tens of KB at ≤ 100 members, or a `304`.
  - `state_version` bumps only when that state changes.
  - Usage counters do not bump it; only usage-state edges do (live work possible or not, history possible or not).
- **Doorbells are durable and coalesced.**
  - Writes put doorbell rows in `deferred`, keyed by device and linked account, so a restart loses none. A row never
    holds a network's push: a linked account's push rings at once carrying it (§7.7), and only one that cannot becomes
    a content-free row, so what a restart loses is at most the push itself, and the device connects instead.
  - A linked account's content-free ring folds only into a doorbell not yet claimed; once that one is sent, the next
    rings at once. A device gets at most one doorbell per 10 s for the server's changes. Each has its own collapse id,
    so one linked account's pushes never hide another's.
- This meets C120's requirement ("devices learn of server changes without polling"). It deletes `change_entries`,
  cursors, sweeps, resets and the doorbell claim loop.
- **Why not keep the feed (02 kept it):** with at most 100 members and small state, a versioned snapshot is one query,
  with nothing to sweep or reset.

### 7.9 API

**Connect** (connect-go) services are generated from `schema/api/*.proto`. JSON or binary goes over HTTP POST, so
`curl` works. protovalidate rules in the schema run once, in a server interceptor. Errors are a Connect code plus a
typed detail message from the schema.

| Service | Methods |
| --- | --- |
| `AuthService` | `SignIn` (registers the device), `SignOut`, `DeleteAccount` |
| `DeviceService` | `List`, `Revoke`, `SetPushRegistration`, `KeepLinkedAccounts`, `ReportSetup` |
| `StateService` | `GetState` |
| `ChatService` | `RegisterChats`, `UploadWindow`, `DeleteSource`, `Remember`, `ClearMemories` |
| `MemoryService` | `List`, `Search`, `BySources`, `Delete` |
| `SuggestionService` | `Get` (flags and options), `Generate` (a miss, with the context bundle), `Ask` |
| `SpaceService` | `Create` (idempotent, with its selection), `Update`, `Assign`, `Unassign`, `SetSelectAll`, `CreateLink`, `RevokeLink`, `RequestToJoin` (a link), `AcceptJoinRequest`, `DeclineJoinRequest`, `Leave`, `RemoveMember`, `SetRole`, `TransferOwnership` (the subscription stays, §7.7), `Delete`, `Usage`, `PauseHistory`, `ResumeHistory`, `ContinueHistory` |
| `BillingService` | `VerifyPurchase`, `Restore` |
| Plain HTTP | `/webhooks/apple`, `/webhooks/google`, `/push/<secret>`, `/healthz` |

That is about 48 methods, against 78 routes plus an internal worker API today.

### 7.10 Deployment and operations

- **Environments.** Fly apps `telephone-computer-staging-v3` (new) and, later, production. Staging v2 is retired at
  cutover with the owner's go-ahead.
- **Region.** `sin`, the closest to Malaysian users. `nrt` was chosen only to sit beside Turso (C141). This is the
  owner's call (D18).
- **Configuration.** Secrets are Fly secrets, read once into a typed `Config` that fails fast and generates
  `.env.example`.
- **Observability.** `slog` with the allowlisted logger, `/healthz`, per-request content-free metrics, and Sentry
  (C111), which gets each Error line as an event that `server/sentry` builds field by field from the logger's report:
  the message, the route pattern, allowlisted tags and counts, and a panic's type and frames. `server/sentry` is a
  client of Sentry's envelope endpoint of our own, not Sentry's SDK, so no other field can be sent: the SDK adds the
  host name and the module list by default, reads `SENTRY_DSN` and `SENTRY_ENVIRONMENT` itself beside `server/config`
  (§8.3), and would keep NF-12 only through a scrubber, which leaks what its list forgets. A Sentry feature we come to
  need that the client lacks reopens the choice.
- **Alerting** for a single host with no HA:
  - Fly health checks and an external uptime check;
  - Sentry alerts;
  - replication lag;
  - disk use;
  - deferred-queue age.
- **Availability.** Seconds of downtime per deploy, which devices absorb with retries; minutes to restore after host
  loss. Acceptable until real load (D3).

### 7.11 Hot paths after the change

| Path | Today | v3 |
| --- | --- | --- |
| Live window | ~25 control + ~5 tenant network round trips, 4 Fly API calls, up to 2 token mints, a VM boot; phone online throughout | 1 HTTPS request; ~4 local transactions; LLM calls only; the phone may sleep after acceptance |
| Suggestion hit | 1 control round trip | 1 local read plus the validity check |
| Suggestion miss or Ask | Enqueue, VM, ticket, WebSocket, HTTPS group search, commit | 1 request: 1 control read, then 1 to 20 searches (each 1 control read and N local file reads) between 2 and 21 LLM calls, then 1 conditional write |
| Memory import | 1 job per 64 windows; ~10 sequential round trips per window | 1 request per window; device-driven; up to 4 chats in parallel per tenant |
| Idle | ~20 requests a second, plus a hot-row write every second per replica | One `deferred` query a minute |

---

## 8. Single source of truth

### 8.1 One schema, generated everywhere

```text
schema/
  api/*.proto         server services: requests, responses, typed error details, protovalidate rules
  core/*.proto        the core API: lifecycle, observed queries and diffs, commands, platform host, write outcomes
  routes.proto        the app's route table and deep links
  design/tokens.yaml  design tokens
buf.yaml, buf.gen.yaml
```

**Server API (Go on both ends).**
- `protoc-gen-go` and `protoc-gen-connect-go` generate the types, server and client, in `shared/`.
- Protobuf earns its place here through `buf breaking`, Connect's typed clients, and protovalidate rules declared once.
- Every string or bytes field of the server API declares its `(privacy.v1.sensitivity)`: `CONTENT`, `SECRET`,
  `IDENTIFIER` or `NONE`; `check:sensitivity` fails on one that does not, and a level a build does not know counts as
  `SECRET`. A `SECRET` is a credential, never logged or printed. A protovalidate violation holds the value it tested,
  and its verdict reaches the client, so a `CONTENT` or `SECRET` field may only be required or bounded in size: the
  check fails every other rule on either, and every CEL or predefined rule that can read one, including one held in
  another message. Our plugin (below) writes, per service, the interface its handlers implement. Its requests are
  plain structs whose content and secret fields are `shared/sensitive` types, converted by the generated Connect
  handler before a handler runs, so no handler ever holds raw content or a credential as a string (§7.4). A method
  whose response holds content returns a plain struct as well, whose content fields are `shared/sensitive` types. The
  generated Connect handler converts it into the response after the handler returns, so no hand-written code holds a
  response with its content set.
- Our plugin refuses a method marked `NO_SIDE_EFFECTS` whose request holds, at any depth, a field that may not print
  (any level but `NONE`): Connect also serves such a method over GET, with the request in the URL, which proxy and
  access logs record. A read that carries one is marked `IDEMPOTENT`, which Connect serves over POST only.

**Core API (Go ↔ Swift/Kotlin, in process).** One plugin of our own (`tools/cmd/codegen`, about 1,500 lines of Go)
emits:
- the Go dispatcher;
- **idiomatic** Swift structs and enums;
- Kotlin data and sealed classes, with **closed** enums and Compose-stable types;
- the server's handler interfaces (above); the codecs those handlers install, which refuse a request that does not
  decode with one fixed error that never quotes it; each call's read limit, the most bytes its schema's bounds allow a
  request, in a generated limits file (`ReadBytesMax`) whose option the handlers install after every other; and the
  stored enum names (§8.2).

Swift and Kotlin code never sees `swift-protobuf` or `protobuf-kotlin-lite` runtime types. That avoids `UNRECOGNIZED`
enum cases and Java message classes in UI code. Neither runtime is linked at all: the plugin copies its own small
runtime into each app's output, with a protobuf wire codec (about 330 lines across both) for exactly the shapes it
accepts. Both ends come from one schema in one build, so the codec has no older peer to stay compatible with:
- the plugin refuses every shape the codec lacks (maps, `optional` on anything but a message or timestamp,
  repeated scalars, other well-known types);
- Swift and Kotlin tests decode bytes that Go's protobuf encoded.

A shape the schema comes to need is added with such a test. A codec defect found in use reopens the choice.

The generated Swift and Kotlin types print a field only when it declares `NONE` or holds no text, and the apps print
and log nothing else: a SwiftLint and a detekt rule refuse every print and log call. An app logger, once one is
needed, is the one file each rule exempts.

**Why protobuf, rather than keeping the ArkType generator or plain JSON:**
- The current generator is TypeScript, and TypeScript leaves the product.
- We need one IDL for three languages, plus a linter and a breaking-change checker that already exist.
- JSON stays the wire format wherever humans debug.

**Rules:**
- Generated code lives under `gen/` directories and is never edited.
- `mise run gen --check` fails on drift.
- **Schema changes land first, in their own commit**, with their generated code and only what a check needs for the
  new shape to stand, such as a new service mounted as unserved; parallel tracks rebase and regenerate, and never
  hand-merge `gen/`.

### 8.2 Database

- **Migrations** are plain numbered SQL files per database (`server/store/control/NNNN_*.sql`,
  `server/store/tenant/…`, `core/store/…`), embedded in the binaries.
- **Every schema starts from a fresh baseline.** Nothing has shipped, and staging data is discarded (D14).
- **sqlc** generates typed Go from the SQL queries. There are no hand-written row types. The one hand-written step
  between rows and the API is composition: an API message built from store rows, or rows from a request, once per
  message, in the package that owns its query (§8.4). The audit counts every other copy between generated types.
- **Enums in rows.** A row stores an enum case as its lower-case name without the enum's prefix. The plugin generates
  both halves of that one mapping: the CHECK fragment a migration copies, and, beside the enum's Go type, its stored
  names with `Scan` and `Value`, so sqlc's rows carry the enum and no store maps one by hand. An arch test compares
  each tagged CHECK and column with its enum.

### 8.3 Validate once

| Boundary | Validator | After it |
| --- | --- | --- |
| Network → server | `server/identity/session`'s `Gate`, on the headers before the body is read: a call to a method that needs a session carries a token, which only its digest's device row admits, and nothing else on it is checked; a refusal quotes nothing. Then the call's read limit: the most bytes its schema's bounds allow (`ReadBytesMax`), or the limit every service shares where a field is unbounded; a call admitted without a session always has its own. Then the generated codecs, which refuse a request that does not decode with one fixed error that never quotes it, and a Connect interceptor running protovalidate | Handlers get typed, valid messages and run as the session's `Caller` |
| Webhooks | One decoder per store, with signature verification | Typed events |
| Web push → server | The push relay (`server/push`), a route admitted without a session: the secret in its path, whose digest alone finds an endpoint; its body, read through `http.MaxBytesReader`, and the three headers web push encrypts with (`Content-Encoding`, `Crypto-Key`, `Encryption`), each bounded, copied unread into the doorbell and never written; no other header is read; a refusal quotes nothing, and the route is logged by its pattern, never its path | A doorbell owed to the endpoint's device, naming its linked account, carrying the push when its gateway takes it |
| FCM → server | `server/push/fcm`, FCM's one client, with the access tokens `server/google` gives: a send's status, whose 404, or a 400 whose error detail names the field `message.token` and nothing else of the answer, says the token reaches no install, while any other refusal fails the send for a retry; a refusal quotes nothing | A doorbell rung, or dropped as one no install takes |
| APNs → server | `server/push/apns`, APNs' one client, which signs its provider token (ES256) with the APNs key: a send's status, and for a refusal the `reason` of its JSON answer, when Apple documents it, and nothing else of it. A 410, or a 400 whose reason is `BadDeviceToken`, says the token reaches no install; a 400 whose reason is `DeviceTokenNotForTopic` says the token is another app's; a 403 whose reason is `ExpiredProviderToken` signs a new provider token for the next send; any other refusal fails the send for a retry. A refusal names its status and a reason Apple documents, and quotes nothing else | A doorbell rung, or dropped as one no install takes |
| Google token endpoint → server | `server/google`, the one source of a service account's access tokens: the endpoint's answer, refused whole unless it is a 200 of at most 64 KiB that decodes, holding an access token every byte of which is printable ASCII (0x21 to 0x7E) and a lifetime over a minute; a refusal names the status alone and quotes nothing | A token held until a minute before it ends, an hour at most |
| Identity providers → server | `server/identity/oidc`: the token's signature against its provider's published keys, then issuer, audience, expiry, issue time and nonce; a refusal quotes nothing | A verified identity; `SignIn` takes its nonce once |
| Identity providers → core | `core/session/oidc` checks that the web callback matches the attempt's redirect URI and state before accepting a code or reporting cancellation. It refuses the token endpoint's answer whole unless it is a complete 200 of bounded size that decodes and holds an `id_token`. A refusal names at most the HTTP status | The core exchanges an accepted code, sends the token to `SignIn` for verification and uses its `given_name` only to prefill About You |
| Environment → server | `server/config.Load`, once at boot, which names each variable that is unset or does not parse, never its value | One typed `Config`; no other code of ours reads the environment. The Go runtime and libraries read a few variables of their own (`GOTRACEBACK`, `GODEBUG`, crypto/x509's certificate files, proxies, the AWS SDK's own), which `server/config`'s doc lists, and the deploy sets none of them |
| Machine and build → server | `server/harden`'s `Process`, once at boot, before any file in the data directory is opened: on Linux, after dropping root, it fails the boot while any of the process's uids or gids is root's, or when the machine has swap; elsewhere it fails the boot when it runs as root. `server/alert`'s `Disk`, at each check: a file system that reports no blocks is an unreadable use, never 0%. `server/harden`'s `Trimmed`, which `server/sentry`'s `New` calls when reports are on: the binary's build information holds `-trimpath=true`, or no client reports and the server does not boot; a refusal quotes nothing | The server runs as `harden.User` on a machine with no swap, and no other code reads the process's ids or the machine's swap; the disk alert compares a whole percent; a report names each frame's file by its import path, never by where the build machine keeps it, and no other code reads the build information |
| Bucket → server | `server/replica`'s restore: it accepts only the keys `control.db` and `tenants/<id>.db`, whose id is not empty, holds no separator and gives back the same name through `store.TenantName`; any other key fails the boot | Files written only inside the data directory, which `store.Open` then opens as its own |
| OpenAI → server | `server/llm`, the only OpenAI client: each answer against the schema its request sent, refused whole if it breaks it; then each memory against the memory contract, and every ref an answer writes against the refs its call showed, dropping what fails with its reason; a refusal quotes nothing | Typed outputs that hold what passed, and what was dropped with its reason; `server/ingest` resolves their refs and trusts them |
| Source network → core | The upstream connector converts; the Matrix side maps bridgev2's calls into product rows | Store and queries trust them |
| Server → core | The generated Connect client (tolerant decode) | Trusted |
| OS push → core | `core/doorbell` decodes the doorbell from the OS payload and applies the schema's protovalidate rules. A refusal quotes nothing | The core uses the validated linked account reference, and gives the doorbell's push field alone, never the OS payload, to that account's network package, which makes its connector's `RawData` |
| Core ↔ UI (in process), `Start`'s config included | None: both sides use generated types | Trusted |
| Database → code | sqlc-typed rows | Trusted |
| Fixture files → tests | The test harness's own decoders (`tools/internal/scope` lists its packages), which only tests import | Tests get typed fixtures |
| Recording → replay | `core/replay`'s `ReadRecording`: the format's version and its listed types, then each line decoded into the protocol library's own type. A line that does not decode fails the whole recording, named by its number, quoting nothing. The review command also checks every value against what the scrubber's rules write. A recording is committed only with the security engineer's stamp for its bytes | The player, the review command and tests get the protocol library's typed events, and trust them. Outside `core/replay`, only tests and files of the `recorder` and `replay` builds import it, so no release build decodes a recording |

A Go analyzer forbids protovalidate calls, `json.Unmarshal` into product types and re-checks of generated invariants
outside the boundary packages, and reading the environment outside a `main` package. A meta-test proves the analyzer
is on, and the audit (§11.5) counts any regressions. A new boundary is decided on this table first: its row and its
`scope.Boundaries` entry land in their own commit, before the code that validates. An answer that only paces its own
client is no boundary: a status and a time to wait before the next call, read where the call is made and passed to
nothing else, as `server/sentry` reads Sentry's. An answer whose content the server stores, serves or acts on gets a
row, as FCM's and APNs' word that a device token is gone does. The data directory is no boundary: the server and its
restore wrote what it holds, so code trusts its files as it trusts their rows, and a file put there by hand is the
hand's to answer for.

### 8.4 Derived values have one owner

| Value | Owner | Everyone else |
| --- | --- | --- |
| Chat key, canonical ids, digests, `window_key` | `shared/` (Go), used by core and server | No other implementation, in any language |
| Display names (C122) | `core/store` (`person`) | The UI renders `ObserveChat`'s fields |
| Search tokenization (C105) | `shared/tokenizer` | — |
| Space search (fan-out, deadlines, candidates, rerank, coverage) | `server/search` | — |
| Timeline order, edits, pending sends, receipts, quotes | `core` | UIs apply diffs |
| Entitlement and Space authorization (reads and writes) | `server/authz` (one door) | — |
| Quota and usage presentation | `server`, returned computed in `GetState` | Core and UI display it |
| Limits | Go constants with a rationale, in the owning package; exposed to the UI through the core | No hand copies |
| What the code an analyzer sees names, where it lives, and what a variable is given | `tools/internal/names`, `tools/internal/scope`, `tools/internal/given` | No analyzer or audit metric derives one itself |

---

## 9. Testing

### 9.1 Tiers

| Tier | Proves | Lives in | Runs | Budget |
| --- | --- | --- | --- | --- |
| L0 static | Format, lint, compile, `buf lint`/`breaking`, gen drift, the audit | each toolchain | every commit | ≤ 10 s |
| L1 unit | Pure logic: view models, reducers, policy, lifecycle and animation state machines (fake time, §9.4), the cache's epoch rules | beside the one file it tests (`outbox_test.go` tests `outbox.go`) | every commit, cached | ≤ 60 s total |
| L2 protocol replay | Recorded, scrubbed network streams (WhatsApp, then each network) through the **real** connector, bridgev2, Matrix side and store, against golden read-model output | `core/flows/<flow>/`, through `core/api`; recordings in `core/networks/<network>/testdata/<case>/` | every commit touching core | ≤ 30 s |
| L3 snapshot + accessibility | Every preview × light/dark × default/largest text; platform accessibility audits | `ios/SnapshotTests`, `android/*/src/test` | Android per merge (JVM); iOS nightly and on demand (simulator) | ≤ 2 min / ≤ 5 min |
| L4 server integration | Handlers in process on real SQLite files (a template file copied per test), OpenAI from recorded cassettes, **race tests for every S06 trigger** and for multi-device uploads | `server/flows/<flow>/`, through the Connect API in process | every commit | ≤ 60 s |
| L5 system | `kill -9` mid-window; restore from replica plus the deletion log; 50k-message import; Space search at Company volume | `server/system/` | nightly, pre-release | ≤ 10 min |
| L6 device journeys | ≤ 8 per platform: link (replay account), import progress, open chat, send, ticks, reply, background→resume, process death, push. Also the core binding through gomobile's real glue: `Start`, then one subscribed value | `ios/UITests`, `android/journeys` (proposal 0053), `ios/Packages/CoreBinding/Tests`, `android/core-binding/src/androidTest` | nightly, pre-release; the binding tests also on demand, after a change to `core/api` or an adapter | ≤ 15 min |
| L7 live | Real-account smoke on the test number (D8), on the emulator primary; LLM evals on any prompt or model change, including prompt-injection cases | `evals/`, the owner's checklist | release, prompt change | owner-authorized |

**Budgets.**
- Per-commit `check`: ≤ 30 s typical.
- Merge gate: L0–L4 plus Android L3, ≤ 5 min. It runs the **whole** set, so no "affected" selector is needed.
- Nightly: ≤ 30 min.

**The gate takes a machine-wide lock**, so two gates never overload the Mac. Ready branches merge in **batches**, one
gate per batch, so the lock does not queue lanes for hours (the sibling's lesson, 07 F7). If the gate's p90 exceeds
5 min for a week, the steward speeds up or deletes tests. Selection is never narrowed and retries are never added.

### 9.2 Record and replay replaces the hand-written fake

1. **Recorder.** Each network package taps its protocol library *below* the upstream connector, recording each event as
   the library dispatched it, before the connector handles it. For Meta that is messagix's event stream. For WhatsApp it
   is mautrix-whatsapp's `connector.NewMC` hook, which the connector calls first for every whatsmeow event and after
   every Matrix event:
   - a whatsmeow handler of ours would run after the connector's, so it would see events the connector already changed
     in place, and none after the connector's handler fails;
   - only the recorder build sets the hook, and the tap never calls its client's `MSend` or `MSave`, which would send
     stats to WhatsApp or write account metadata.

   A debug-build tag writes type-tagged lines for every inbound event (messages, history chunks, receipts, app state,
   LID mappings) and for outbound results. Replay therefore runs the upstream connector, bridgev2 and our Matrix side,
   which is where the defects were. Recording runs on a Mac: `core/cmd/devclient`, built with the recorder tag, links
   to the test number as a companion and drives one case per run from commands, at human pace. The tap sits below the
   app's shell, so no app build records.
2. **Scrubber.**
   - **Never recorded:** session material. Cases that need secrets, such as poll votes and encrypted reactions, use
     synthetic keys re-encrypted at record time. Built so far (2026-11-22): edits, encrypted reactions and comments.
     Poll votes are not yet re-sealed: a vote holds hashes of the poll's option names, which no longer match once
     the options' text is scrubbed, so a vote, and an event's or a poll's edit, stays keyed bytes until a case
     records one.
   - **Replaced, never kept:** key material, media keys and hashes, direct paths and media URLs, `AppStateSyncKeyShare`
     key data and `messageSecret` become bytes of the same length, derived by a keyed hash under the recording's random
     key, which is never written. No real key or path survives, while the upstream connector still sees each field's
     presence, length and repeats, which choose its code paths (media ids, direct media, retries).
   - **Mapped:** JIDs, LIDs, numbers and push names go through a stable keyed hash, consistently inside text mentions,
     `quotedMessage` copies and edit targets. Text becomes same-length filler in the same script. Media becomes
     same-type placeholders; inline thumbnails stay keyed bytes until a case needs a valid placeholder image. Timestamps
     become relative.
   - **Untouched:** structure and field presence.
   - **Per network.** `core/replay`'s machinery (keyed mapping, digit permutation, stamps, review, the recording
     format) names no network. Each network package gives it the types to read and the ids to map, from a file only
     the recorder build and tests compile (chief architect, 2026-12-08).
   - **Tested.** The scrubber is privacy-critical tooling: tests of its own prove no key material or original
     identifier survives. A diff summary is reviewed before anything is committed.
3. **Seed cases:**
   - pairing and a chunked history with a lost chunk that is re-requested;
   - a message sent from the phone with a LID sender;
   - an app send with an ack and no echo;
   - delivered, read and read-self receipts;
   - a reply stored under the other id;
   - edits, revokes, reactions;
   - pin, archive, mute;
   - a group with many members, the largest the test number can join, with larger shapes synthesized from it.
4. **Player.** The Noise-level fake serves a recording on its socket as WhatsApp would: each event pushed as its stanza,
   encrypted as its sender under the fake's own keys, and each call the connector makes (a history blob, a send's ack
   and result) answered from the recording. A bare whatsmeow client over it dispatches exactly the recorded events.
   `-update` rewrites goldens, and the golden diff is the review artefact. **Every upstream bump re-runs the
   replays.** An Instagram canary joins the seed cases as soon as a test account exists (D6).
5. **Protocol tests** run on the same fake: pairing, keepalive, half-open sockets ("stop reading for 60 s"), reconnect
   and offline sync.
6. **Device journeys** link a replay account in an app build with the `replay` tag, so UI flows run the real mapping;
   no release build sets it or `recorder`. `fakeconnector` is deleted.
7. **Accounts (D8).**
   - The test number's WhatsApp primary runs on a dedicated Android emulator (`telephone-wa-primary`). Our apps link to
     it as companion devices, on another emulator or on the iOS Simulator, so two-device e2e runs on one Mac.
   - WhatsApp allows four companions per primary. The dev client, the Android app, the iOS app and the recorder share
     them.
   - The primary must come online at least every 14 days, or its companions are logged out.
   - Messages from another person are needed for some cases. The owner sends them from their own phone during a
     scheduled recording session, or a second test number is added when the cases need it.
   - The owner's own account appears only in the owner's walkthroughs (G4, G5).

### 9.3 UI verification

- **Snapshots, not assertions.** Snapshot tests are generated from previews: Roborazzi on the JVM, at the API level
  the app targets, swift-snapshot-testing on iOS. **No test asserts a padding, colour or dp value.**
- **Accessibility audits** (`performAccessibilityAudit()`, ATF) run at default and largest text and catch clipping,
  contrast and small targets.
- **Motion and resume** are state machines tested at L1 with fake time (§9.4). Real transitions are covered at L6,
  including `ActivityScenario.recreate()` and process death.
- **Jank.** A timeline jank harness (XCTest scroll metrics, Macrobenchmark `FrameTimingMetric`) replaces frame-by-frame
  review.
- **The art director** (C142) reviews only images whose pixels changed, per flow (D12).

### 9.4 Rules

- **One template per kind**, in the `add-test` recipe:
  - a Go table test with `t.Parallel()`;
  - Swift Testing `@Test`;
  - JUnit 5 with `runTest` and Turbine;
  - a journey that finds controls by accessibility label and role.
- **Fake time: one per language, and no clock type in Go.** Behaviour that waits belongs in the core.
  - Go product code calls `time` directly. A test that needs time runs in `testing/synctest`, whose clock moves only
    when every goroutine in the bubble waits. That reaches upstream's timers too (whatsmeow, bridgev2), which a clock
    type of ours could not, so a second Go clock is never added.
  - Kotlin code waits with `delay` on coroutine dispatchers that its test replaces with `runTest`'s, so time is
    virtual.
  - Swift has no bubble, so the rare Swift code that waits takes the standard library's `Clock`, and its test passes
    a test clock.
- **New features and bugs.** A new feature arrives with L1 tests and previews. A bug arrives with a failing replay or
  L1 test first.
- **Tooling tests: what is allowed.** Allowed: tests of our analyzers (inline-marked expectations), the codegen plugin,
  the scrubber, the audit tool, and one staleness test per generator.
- **Tooling tests: what is forbidden:** tests of test runners, shell scripts, deploy wizards and linters' built-in
  rules.
- **Also forbidden:**
  - retries;
  - sleeps (lint);
  - reading source or docs;
  - hand-written protocol payloads;
  - tests that pin internal shapes;
  - a test hook in product code, or an interface that only a test's fake needs. A hook steers the product or lets a
    test see inside it; a read that a resource's owner makes of the real resource is none, even when only the restore
    drill calls it, since a second client of that resource in `tools/` would be the copy;
  - review or task ids in test titles.
- **Flaky tests** are fixed or deleted within a day. `tools/quarantine.json`, with owner and date, is the only escape.

---

## 10. Tooling

### 10.1 Toolchain

| Language | Format and lint | Test | Build |
| --- | --- | --- | --- |
| Go 1.27 | `gofmt`, `go vet`, golangci-lint (staticcheck, errcheck, exhaustive, forbidigo, depguard) plus our analyzers | `go test` (cached; `-race` nightly) | `go build`, `gomobile bind` |
| Swift 6 (strict concurrency) | `swift format`, SwiftLint (stock rules plus literal bans in feature modules) | Swift Testing, XCTest/XCUITest, swift-snapshot-testing | XcodeGen + `xcodebuild` |
| Kotlin 2 | ktlint, detekt, Android Lint, Konsist (architecture and naming) | JUnit 5, Turbine, Roborazzi/Paparazzi, Compose UI tests | Gradle with build and configuration cache |
| Schema | `buf lint`, `buf breaking` | — | `buf generate`, sqlc, our plugin |

### 10.2 One task runner

`mise.toml` pins every tool version and defines every task. The exception is a tool our code compiles against: it is
pinned once, beside that code's other dependencies, and runs from that pin (gomobile in `core/go.mod`, detekt and
Konsist in `android/gradle/libs.versions.toml`). **Tasks are one-liners.** Any logic (the machine lock, the audit, the
recorder) is a tested Go tool in `tools/`, never shell inside `mise`.

| Task | Contents | Budget |
| --- | --- | --- |
| `mise run gen` | buf, sqlc, tokens, routes (`--check` for drift) | seconds |
| `mise run check` | L0 on changed files; L1, L2 and L4 for touched modules (caches do the selection) | ≤ 30 s |
| `mise run gate` | Machine lock, rebased tree: L0–L4 plus Android L3 | ≤ 5 min |
| `mise run nightly` | iOS L3, L5, L6, `-race` | ≤ 30 min |
| `mise run audit` | The shrink-only audit (§11.5) | seconds |
| `mise run dev:server`, `dev:ios`, `dev:android` | Local server with seeded SQLite; app builds against it | — |
| `mise run record`, `mise run eval` | Fixture recording (test accounts); LLM evals | — |

Every task follows the sibling's CLI contract: `--dry-run`, `--verbose` and `--yes`, and no prompt without a TTY.

**Deleted:**
- `scripts/`: the guard, test runners, the affected selector, `tc`, the deploy wizard, the mvcc spike;
- `tooling/eslint`, `eslint-suppressions.json`, `tooling/legacy-files.json`, `knip.jsonc`;
- the Bun workspace.

### 10.3 The rule ladder

**Rules climb from prose to a check to a type.** A rule that matters gets a specific check:
- a Go analyzer;
- a Konsist or detekt rule;
- a SwiftLint rule;
- an arch test;
- a repository check: a `tools/` command that `mise run check` runs over every file git lists, tracked or new.

Each check has a test whose expected findings are marked inline. Prefer AST-, type- or arch-based checks. A regex rule
is allowed only for literal bans where no AST tool exists (SwiftLint's custom rules, the task-id ban), each with a
marked test.

**A new rule lands with its retroactive fix**, the sibling's "promoted patterns apply retroactively". Only a fix over
~300 lines gets a shrink-only baseline (`tools/baselines/<rule>.txt`), where a stale entry fails.

**Meta-tests and changes.** A meta-test per language fails if a rule file exists but is not switched on. Lint
configuration changes only through a proposal (§11.6), never to get past a failure. A planned ticket whose goal is a
rule and that has a blocking reviewer is that rule's proposal, as is a blocking review that asks for one; each such
rule lands with its marked case, and its commit body names the goal or review it serves. Closing another route to what
a rule already forbids is not a change: it lands with its marked case, and the commit body names the rule it serves.
Writing a repeated message once, by anchor, changes no rule either.

### 10.4 CI

The locked local `mise run gate` is CI until a private push is authorized (D11). The same task then runs unchanged in
GitHub Actions.

---

## 11. Agent operating model

### 11.1 What changes

| Today | v3 |
| --- | --- |
| "The card is your approved scope"; "smallest change"; file allowlists | The **flow** is the unit. Tasks state a user-visible outcome and an end-to-end acceptance ("behaves as WhatsApp does when …"). Parallel work splits by area (server, core, iOS, Android), never by file allowlist |
| Bans (AP-01…AP-24) with incident stories | Positive recipes and reference modules; rules as lint, arch tests and types; a shrink-only audit |
| 6–30k words to read before a change | `agents.md` (≤ 60 lines) + one recipe (≤ 60 lines) + its reference module |
| A blocker is the only off-ramp | A **proposal** is the off-ramp; preparatory refactors are expected |
| 114 slice cards on one chat | Flow owners with parity checklists, judged end to end on real platforms |
| Owner answers to agent option lists become invariants | Typed decisions: product (owner), engineering (revisable with evidence), process, authorization |
| A ledger, plans 000–064, superseded text in place, procedure in auto-memory notes | Tickets one file each in `plan/tickets/`, through `mise run t` (proposal 0017), current-only `decisions.md`, commit bodies, history in git; memory holds owner preferences only |

### 11.2 `agents.md` (draft; replaces the current file and `docs/agents/*`)

```markdown
# telephone.computer — how to change this repo

A messenger with source-app parity (WhatsApp, Instagram, Messenger, then any network mautrix bridges), plus AI
memories and Space-shared reply suggestions. iOS (SwiftUI) and Android (Compose) apps over one Go core; one Go server.
Read docs/manifesto.md first: why we work this way. Spec: docs/product.md. How it is built: docs/architecture.md.
What is happening now, and who owns what: `mise run t`, docs/plan.md and docs/team.md.

## Where truth lives
- Types for every boundary: `schema/` (protobuf). Run `mise run gen`. Never hand-copy a type, enum, route or limit.
  Schema changes land first, in their own commit.
- Database: `*/store/*/NNNN_*.sql` + sqlc. Never hand-write a row type.
- Behaviour: the Go core. Apps only draw and call the core. The server owns Spaces, billing, memories.
- Networks: mautrix bridgev2 only, used as designed. An upstream bug is fixed upstream (`upstream-patch` recipe).

## Every change
1. Find the recipe for your kind of change in `.claude/skills/` and open the reference module it names.
   Copy the reference's shape, not whatever file is nearby.
2. If the recipe does not fit, or you need something that exists elsewhere: refactor first (rule of two),
   or write a proposal in docs/proposals/. Never work around the path.
3. Validate only at boundaries (generated decoders, the Matrix side, webhooks). Inside, trust the types.
4. Tests: per the `add-test` recipe. A bug fix starts with a failing test (a replay for protocol bugs).
5. `mise run check` before each commit; `mise run gate` before merging. Never retry, skip or loosen a check.
6. Commit subject: a behaviour sentence in sentence case. Body: Why / Change / Evidence.

## Rule of two
The second place that needs a thing promotes it to its owner in a preparatory commit, then uses it.
Preparatory refactors up to ~300 changed lines need no approval; card in-flight ones as tickets.
Larger ones: a proposal, decided in-session. A changed reference converts every existing site in the same effort.

## Product invariants (docs/product.md has the rest)
- Source sessions, keys and raw history stay on the phone. Raw content reaches the server only inside one
  request's memory, in `sensitive` types, and goes on only to OpenAI. Never to disk, logs or analytics.
- Each user's memories live in their own database file. Every Space read or write goes through `authz`.
- Memories are immutable and cited; a source delete invalidates only memories citing it.
- The chat behaves exactly like the source app; WhatsApp on iOS is the reference where the spec is silent.

## Owner only
Spending, publishing or pushing, accounts and store consoles, deleting the owner's data, product behaviour.
Ask in one line and keep working on everything else.
```

### 11.3 Recipes (skills)

Recipes live in `.claude/skills/<name>/SKILL.md`, in the repo, so a recipe changes in the same commit as its reference.
`.agents/skills` becomes a symlink for other tools. Each is at most 60 lines: when to use, steps, the reference
module's paths, done checks, and the anti-patterns specific to that kind. **A test fails if any path or symbol a recipe
names no longer exists.**

| Recipe | Reference module (written in Phases 2–3) |
| --- | --- |
| `add-server-method` | `ChatService.Remember` (content-bearing, single-flight) and `SpaceService.Create` (control-only, idempotent) |
| `add-table-or-migration` | The tenant `memories` migration |
| `add-core-query` | `ObserveTimeline` (snapshot plus diffs) |
| `add-core-command` | `Send` (outbox, outcome type) |
| `add-network` | The WhatsApp network package: connector, config golden, probe, recorder tap, replay cases |
| `add-network-mapping` | Pins and archives through `TagRoom`, from a recorded fixture |
| `upstream-patch` | The history-loop fix: replay case, patch, upstream PR text, removal when merged |
| `add-screen` (an iOS and Android pair) | Chats (list), Conversation (composer flow), Link a network (multi-step) |
| `add-design-component` | Bubble |
| `add-test` | One template per tier (§9.4) |
| `add-tool-test` | An analyzer's marked test (`nosleep`) and an arch test (`tools/lint/migrations`) |
| `change-prompt-or-model` | An extraction prompt revision with evals |
| `add-lint-rule` | The `sensitive` analyzer |
| `refactor-proposal` | A template: the duplicate or friction (`path:line`), its owner, the steps, the audit delta |
| `start-conformance-review` | The delivery lead's side of the reviewer prompt: the input files and the prompt itself |
| `review-conformance` | The reviewer prompt (§11.5) |
| `deploy-and-operate` | Staging deploy, restore drill, secrets |

**No feature scaffolders.** The sibling shows that a role table, reference modules and lint are cheaper to keep correct
than templates, and codegen covers the types. If the audit shows agents diverging twice on one shape, a generator
becomes a proposal.

### 11.4 Reference modules first

Phases 2 and 3 build one module per shape before any second instance exists. The flow owner and the owner review it.
Later tasks cite the recipe, never "the nearest file".

**Changing a reference** takes a proposal, and its conversion of every existing site happens in the same effort (the
sibling's "promoted patterns apply retroactively"). A misfit an agent hits mid-task is not a licence to edit the
reference silently: it is the trigger for that proposal.

### 11.5 Review, audit and coherence

- **The audit** (`tools/cmd/audit`, a tested Go tool, run in the gate) counts:
  - literals of generated enums, routes and limits outside `gen/`;
  - validation calls outside boundary packages;
  - hand mappers between generated types, other than §8.2's compositions;
  - re-implementations of a value §8.4 gives an owner, anywhere but in that owner's package, `shared/` included;
  - catch-alls;
  - test helpers outside the harness.

  Each metric has a shrink-only baseline, and a stale entry fails. It is the mechanical duplicate detector that
  reviewers, being language models, are not.
- **The conformance reviewer** (`.claude/agents/conformance-reviewer.md`) runs on each high-risk branch before it
  merges and as a weekly sweep of merged work ([proposal 0021](../proposals/0021-lean-execution.md); it ran **per
  merge** until 2026-11-20). It gets the diff, the
  recipe and `mise run audit --diff`, never the author's summary, and answers:
  1. Did the change follow the recipe and its reference?
  2. Did it add a second implementation of anything?
  3. Did it validate or guard outside a boundary?
  4. Did it hand-write a type, enum, route, limit or row?
  5. Did it add a test style or harness?
  6. Is it well made: names that say what code does, files that hold what their names say, comments that say why,
     tests where they belong (item S, [proposal 0029](../proposals/0029-names-and-layout-decide-where-code-goes.md))?

  Items 2–4 block in product code; item S blocks everywhere. The rest become proposals.
- **The team.** Standing roles, each owning a domain and its artefacts, are defined in `.claude/agents/` and listed in
  `docs/team.md`. Sessions do not persist, so a role's continuity is its definition plus the artefacts it owns, never a
  diary.
- **Flow owners.**
  - Each flow has one owning role in `docs/team.md`. The flows are chat; first run and linking; Spaces and billing;
    memories and suggestions; settings and notifications; and each network's parity.
  - Its lasting artefact is the flow's **parity checklist**: requirement ids (CH, HI, SU, …) with real-device evidence
    links.
  - The flow owner judges the flow end to end against the reference app, with the art director, before the owner sees
    it.
- **The steward pass** runs **weekly**, and at each gate, led by the chief architect. It reads the audit's trend, the
  open proposals and the churn hotspots, and schedules refactors as ordinary tickets.

### 11.6 Decisions and proposals

**`docs/decisions.md` keeps current rows only.** Each row is one sentence with a **kind** tag:
- **product**: owner-locked;
- **engineering**: revisable through a proposal with evidence; the owner is told, not asked, unless it costs money;
- **process**;
- **authorization**: spend, accounts, publication.

The 151 existing rows are classified once (01 §3.2 is the draft), and **the owner ratifies the kinds**, so "told, not
asked" can never quietly reverse an owner's choice. Superseded rows are deleted; git keeps them, with ids kept stable.

**When agents bring options to the owner**, each option states what it adds, what it deletes, and what undoing it
would cost.

**Proposals** live in `docs/proposals/NNNN-slug.md`. They are how engineering changes are made: decided
in-session, deleted once landed.

### 11.7 Docs and memory

| Keep | Size limit | Replaces |
| --- | --- | --- |
| `agents.md` | 60 lines | `agents.md`, `docs/agents/*`, the plan064 protocol |
| `docs/product.md` | ~5k words, by flow | `docs/requirements/*`, ui.md (the rules that matter become lint) |
| `docs/architecture.md` | 2.5k words | target.md, anti-patterns.md, ui-library.md; this RFC condensed after approval |
| `docs/decisions.md` | ≤ 60 live rows, typed | 151 rows with supersession chains |
| `docs/manifesto.md` | one page | the intent the bans and incident stories tried to carry |
| `docs/team.md` | 2 pages | flow owners per milestone |
| `docs/plan.md` | how to use the tickets, the standing duties and the sprints; each ticket is a file in `plan/tickets/` (≤ 12 lines, no file lists), changed by `mise run t`, and a done ticket is closed with its commit (proposal 0017) | plan064 (61k words), the ledger (98.5k), `ui-library-ledger` |
| `docs/research/` | dated, as today | — |

- **History** goes to the git tag `archive/2026-11`, then out of the tree. v1's code is on the branch
  `archive/react-native-stack` (proposal 0059).
- **Task ids** (`P3-08`, `UL-71`, `AD5-9`) are banned from code and test titles. Decision ids are allowed only where
  code enforces that product rule.
- **"Record …" commits end.** The commit body is the record.
- **Auto-memory is rewritten in Phase 0 to owner preferences only.** Notes that encode the old loop are archived:
  plan064 execution, the art-director rounds, capture-emulator procedure, rapid AD checks, merge scripts. Procedure
  lives in recipes, reviewed in-repo.

### 11.8 Evidence

**Every gate includes a run on the real platform**, with the real database engine:

| Gate | Real platform |
| --- | --- |
| G1 | Fly staging-v3 and the test number, through the dev client |
| G2a | Replays recorded from the test number, then a live smoke on it |
| G3 | The Simulator and an emulator, with the timeline under load |
| G4, G5 | The owner's iPhone with their own account, and the emulator and Simulator with the test number |
| G2b | The owner's iPhone, with the Apple account |

A fake proves only what was captured from the real thing. Before telling the owner something is ready, the flow owner
has run it with the test account on the real platform. The owner's walkthrough then uses the owner's own account.

---

## 12. Repository layout (target)

```text
agents.md                 ≤ 60 lines
mise.toml                 tools + one-line tasks
go.work                   core, server, shared, tools, evals
schema/                   protobuf (api, core, routes), design tokens; buf.yaml, buf.gen.yaml
shared/                   Go: generated server-API types, searchtext, chat key, digests, sensitive types, limits
core/                     Go: the on-device core (§5.2); one package per core API service; flows/<flow>/ (behaviour
                          tests); harness/<stand-in>/ (test support). Layout and names: [proposal 0029](../proposals/0029-names-and-layout-decide-where-code-goes.md)
server/                   Go: cmd/server, api/, ingest/, llm/ (+ prompts/*.md), authz/, spaces/, billing/, push/,
                          store/{control,tenant}/ (SQL + sqlc), system/ (L5), flows/<flow>/, harness/<stand-in>/
ios/                      §6.2
android/                  §6.2
evals/                    Go module: datasets, graders and the runner (`mise run eval`); it imports server and shared,
                          and nothing imports it, so like tools it never ships
tools/                    Go analyzers, the SwiftLint rules' fixture test, baselines, audit, codegen plugin, gate lock,
                          quarantine.json (the recorder and scrubber live in core/replay)
third_party/patches/      carried upstream patches, each with its upstream PR link
third_party/gen/          each patched module: upstream plus its patches, generated (§5.3)
docs/                     manifesto.md, team.md, product.md, architecture.md, decisions.md, plan.md, proposals/,
                          research/
plan/tickets/             one file per ticket and owner step, open or closed; `mise run t` reads and writes them
.claude/skills/           recipes;  .claude/agents/ the team's role definitions, including the conformance reviewer
```

**Nothing built or stored is committed.** `check:binaries` refuses, in any file git lists and whatever its name,
compiled code, archives, and a SQLite database or write-ahead log, which holds what a device or the server stored (T8);
`tools/cmd/binaries.Formats` lists the formats. Build output goes under the ignored `.build/`; a file the repository
must hold comes by its own proposal into `tools/cmd/binaries.Allowed`, which starts empty.

---

## 13. Migration plan

There are no production users and staging data is pilot data, so this is a **clean rewrite in parallel**, not a
strangler. A strangler would keep alive the Turso tenant DBs, the job table and the worker protocol, which are the
failure sources.
- The v0.x build stays installed on the owner's iPhone, taking no more changes (proposal 0059), until the new iOS app
  passes G4 on a side-by-side bundle id.
- At cutover the owner's phone **pairs WhatsApp again**: a fresh `core.sqlite` gets its history from WhatsApp at
  pairing.

Progress is judged by **gate exit criteria, not weeks**. The binding constraint is the real-platform gates and
walkthroughs, not code volume. As an indication only, expect about two months of agent execution to G5.

**Phase 0: decide and subtract.**
- **The owner, day 1:** sign the test number into WhatsApp on the dedicated Android emulator (D8). The decisions are
  locked (§16), and the Apple Developer Program waits for the end (D7).
- **The freeze.** No feature work on the RN app or the TS server.
- **Subtract:**
  - tag `archive/2026-11`;
  - remove from the tree plans 000–064, the ledger, `ui-library-ledger`, `.agents/skills` and superseded requirement
    text.
- **Write:**
  - `docs/product.md`, from the consolidated spec;
  - a typed, current-only `docs/decisions.md`, with the kinds for the owner to ratify;
  - `docs/plan.md`, with these phases and flow owners;
  - the new `agents.md`.
- **Rewrite auto-memory** to owner preferences only.

**Phase 1: foundations.** Split across the tracks, so no single week holds it all.
- **Shared:**
  - the skeleton (§12), `mise.toml`, `schema/` with buf, sqlc and the plugin;
  - the core protos needed for track U's fake diff stream;
  - lint packs with meta-tests, the audit, and harness pieces (clock, strict HTTP stub, SQLite template files).
- **Track S:** `staging-v3` with its volume and bucket, and a **restore drill**: 5,000 synthetic tenant files
  replicated, destroyed, restored and timed, plus the deletion log re-applied.
- **Track C:** the recorder and scrubber, built into the *current* core. Record the seed cases (§9.2) from the test
  number with today's build.
- **Track N:** on today's Android build, a content-free counter of doorbells that showed no notification, by reason
  (§5.8).

**Phase 2: tracks in parallel.**

| Track | Scope | Exit criteria |
| --- | --- | --- |
| **S: server** | Auth (including the dev provider), devices, state, `UploadWindow` with the ported pipeline, the processed set, memories browse/search/by-sources, deletes, Remember this. Then Spaces and `authz`, Space search, the suggestion cache with epochs, Ask, billing, the push relay, erasure | **G1:** a real WhatsApp message on a test number, received by the new core through `core/cmd/devclient`, becomes a memory on staging-v3. The memory is visible through `MemoryService`, with no shims in the RN app. Also: L4 race tests pass for the window path: two devices uploading one chat, duplicates, and deletes in the lane. The suggestion cache's S06 race tests come with the cache, before G4 |
| **C: core** | `core.sqlite`; the Matrix side; the WhatsApp network package with history uncapped; outgoing commands through `QueueMatrixEvent`; generic link steps; per-chat capabilities; observed queries with diffs; lifecycle; the generated server client; the upload queue; the replay suite; the history-loop fix upstream | **G2a:** the replay suite shows every walkthrough defect fixed, pins and archives kept, no history cap, lost chunks re-requested, and the resume probe reconnecting a half-open socket. Lint shows no `DangerousInternals`, upstream-table SQL or protocol client outside `networks/` |
| **N: notifications without the Apple account** | The wrong-doorbell rate measured on Android; the core's doorbell `Wake` on Android and in the dev client; the extension target built; its memory measured with a desktop harness | A number for the owner's entitlement decision, and a `Wake` path proven on Android. **G2b moves to Phase 4**, after the Apple Developer Program (D7) |
| **U: UI spikes** (iOS first) | The timeline against a fake diff stream: 10,000 mixed rows, prepends, inserts, sends, keyboard, reply sheet. Tokens and the ~20 components with previews | **G3:** no frame where a visible row moves without an animation; jank within the platform budget; the iOS list implementation chosen. Then a **re-plan checkpoint** (D1 is locked; G3 chooses how, not whether) |

**Phase 3: the iOS vertical slice, then Android.**
- **The slice:** sign-in → Chats → Conversation (send, reply, react, ticks, quotes) → inline suggestions and the memory
  sparkle, on staging-v3, side by side with v0.x.
- **References.** The reference modules and recipes are written *from* this slice (§11.4).
- **G4:** the owner walks through on their own account on the iPhone, against the parity checklist's CH-1…CH-8, CH-12
  and CH-13 rows (CH-9…CH-11 are G5).
- **Android** is built in the same slice, on the same core API, and passes the same checklist (owner, 2026-12-09); only platform machinery runs iOS first.

**Phase 4: the remaining flows, by flow owner.**
- The flows: first run and linking (pairing code, Live Activity, PiP); Spaces and billing (store sandboxes, an owner
  step); memories and search; settings and devices; notifications (Android at once).
- **The Apple account, at the end of the cycle (D7).** Once everything else passes on Android, the Simulator and the
  owner's iPhone, the owner buys the Apple Developer Program. Then come:
  - **G2b** on the owner's iPhone (§5.8);
  - the APNs sender;
  - Sign in with Apple;
  - the App Store sandbox.
- **G5:** the release-candidate checklist from `docs/product.md`, every row traced in the appendix, run on real
  accounts.

**Phase 5: cutover and deletion.**
- Ship on the existing bundle ids, with keychain service names kept. Users pair again.
- Retire staging v2 (Fly apps, Turso databases) with the owner's go-ahead.
- v1 (`packages/`, `tests/`, `scripts/`, `tooling/`, `patches/`, the Bun workspace and the TS configs) left the tree
  before cutover, since nothing shipped it (proposal 0059). It is read from the branch `archive/react-native-stack`.

**Phase 6: Instagram and Messenger to first-class parity, then more networks** (after WhatsApp v1, D6).
- They run on the same Matrix side, link steps, capabilities and UI from day one, and their replay canaries run from
  Phase 2. This phase brings them to the same parity checklist, judged against each source app.
- Distribution waits on the licence route (D9).
- Every further bridgev2 network is an `add-network` ticket.

**On today's tree**, skip the TypeScript-side speed-ups, because that work is deleted within weeks. Do only the Go core
deletions that carry over: the dead history-request machinery, the dead tables, the dead bridge methods.

---

## 14. Risks

| # | Risk | Likelihood / impact | Mitigation |
| --- | --- | --- | --- |
| R1 | iOS background notifications are infeasible: NSE memory, no filtering entitlement, connection ownership, lock kills | Medium / high | The owner accepts finding out late (D7). Track N proves everything possible without the account: the shared `Wake` path, the memory harness, and the wrong-doorbell rate measured on Android. G2b runs first once the account exists. Fallback is `BGAppRefreshTask` catch-up plus honest copy; the product decision goes to the owner |
| R2 | A network bans unofficial companions | Medium / high | The C130 policy at the Matrix side's one door; the test number for automation; never the owner's account in tests |
| R3 | Upstream churn (whatsmeow, bridgev2, connectors) | Medium / medium | Pinned versions; replays on every bump; the changelog read per bump; live smoke on the test number. mautrix and Beeper carry the protocol fixes |
| R3b | bridgev2's server-bridge assumptions leak again: echo semantics, room-creation timing, history loops | Medium / medium | The Matrix side implements the interface as designed, with a replay case for each assumption. Upstream defects are fixed upstream. Lint forbids the old workarounds |
| R4 | Single-host loss, volume corruption, a restore bringing back deleted accounts or removed access | Low / high | The bucket as the only backup, copied every 10 s and 60 s; acknowledgements and access removals only once the bucket holds them; every boot re-applying the deletion log; a restore drill per gate; alerting (§7.10). Accepted: losing the host and the bucket together, or a bad change the bucket has copied, loses the server's data. Memories come back as devices upload their history again; accounts, Spaces and subscriptions are set up again |
| R5 | Two UI codebases drift apart | Medium / medium | All logic in the core; one token source; one route table; one parity checklist per flow; one session builds each screen on both apps (owner, 2026-12-09) |
| R6 | The SwiftUI timeline cannot meet "no jumps" | Medium / medium | The spike decides (G3); `UICollectionView` is the planned path |
| R7 | GPL/AGPL licensing conflicts with store distribution | Medium / high (legal) | The owner settles the route before any external build (D9); internal builds are not blocked. Beeper distributes the same family, which is the benchmark |
| R8 | Second-system effect: the rewrite grows features | Medium / high | Scope is `docs/product.md` only; gate exit criteria; no new product behaviour during the rewrite; delete as soon as replaced |
| R9 | LLM latency exceeds client or proxy limits | Medium / medium | Accept-then-process for windows; detached, single-flight execution; explicit client deadlines; Fly proxy limits verified in Phase 1 |
| R10 | Space search slows at Company volume | Medium / medium | Candidates plus exact rerank; L5 at Company volume; an ANN index only on a measured miss |
| R11 | Agents regress to local patches under pressure | Medium / medium | The audit ratchet, the per-merge conformance reviewer, flow ownership, the weekly steward pass |
| R12 | Prompt injection steers shared suggestions | Medium / low | Memories quoted as data; suggestions never send; injection cases in evals; visible provenance |
| R13 | A restart drops accepted, unprocessed windows | High / low | By design: the device holds them until the receipt and re-uploads; the single-flight map plus receipts make it idempotent |

---

## 15. Alternatives considered

- **Fix staging bug by bug.** Rejected. The failure classes are structural: after `device_absent` come head-of-line
  blocking on 8 VMs and hosted-database throughput (02 F6, F4.6).
- **Keep Turso, drop the VMs.** Rejected. It keeps the dialect gap, token minting, network round trips and the
  cross-database outbox.
- **Postgres with RLS now.** The right choice if HA outranks physical separation. Deferred to D3.
- **A durable queue (NATS, SQS).** Rejected. The device already holds a durable copy of every window, so the server
  needs only a RAM buffer.
- **Keep the upload lock (02's choice) or a per-chat range (this RFC's first draft).** Rejected. The lock is a lease
  that needs fences. A range drops late messages. The processed set is exact.
- **Keep the change feed (02's choice).** Rejected for v1. Versioned snapshots are smaller at ≤ 100 members (§7.8).
- **Keep an interactive WebSocket for suggestion misses and Ask (02's choice).** Rejected. Context bundles, plus a
  second request if needed, cover it with no socket. Evals decide.
- **JSON with a generator from Go types (02, 04).** Viable. Protobuf was chosen for a single IDL across three
  languages, with `buf breaking` and protovalidate. Our plugin keeps the UI types idiomatic.
- **whatsmeow directly, behind our own connector interface** (this RFC's revision 2). Rejected by the owner (D4), and the
  evidence agrees.
  - Seven of the eight walkthrough defects were on our side of the bridgev2 seam (§1.2).
  - We would own the mapping of every WhatsApp feature, mautrix-whatsapp's 13k lines, and write a new connector for
    every network.
  - The owner wants one layer and one target for every network mautrix supports.
- **A fork of mautrix-whatsapp.** Rejected. A carried patch with an upstream pull request keeps us on upstream's fixes.
- **Rust and UniFFI for the core.** Rejected: the mautrix stack is Go.
- **The UI reading SQLite directly.** Rejected: two SQLite copies in one process, schema coupling, merge logic written
  twice.
- **More rules or a bigger anti-pattern list.** Rejected. Both repositories show that prose does not hold.
- **Plan B: keep React Native**, on record as the alternative that was weighed (D1 chose native). It would have kept
  §5 and §7 unchanged, since they are UI-independent, and restructured the app (03 §3.2):
  - core-owned observed queries replace TanStack for native data;
  - a native timeline view;
  - one lifecycle owner;
  - no JS text passes;
  - no JS read model.

  About 60% of the cost, with a residual hybrid feel.

---

## 16. Decisions (locked 2026-11-02)

The owner reviewed this RFC on 2026-11-02: four decisions changed by the owner's direction (D4, D6, D7, D8), and "the
default decisions for the rest". Each row is locked. A change needs a proposal (§11.6), or the owner's word for product
and spend.

**2026-11-03:** §5.5, §6.3, §6.4, §7.6, §7.7, §7.8, §7.9 and Appendix A changed to follow the owner's answers on new
chat (CH-14), join requests (SP-5), billing roles (SP-6) and the history ring (HI-5), recorded in `docs/product.md`.
The same day §8.1 (the core API's own wire codec, the server's handler request types), §8.2 (stored enum names), §9.2
(where the WhatsApp recorder taps) and §11.5 (the re-implementation metric's scope) took the chief architect's
engineering decisions on the conformance reviews' proposals.

**2026-11-04:** §5.2 and §9.2 name one recording path, the chief architect's decision on V1-14's review: a Mac
companion built with the recorder tag, which in v3 is `core/cmd/devclient`. §8.1 and §8.3 add the generated codecs
that refuse an undecodable request with a fixed error, the server boundary's first gate (V1-11's review). The same
day, on the chief architect's decisions: §5.2, §5.5 and §5.6 take V1-22's transport. Answers reach a sink, since
gomobile passes an empty answer as nil and Swift throws on it, and no app thread waits on the core; whoever keeps
gomobile's bytes copies them, and the platform adapter awaits each lifecycle call before the next. §8.1 adds the
plugin's refusal of a `NO_SIDE_EFFECTS` method whose request holds content or an identifier (its security review).
§9.1, §9.3 and §9.4 name each language's fake time (V1-07's harness): `testing/synctest` in Go, with no clock type.
§8.3 adds the test harness as the boundary where fixture files enter, imported only by tests, and §7.4 says panics
are recovered only where a call or a deferred job enters (proposals 0001 and 0002). §9.1 puts the on-device tests of
the core binding in L6. §5.4's rows name their chat by a local integer id instead of the chat key, which halves
core.sqlite (proposal 0003). §8.2 and §11.5 make composing an API message from store rows, once per message, the one
hand-written step the mapper metric does not count (proposal 0004). §5.5 moves the data directory into `Start`. On
the chief architect's decisions on V1-11's, V1-17's and V1-18's reviews: §8.3 makes the environment the server's
boundary, read once by `server/config`, and puts `Start`'s config under the in-process row; §8.1 lets a protovalidate
rule on content only require it or bound its size; §10.2 pins a tool our code compiles against beside that code's
dependencies; §12 puts the Kotlin rules in `android/lint/` and the SwiftLint rules in `ios/.swiftlint.yml`. §10.3
says that closing another route to what a rule already forbids is not a lint configuration change (the chief
architect's decision on V1-25's review). §6.2 lists both apps' projects as they are, the core binding, build-logic
and the lint rules included, and §12 points to it. §7.7 and §7.9 make `SignIn` register the device, whose row holds
its session, so `DeviceService` has no `Register` (proposal 0006); §8.3 adds identity providers' tokens, verified by
`server/identity/oidc`. On the chief architect's decisions on V2-06's review, §5.6 has the lifecycle drive
bridgev2's own calls, with only the probe added; `Background` takes a deadline and answers once no account is connected
and no transaction is open, and `Foreground` ends a running `Background` or `Wake`. §5.5 bounds every host call by its
caller's deadline. On the chief architect's decisions on V1-12's review, §7.2 makes `server/replica`'s whole-file
copies the only backup, with Fly's volume snapshots off, and has what a restore loses fail closed: windows are
acknowledged and access removals answered only once the bucket holds them, versions come from the clock, and a
restore empties the suggestion cache. §7.7 erases a tenant file's copy before the file, and every boot re-applies the
deletion log. R4 accepts losing the host and the bucket together. On the chief architect's ruling on V2-06's second
security review, a doorbell names one account by an opaque reference and carries nothing of the network's push: `Wake`
runs only that account's `ConnectBackground`, with the doorbell as `RawData`, and a refresh connects every account for
at most 20 s, as bridgev2's `RunOnce` does. `Wake` takes a deadline and an optional doorbell, with no reason, and
doorbells coalesce per device and account. §8.3 decides a new boundary on its table first. On the chief architect's
decision on proposal 0007, §12 has `check:binaries` refuse compiled code and archives anywhere in the tree, with an
allowlist that grows only by proposal, and §10.3 lists repository checks among the rule kinds. On the chief
architect's rulings on V2-06's and V1-12's reviews, §5.6 has the platform adapter pass on only the deadline the OS
states: where it states none, as Android's ON_STOP does, the core bounds the call by a constant of its own. §5.6 also
says why `Wake` composes bridgev2's calls instead of calling `RunOnce`, which stops the whole bridge. §8.3's environment
row names the variables the Go runtime and libraries read, which the deploy sets none of, and §9.4 forbids a test hook
in product code. On the chief architect's ruling on V2-12's session header, §8.3's Network → server row starts with
`server/identity/session`'s `Gate`, which admits a call by its session on the headers, before the body is read. On the
chief architect's ruling on V2-14's conformance review, §8.3 makes OpenAI's answers a boundary: `server/llm` checks each
against its schema, the memory contract and the call it answers, dropping a memory that fails with its reason, and
`server/ingest` trusts what it returns. On the chief architect's ruling on V2-36's review, §10.3 says that writing a
repeated lint message once, by anchor, changes no rule. On the chief architect's rulings on V2-30's review, §7.10 and
§7.4 say Sentry gets events that `server/sentry` builds field by field, through an envelope client of our own rather
than the SDK; §8.3 says an answer that only paces its own client is no boundary; and §9.4 says a read a resource's
owner makes of the real resource is no test hook, even when only the restore drill calls it. On the chief architect's
ruling on V2-30's second conformance review, §8.3 makes the machine a boundary: `server/harden` checks the process's
uids and gids and the machine's swap once at boot, and `server/alert` the data volume's blocks at each check, where a
file system that reports none is an unreadable use, never 0%. On the chief architect's ruling on its third, §8.3 says
the data directory is no boundary: what it holds the server or a restore wrote, and a file put there by hand is not
defended against. On the chief architect's rulings on V2-31's conformance review, §7.4 and §8.1 add `SECRET`, a
credential never logged or printed, held in `sensitive.Secret` and revealed only where `scope.SecretReaders` allows,
and count a level a build does not know as `SECRET`; §8.1 and §8.3 have each call read no more of a request than its
schema's bounds allow; and §8.1 has both apps print and log nothing, by a SwiftLint and a detekt rule. On the chief
architect's ruling on V2-13's conformance review, §7.6 makes the queries that read Space membership or assignment
`server/authz`'s own, which Go's internal rule keeps from every other package, and has SQLite name the tables each
other query reads. On the chief architect's ruling on V2-03 (c)'s review, §5.6 runs a doorbell's `ConnectBackground`
with `RawData` `{}`, never the doorbell and never empty (upstream's returns json.Unmarshal's error on empty), so no
key of the OS's or a gateway's payload reaches any connector.

**2026-12-08:** On the owner's rulings of 2026-12-07, the chief architect amended in place: §5.3's C130 list (sends go
at once, in order per chat, with no pause of ours and no wait on another chat; the primary-phone reminder only while
the network reports the phone unseen) and its History (no account-wide full sync at link); §5.5's
commands row and its chat-info rule (no star; only the chat actions the connector handles); §5.6's long-run rows
(work a person started shows the system's progress, `BGContinuedProcessingTask` and a user-initiated job), with the
background uploader, which was never built, gone from §5.4 and §5.6; §2, §2.1's T6, §4, §5.6, §5.8, §7.7, §7.8, §8.3
and Appendix A for a network's push relayed to the phone as bytes only its keys open, rung at once and never written,
with a content-free doorbell as the fallback. That supersedes, from the 2026-11-04 rulings above, "carries nothing of
the network's push" and "`RawData` `{}`": the OS payload still never reaches a connector, only the doorbell's push
field, through its network package. §5.5, §7.1, §7.2, §7.3, §7.6, §7.7 and §7.9 drop email invites (link only). On the
chief architect's rulings the same day: §7.7's Space owner line follows ID-5, §7.2 refuses to serve after a `REPLICA`
move until the old location is named purged, and §9.2's scrubber keeps each network's knowledge in its package.

**Owner decisions:**

| # | Decision | Locked as |
| --- | --- | --- |
| D1 | Native apps: SwiftUI and Compose, behaviour once in the Go core | **Native.** G3 chooses the iOS list implementation, not whether to go native |
| D2 | Content handled in request memory under §7.4's enforced rules, instead of a VM per job (revises C96/C103). The residual risk is stated in §2.1 | **Yes.** Process-per-request is the hardening option |
| D3 | One machine with a SQLite file per tenant: physical separation, single-host availability. AP-01 becomes "survives `kill -9` and a restart" | **Yes**, until real load. Postgres with RLS is the HA alternative |
| D4 | C74 stands and is completed. Every network goes through mautrix bridgev2, one layer and one target (§5.3). A purpose-built Matrix side replaces `localmatrix`. The framework is used as designed, and upstream bugs are fixed upstream | **Owner's direction.** Justified in §1.2 and §5.3: more features, upstream maintenance, every mautrix network, no speed cost |
| D5 | Bounded context bundles replace C32's live context calls | **Yes**, eval-gated |
| D6 | WhatsApp releases first. Instagram and Messenger are first-class networks, with the same layer, UI, test tiers and parity bar; their replay canaries run from Phase 2, and they release after WhatsApp v1. More bridgev2 networks are expected, so nothing may be WhatsApp-shaped | **Owner** |
| D7 | The Apple Developer Program is bought at the end of the development cycle, once everything else is verified. iOS notifications are designed to work without the filtering entitlement, with Beeper as the benchmark. Whether to request the entitlement is decided then, from the wrong-doorbell rate measured on Android (§5.8) | **Owner.** G2b moves to Phase 4 |
| D8 | One test number: the one with staging's payment bypass. Its WhatsApp primary runs on a dedicated Android emulator, installed from WhatsApp's APK. Our apps link to it as companions, so two-device e2e runs with the emulator beside another emulator or the iOS Simulator. A second number is added only if cases need messages from another person (§9.2) | **Owner.** The owner's step is O-1 (`mise run t show O-1`) |
| D9 | The licence route for a GPL-family app: publish the source on distribution, or seek an exception. Legal advice is needed for App Store terms | **Owner, before external distribution.** It blocks nothing internal |

**Engineering and process (defaults, locked):**

| # | Decision | Locked as |
| --- | --- | --- |
| D10 | Archive plans 000–064, the ledger and superseded decisions to a git tag and remove them from the tree. Decisions become current-only and typed, and the owner ratifies the kinds | Yes |
| D11 | Amend C116: the full L0–L4 suite (≤ 5 min) runs per merge batch under a machine lock; device journeys run nightly; a private CI push only once authorized | Yes. The private push waits for the owner |
| D12 | The art-director gate (C142) applies per flow and to changed snapshots, not per card | Yes |
| D13 | Owner UI rules that fight system components (R-1, R-3, R-5, R-9, C151) are *proposed* as system defaults | **The owner's call, rule by rule.** Each rule is shown at G3 or G4 with evidence, and changes only on the owner's word |
| D14 | Discard staging pilot data; squash every schema to a fresh baseline; the owner re-pairs at cutover | Yes |
| D15 | Drop the calendar store; keep the date rules in extraction | Yes |
| D16 | Drop the mutability convention (C100) | Yes |
| D17 | Agents may make preparatory refactors up to ~300 changed lines without asking; larger ones need an in-session proposal | Yes |
| D18 | Region `sin` instead of `nrt` | Yes |

**Product decisions** (the owner answered four on 2026-11-02; the rest are defaults locked by "the default decisions
for the rest". They go into `docs/product.md`, and the owner can change any of them in one line):
- **AI outside Spaces** (owner confirmed). Every server AI feature needs an active Space. Remember this in a chat that
  is in no Space offers to add the chat to a Space.
- **Which Space's suggestions show from All.** The funding Space: the oldest assignment (C48).
- **Notifications** (owner confirmed). Every message notifies as the source app would, honouring the source's mute.
  "Needs a reply" is a marker, not a filter.
- **History depth** (owner). By default, what the phone sends, uncapped. Per chat, the user can switch to full sync
  from the history ring or from Study mode. A large chat first shows a confirmation that states the credit usage
  (§5.3, §6.4).
- **Parity scope for v1** (owner).
  - **Sending:**
    - text;
    - files;
    - images;
    - videos;
    - audio messages, recorded in the app;
    - reactions.
  - **Also in v1:**
    - new chat;
    - edit, and delete for everyone;
    - typing indicators;
    - pins and archives in the list order;
    - display of everything the connector converts, including polls, stickers, locations and contacts.
  - **After v1:** creating polls, status, and communities.
  - **Read receipts** follow the source account's own privacy setting, with no extra toggle.
- **Ask.** Ask regenerates three options. They are private to the person asking and never written to the shared cache.
- **Multi-device at launch.** Yes (C52–C54). The processed set makes it cheap.
- **Apple-ID users on Android.** Sign in with Apple through Apple's web flow, once the Apple account exists.
- **The suggestion cache.** Group-common (C42, C104), as §7.6 builds it.
- **Member management.** A native Space detail screen: members, roles, remove, and transfer ownership (SP-6).
- **A Space owner deleting their account.** Blocked until they transfer ownership or delete the Space. The app tells
  them to cancel the store subscription, which only they can do.
- **Plans.** C134's tiers replace "Space / Space Plus".
- **Release criteria.** G5: the `docs/product.md` checklist run on real devices on both platforms, including G2b, with
  D9's status stated. D9 blocks external distribution, not the owner's own cutover.

## Appendix A: requirements traceability

Every requirement group maps to the section that delivers it, the tier that verifies it, and the gate that proves it on
a real platform. Ids are from `01-requirements.md` §3.1 (to become `docs/product.md`).

| Requirements | Delivered by | Verified by | Gate |
| --- | --- | --- | --- |
| PU-1, CH-1…CH-3 (inbox and timeline parity, naming, full history) | §5.3, §5.4, §5.5 | L2, L3, L6 | G2a, G4 |
| CH-4 (send states, other-device sends, ticks) | §5.3 outgoing through `QueueMatrixEvent` and `SendMessageStatus`, §5.4 `message.status` | L2, L1, L6 | G2a, G4 |
| CH-5, CH-6, CH-7 (quotes and swipe, reactions, long-press) | §5.3, §6.4 | L2, L3, L6 | G4 |
| CH-8 (composer, one draft per chat) | §5.4 `draft`, §6.4 | L1, L3 | G4 |
| CH-9 (media, clearable cache, pinned pending files) | §5.3 outgoing and the connector's media, §5.4 `media` | L2, L1 | G5 |
| CH-10 (chat settings from the source) | §5.3 room state and capabilities; admin actions as Matrix events through `QueueMatrixEvent` | L2 | G5 |
| CH-11 (search, C105) | §5.4 FTS, `shared/tokenizer` | L1 | G5 |
| CH-12 (motion, no jumps) | §6.4, §6.5 | the jank harness, L3, L6 | G3, G4 |
| CH-13 (event-driven updates) | §5.5 observed queries, §7.8 | L4, L6 | G4 |
| CH-14 (the home screen, new chat) | §5.5 `StartChat`, §6.3 | L2, L3, L6 | G4 |
| CN-1…CN-7 (linking any network through generic link steps, identity, policy, multiple accounts, replacement phone) | §5.3, §5.8, §6.6 | L2 protocol, L6, L7 | G5 (Instagram and Messenger parity: Phase 6) |
| HI-1 (phone import, re-requests, progress per app) | §5.3 the backfill queue and per-chat full sync, §5.4 `history`, §6.4 the history ring | L2 | G2a, G5 |
| HI-2…HI-4 (memory import, quota, gift, share, pause/resume/cancel, coverage) | §5.7, §7.3, §7.8 | L4, L5 | G1, G5 |
| ME-1…ME-3 (immutable cited memories, supersession, source changes) | §7.2, §7.3, §7.5 | L4, evals | G1 |
| ME-4…ME-6 (Sources sheet, Remember this, delete and clear) | §7.9 `MemoryService`/`ChatService` | L4, L3 | G5 |
| ME-7 (erasure, including backups) | §7.7 | L4, L5 (restore plus deletion log) | G5 |
| ME-8 (dates) | §7.5 extraction rules | L7 evals | G1 |
| SU-1…SU-6 (replyability, inline and sheet options, Ask, Space-common, staleness, "not processed yet") | §7.5, §7.6 | L4 race tests, evals | G4 |
| SP-1…SP-7 (Spaces, creation, Select All, sharing, revocation, invites, roles) | §7.6 `authz`, §7.9 `SpaceService` | L4 | G5 |
| ID-1…ID-4 (sign-in, tenant, several phones, profile) | §7.7, §7.3 processed set | L4, L6 | G5 |
| BI-1…BI-8 (store plans, verification, seats, quotas, gift, cancellation, restore, staging bypass) | §7.7, §7.3 admission | L4 with store fixtures, sandboxes (owner) | G5 |
| NO-1…NO-4 (background notifications, previews, in-app behaviour, pushes nothing but the phone can read) | §5.6, §5.8, §7.7, §7.8 | L6, device runs | G5; iOS at G2b (Phase 4, D7) |
| FR-1…FR-3 (first run, budgets, copy) | §5.4 `app_state`, `setup_fact`, §5.7 | L1, L6 | G5 |
| NF-1, NF-3, NF-4 (custody, data at rest, separation) | §2.1, §5.4, §7.2, §7.4 | analyzers, L4 | every gate |
| NF-5, NF-7 (native platforms, accessibility) | §6 | L3 audits, owner review | G3, G4 |
| NF-6 (languages) | §7.5 evals, `searchtext` | L7 evals, L1 | G1 |
| NF-8 (performance) | §6.4, §7.11 | the jank harness, L5 | G3, G5 |
| NF-9 (no acknowledged work dropped; spend-limit recovery) | §5.7, §7.3 | L4, L5 `kill -9` | G1, G5 |
| NF-10 (cost) | §7.2 replication trade, §7.10 | operations review | G5 |
| NF-11 (scale, coverage) | §7.5 retrieval, §7.6 fan-out | L5 at Company volume | G5 |
| NF-12, NF-13 (observability, legal) | §7.10, D9 | — | G1, before distribution |

## Appendix B: working papers

Seven consultant reports and the adversarial review, with full evidence and `path:line` citations, in
`docs/scratch/rfc-2026-11/` (untracked):

| File | Area |
| --- | --- |
| `01-requirements.md` | The consolidated spec, the classification of C01–C151, the threat model, the complexity drivers |
| `02-backend.md` | Server inventory, DB load, failure classes, the one-binary proposal |
| `03-app-shell.md` | App inventory; causes of the animation, layout and resume bugs; the native rewrite |
| `04-native-core.md` | The Go core's layers, the Matrix round trip, storage, lifecycle, licences, the core API |
| `05-testing-tooling.md` | Measurements, extraneous tests, tiers, record and replay, tooling |
| `06-agents-ssot.md` | Validation and duplicated truth, convention gaps, process load, the operating model |
| `07-sibling-reference.md` | skribble-learn-super-app's mechanisms and what transfers |
| `08-review.md` | The adversarial review this revision answers |
