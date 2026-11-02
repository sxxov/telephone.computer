# Plan: the v3 rewrite

What happens next, and who does it. The [RFC](architecture/rfc-v3.md) is locked (C152). Roles are defined in
[team.md](team.md), and the [manifesto](manifesto.md) explains why we work this way.

**How to use this file.**
- The delivery lead takes tickets in table order (ids are names, not order) once their **Needs** are done, and starts each with its **Role**.
  Tickets in different domains run in parallel.
- **A ticket is a goal, not a fence.** If the right fix lies outside it, do it through the owning role. If the ticket
  is wrong, say so in your report.
- A done ticket is deleted from this file. Its commit subject is the ticket's title, and its commit body (Why / Change /
  Evidence) is the record.
- Sprints end at **gates** (RFC [§13](architecture/rfc-v3.md#13-migration-plan)), not dates.
- Owner steps are listed first. An agent blocked on one does everything else and reports the block in one line.

## Owner steps

| # | Step | Needed by | When |
| --- | --- | --- | --- |
| **O-1** | **Sign the test number into WhatsApp on the Android emulator** (below) | V1-14, V1-16 | **Now** |
| O-2 | Authorize upstream pull requests to mautrix, and name the GitHub account to send them from | V2-28 | Sprint 2 |
| O-3 | A test Instagram account and a test Facebook account, for the Meta canary | V2-09 | Sprint 2 |
| O-4 | Ratify the kind (product, engineering, process, authorization) of each decision row | V0-03 | Sprint 0 |
| O-5 | Confirm the staging-v3 object-storage bucket (Tigris, billed through Fly) is within the staging budget (C133) | V1-10 | Sprint 1 |
| O-6 | Buy the Apple Developer Program, and decide whether to request the notification-filtering entitlement, using V1-16's numbers (D7). Without it, iOS cannot keep muted chats silent | V4-10, V4-14 | At the end |
| O-7 | A Google Play Console account (US$25), for Play billing sandboxes and internal testing | V4-02 | Sprint 4 |
| O-8 | Still outstanding from before: an invite-link domain; a Resend account and domain; the Enterprise contact email; the PiP step pictures; the pairing-guide choice (DR-11) | V4-01, V4-02 | Sprint 4 |
| O-9 | A 15-minute recording session: message the test number from your own phone while the recorder runs. For V1-16, a week of inbound messages: send some yourself, or add the test number to a group with regular traffic if you are comfortable with that | V1-14, V1-16 | Sprint 1 |
| O-10 | The G4 walkthrough on your iPhone, with your own account | V3-10 | Sprint 3 |
| O-11 | The licence route for distribution (D9) | before any external build | Before release |
| O-12 | Go-ahead to retire staging v2; re-pair your phone at cutover | V5-01, V5-02 | Sprint 5 |
| O-14 | Keep your Apple ID signed in to Xcode (the free Personal Team) so side-by-side builds reach your iPhone. Free profiles expire every 7 days, so a reinstall needs the phone reachable | V1-23, V3-08, V3-10 | Sprint 1 |
| O-15 | Optional: authorize a private GitHub push so the same gate also runs in CI (D11) | — | Any time |
| O-13 | Confirm the history ring's reading (RFC [§6.4](architecture/rfc-v3.md#64-the-chat-timeline)): the arms count this chat's messages, and "credits" means the Space's memory-import quota | V2-07 | Sprint 2 |

**O-1, step by step.** The device lab engineer first creates the emulator (V0-06) and tells you its serial.
1. On your Mac, download WhatsApp's APK from `https://www.whatsapp.com/android`. Agents do not download installers.
2. Install it: `adb -s <serial> install ~/Downloads/WhatsApp.apk`.
3. Open WhatsApp on the emulator and register the **test number**: the one with staging's payment bypass. Use the code
   it sends to that number's SIM.
4. Leave it signed in. Agents link our apps to it as companion devices with a pairing code, never your own account.
5. Nothing else. The device lab engineer brings the emulator online every 10 days, because WhatsApp drops companion
   devices after 14 days without the primary. If the Mac is off for longer, start the emulator once yourself.

**WhatsApp's four companion slots**, kept by the device lab engineer. Unlink a slot before linking anything else to it.

| Slot | Holder |
| --- | --- |
| 1 | the dev client or the recorder |
| 2 | the Android app on an emulator; during V1-16, today's Android build |
| 3 | the iOS app on the Simulator |
| 4 | the v3 build on the owner's iPhone (from V1-23) |

## Status

| ID | Ticket | Role | Needs | Gate | Status |
| --- | --- | --- | --- | --- | --- |
| V0-01 | Write the new `agents.md` and freeze v1 | agent-efficiency-consultant | — | S0 | todo |
| V0-02 | Archive history and clear the tree | agent-efficiency-consultant | V0-01, V0-03, V0-04 | S0 | todo |
| V0-03 | Make `docs/decisions.md` current and typed | product-steward | O-4 to finish | S0 | todo |
| V0-04 | Write `docs/product.md` | product-steward | V0-03 | S0 | todo |
| V0-05 | Rewrite auto-memory to owner preferences | agent-efficiency-consultant | V0-01 | S0 | todo |
| V0-06 | Create the WhatsApp primary emulator | device-lab-engineer | — (O-1 to finish) | S0 | todo |
| V1-01 | Lay out the monorepo and `mise` | tooling-engineer | V0-01 | S1 | todo |
| V1-02 | Start `schema/` with Buf | contracts-engineer | V1-01 | S1 | todo |
| V1-03 | Build the codegen plugin | contracts-engineer | V1-02 | S1 | todo |
| V1-04 | Wire sqlc and migrations | contracts-engineer | V1-02 | S1 | todo |
| V1-21 | Build the shared Go module | core-engineer | V1-01 | S1 | todo |
| V1-05 | Ship the Go lint pack and our analyzers | tooling-engineer | V1-01 | S1 | todo |
| V1-06 | Build the audit, the check, the gate and the nightly run | tooling-engineer | V1-01 | S1 | todo |
| V1-07 | Build the test harness pieces | test-architect | V1-01, V1-04 | S1 | todo |
| V1-08 | Set up the recipe framework | agent-efficiency-consultant | V1-01 | S1 | todo |
| V1-09 | Put the conformance reviewer in the merge loop | chief-architect | V1-06, V1-08 | S1 | todo |
| V1-10 | Stand up staging-v3 on Fly | server-engineer | V1-01 (the bucket: O-5) | S1 | todo |
| V1-11 | Build the server skeleton | server-engineer | V1-02, V1-04, V1-05, V1-21 | S1 | todo |
| V1-12 | Run the restore drill | server-engineer | V1-10, V1-11, O-5 | S1 | todo |
| V1-13 | Build the recorder and scrubber into today's core | mautrix-engineer | — | S1 | todo |
| V1-14 | Record the seed cases from the test number | mautrix-engineer | V1-13, V0-06, O-1, O-9 | S1 | todo |
| V1-16 | Measure the wrong-doorbell rate on Android | android-engineer | O-1, O-9 | S1 | todo |
| V1-22 | Bind the core into the apps | core-engineer | V1-03, V1-21 | S1 | todo |
| V1-17 | Create the iOS project | ios-engineer | V1-01, V1-03, V1-22 | S1 | todo |
| V1-18 | Create the Android project | android-engineer | V1-01, V1-03, V1-22 | S1 | todo |
| V1-23 | Prove a free-provisioned install on the owner's iPhone | device-lab-engineer | V1-17, O-14 | S1 | todo |
| V1-19 | Generate the design tokens | chat-ux-engineer | V1-03, V1-17, V1-18 | S1 | todo |
| V1-20 | Baseline the agents' cost per ticket | agent-efficiency-consultant | five S1 tickets done | S1 | todo |
| V2-27 | Build the replay player and move the recorder into v3 | test-architect | V1-13, V1-14, V1-21 | G2a | todo |
| V2-01 | Build `core.sqlite` and the diff engine | core-engineer | V1-04, V1-21 | G2a | todo |
| V2-02 | Build the Matrix side | mautrix-engineer | V2-01, V2-27 | G2a | todo |
| V2-28 | Fix the history hot loop upstream | mautrix-engineer | V2-02 (sending the PR: O-2) | G2a | todo |
| V2-03 | Package WhatsApp as a network | mautrix-engineer | V2-02, V2-28 | G2a | todo |
| V2-04 | Send everything through `QueueMatrixEvent` | mautrix-engineer | V2-02 | G2a | todo |
| V2-05 | Expose generic login steps | mautrix-engineer | V2-02, V1-02 | G2a | todo |
| V2-06 | Define core API v1 and the lifecycle | core-engineer | V2-01, V1-03 | G2a | todo |
| V2-11 | Build the server client, planner and upload queue | core-engineer | V2-06, V1-11 | G1 | todo |
| V2-07 | Feed the history ring | core-engineer | V2-03, V2-06, V2-11, O-13 | G2a | todo |
| V2-09 | Add the Meta canaries | mautrix-engineer | V2-05, O-3 | G2a | todo |
| V2-08 | Make the replay suite a gate | test-architect | V2-03, V2-04, V2-27 | G2a | todo |
| V2-12 | Build sign-in and devices | server-engineer | V1-11 | G1 | todo |
| V2-13 | Build state, minimal Spaces and `authz` | server-engineer | V2-12 | G1 | todo |
| V2-29 | Complete `SpaceService`, `RegisterChats` and invites | server-engineer | V2-13 (invite email: O-8) | G1 | todo |
| V2-14 | Port the pipeline and the evals | memory-ai-engineer | V1-11 | G1 | todo |
| V2-15 | Build `UploadWindow` | server-engineer | V2-13, V2-14 | G1 | todo |
| V2-16 | Build the memories API, deletes and edits | server-engineer | V2-15 | G1 | todo |
| V2-17 | Write the processed-set and multi-device race tests | test-architect | V2-15, V2-16 | G1 | todo |
| V2-30 | Observe and harden staging-v3 | server-engineer | V1-10, V1-11 | G1 | todo |
| V2-10 | Build the dev client | core-engineer | V2-03, V2-05, V2-11, V2-12, V2-15, V1-10 | G1 | todo |
| V2-18 | Pass G1: a real message becomes a memory | delivery-lead | V2-10, V2-16, V2-17, V2-30, V1-12 | **G1** | todo |
| V2-19 | Build suggestions and Space search | memory-ai-engineer | V2-16, V2-29 | G4 | todo |
| V2-20 | Tell devices about changes | server-engineer | V2-13, V2-29 | G4 | todo |
| V2-21 | Spike the iOS timeline | chat-ux-engineer | V1-17, V2-06 | G3 | todo |
| V2-22 | Spike the Android timeline | chat-ux-engineer | V1-18, V2-06 | G3 | todo |
| V2-23 | Build design system v1 | chat-ux-engineer | V1-19 | G3 | todo |
| V2-24 | Generate snapshots from previews | app-test-engineer | V1-17, V1-18, V2-23 | G3 | todo |
| V2-25 | Pass G2a and G3, then re-plan | delivery-lead | V2-05, V2-06, V2-07, V2-08, V2-09, V2-28, V2-21, V2-22, V2-23, V2-24 | **G2a, G3** | todo |
| V2-26 | Prove the wake path without the Apple account | core-engineer | V2-03, V2-06, V2-12, V2-20, V1-17, V1-18, V1-22 | G2b prep | todo |
| V3-01 | Build the iOS app shell | ios-engineer | V2-25, V1-22 | G4 | todo |
| V3-02 | Sign in on iOS | ftue-growth-specialist | V3-01, V2-12 | G4 | todo |
| V3-03 | Link a network on iOS | ftue-growth-specialist | V3-01, V2-05 | G4 | todo |
| V3-04 | Build the chats list on iOS | chat-ux-engineer | V3-01 | G4 | todo |
| V3-05 | Build the conversation on iOS | chat-ux-engineer | V3-04, V2-07, V2-23 | G4 | todo |
| V3-06 | Show suggestions and memory marks on iOS | chat-ux-engineer | V3-05, V2-19, V2-20 | G4 | todo |
| V3-07 | Write the reference modules and recipes | agent-efficiency-consultant | V3-03, V3-05, V2-19 | G4 | todo |
| V3-08 | Prove the chat parity checklist | product-steward | V3-05, V1-23 | G4 | todo |
| V3-09 | Write the iOS device journeys | app-test-engineer | V3-05 | G4 | todo |
| V3-10 | Pass G4: the owner's walkthrough | delivery-lead | V3-06, V3-08, V3-09, V1-23, O-10 | **G4** | todo |
| V3-11 | Build the Android slice | android-engineer | V3-07 | G4 (Android) | todo |
| V4-13 | Run catch-up and long imports in the background | ios-engineer | V3-11 | G5 | todo |
| V4-01 | Build first run | ftue-growth-specialist | V3-11, O-8 | G5 | todo |
| V4-03 | Build billing on the server | server-engineer | V2-13 | G5 | todo |
| V4-02 | Build the Spaces and billing flow | ftue-growth-specialist | V2-19, V2-29, V4-03, V3-11, O-7, O-8 | G5 | todo |
| V4-04 | Build the memories flow and Study mode | memory-ai-engineer | V3-06, V2-07, V4-13 | G5 | todo |
| V4-06 | Build erasure | server-engineer | V2-16 | G5 | todo |
| V4-05 | Build settings and devices | ios-engineer | V3-11, V4-06 | G5 | todo |
| V4-07 | Ship notifications on Android | android-engineer | V2-26, V3-11 | G5 | todo |
| V4-08 | Build media, chat info and search | chat-ux-engineer | V3-11 | G5 | todo |
| V4-09 | Run the L5 system suite | test-architect | V2-19, V4-06, V4-13 | G5 | todo |
| V4-12 | Stand up production | server-engineer | V4-06, V2-30 | G5 | todo |
| V4-14 | Send APNs doorbells | server-engineer | V2-20, O-6 | G2b | todo |
| V4-10 | Pass G2b with the Apple account | ios-engineer | O-6, V2-26, V4-07, V4-14 | **G2b** | todo |
| V4-11 | Pass G5: the release-candidate run | product-steward | every other V4 ticket | **G5** | todo |
| V5-01 | Ship on the existing bundle ids | device-lab-engineer | V4-11, V4-12, O-12 | Cutover | todo |
| V5-02 | Retire staging v2 | server-engineer | V5-01, O-12 | Cutover | todo |
| V5-03 | Delete v1 | tooling-engineer | V5-01 | Cutover | todo |
| V5-04 | Condense the RFC into `docs/architecture.md` | chief-architect | V5-03 | Cutover | todo |
| V6-01 | Bring Instagram and Messenger to parity | mautrix-engineer | V5-01, O-3 | Networks | todo |
| V6-02 | Add the next mautrix network | mautrix-engineer | V6-01 | Networks | todo |

## Standing duties (every week, and at every gate)

| Duty | Role |
| --- | --- |
| Steward pass: audit trend, open proposals, churn hotspots → tickets | chief-architect, with delivery-lead |
| Conformance review of every merge | conformance-reviewer |
| Upstream releases: changelog, bump, replays, carried-patch count | mautrix-engineer |
| Eval regression and AI cost per 1,000 messages | memory-ai-engineer |
| Gate p90, check time, flaky tests | test-architect, tooling-engineer |
| Tokens and wall-clock per ticket; doc and recipe sizes | agent-efficiency-consultant |
| The WhatsApp primary emulator online at least every 10 days; host disk | device-lab-engineer |
| Restore drill and staging hardening at each gate | server-engineer, security-engineer |

---

## Sprint 0: settle (exit: the tree describes only v3, and agents read the new instructions)

### V0-01 · Write the new `agents.md` and freeze v1
**Role** agent-efficiency-consultant · **With** chief-architect · **RFC** [§11.2](architecture/rfc-v3.md#112-agentsmd-draft-replaces-the-current-file-and-docsagents) [§11.7](architecture/rfc-v3.md#117-docs-and-memory)
- **Goal.** Every agent that opens this repository gets the v3 operating model in at most 60 lines.
- **Notes.** Start from the RFC's draft. Add the transition: v1 (`packages/`, the RN app, the TS server) is frozen, and
  takes only crash and data-loss fixes to the owner's v0.x build until cutover; new work goes in v3 paths. Replace
  `docs/agents/*` and `docs-and-skills.md` with pointers to the manifesto, team and plan. Keep the product invariants
  and the owner-only list.
- **Done when.** `agents.md` is at most 60 lines, and the manifesto, team and plan are linked. Every path it names
  exists, or is marked pending with the ticket that creates it. Until V5-04, it points at the RFC for the architecture.

### V0-02 · Archive history and clear the tree
**Role** agent-efficiency-consultant · **RFC** [§11.7](architecture/rfc-v3.md#117-docs-and-memory) [§16](architecture/rfc-v3.md#16-decisions-locked-2026-11-02) (D10)
- **Goal.** Docs describe only the present, and the past is one git tag away.
- **Notes.** Create the local tag `archive/2026-11` (never pushed). Remove plans 000–064, the ledger,
  `ui-library-ledger`, the superseded requirement text, `target.md`, `anti-patterns.md`, `ui-library.md` and
  `.agents/skills`. Keep `docs/research/`. A v1 fix that needs old text reads it from the tag. Update every role file
  that cites a moved file (the art director's and the chat UX design engineer's do).
- **Done when.** `docs/` holds the manifesto, team, plan, decisions, product, the RFC, `research/` and `proposals/`,
  and a link check passes.

### V0-03 · Make `docs/decisions.md` current and typed
**Role** product-steward · **With** chief-architect · **RFC** [§11.6](architecture/rfc-v3.md#116-decisions-and-proposals)
- **Goal.** One short decision log, where an engineering choice can never pose as a product invariant.
- **Notes.** Classify C01–C152 as product, engineering, process or authorization, starting from §3.2 of
  `/Users/user/Documents/projects/telephone.computer/docs/scratch/rfc-2026-11/01-requirements.md`. That file is
  untracked, so read it from the main checkout, not a worktree. Delete superseded rows and keep the ids stable. RFC §16 overrides
  older rows. **The owner ratifies the kinds (O-4)** before the file is final.
- **Done when.** At most ~60 live rows, each one sentence with a kind, and the owner's ratification recorded.

### V0-04 · Write `docs/product.md`
**Role** product-steward · **With** security-engineer (the §Privacy threat model) · **RFC** [§2](architecture/rfc-v3.md#2-requirements-this-design-serves) [§16](architecture/rfc-v3.md#16-decisions-locked-2026-11-02) [Appendix A](architecture/rfc-v3.md#appendix-a-requirements-traceability)
- **Goal.** One product spec, by flow, that every ticket and checklist cites.
- **Notes.** Build it from 01 §3.1 with stable ids (PU, CN, CH, HI, ME, SU, SP, ID, BI, NO, FR, NF), C150 and C151,
  and the RFC §16 product decisions (the four owner answers verbatim), with no mechanism text. Include the v1 scope and
  the history ring. Carry over the owner's UI rules R-1…R-13 from `docs/requirements/ui.md`, and the licence
  obligations from `connector-licensing.md`. Read 01 from the main checkout. At most ~5k words.
- **Done when.** Every id in RFC Appendix A exists, and each owner decision quotes its source.

### V0-05 · Rewrite auto-memory to owner preferences
**Role** agent-efficiency-consultant · **RFC** [§11.7](architecture/rfc-v3.md#117-docs-and-memory)
- **Goal.** Memory holds who the owner is and how they like to work, not old procedure.
- **Notes.** Archive the plan064 loop, the AD rounds, the capture procedure, rapid AD checks and the merge scripts.
  Also archive "Test scope: related only", which D11 replaces. Bring "Art director gate" in line with D12. Keep and
  update: Beeper as the benchmark; ask the owner before locking product decisions; fake sign-in rules; shared devices;
  the Go toolchain; disk targets. It lives outside the repository, so report the change in a list.
- **Done when.** `MEMORY.md` lists only preferences and references that still hold.

### V0-06 · Create the WhatsApp primary emulator
**Role** device-lab-engineer · **RFC** [§9.2](architecture/rfc-v3.md#92-record-and-replay-replaces-the-hand-written-fake) (item 7) [§16](architecture/rfc-v3.md#16-decisions-locked-2026-11-02) (D8)
- **Goal.** A dedicated, persistent Android emulator that runs WhatsApp as the test number's primary device.
- **Notes.** AVD `telephone-wa-primary`, on a Google Play image, never the shared `emulator-5554`. Add start and stop as
  `mise` tasks once V1-01 lands; until then, a documented command. Hand O-1 to the owner with the serial and the exact
  `adb` line. Then confirm a pairing code can link a companion.
- **Done when.** The owner has finished O-1, and a test companion has linked and unlinked.

## Sprint 1: foundations (exit: check and gate run, seed cases recorded, restore drill passed)

### V1-01 · Lay out the monorepo and `mise`
**Role** tooling-engineer · **With** chief-architect · **RFC** [§10.1](architecture/rfc-v3.md#101-toolchain) [§10.2](architecture/rfc-v3.md#102-one-task-runner) [§12](architecture/rfc-v3.md#12-repository-layout-target)
- **Goal.** The v3 tree exists beside v1, with one task runner and pinned tools.
- **Notes.** `go.work` (core, server, shared, tools). `mise.toml` pins Go 1.27, buf, sqlc, golangci-lint, the
  Swift/Xcode tools, JDK and Gradle, SwiftLint, ktlint and detekt. Tasks are one-liners. Go 1.27.1 lives at
  `~/sdk/go1.27.1`. `packages/` stays until V5-03.
- **Done when.** `mise install && mise run check` passes on the empty skeleton in at most 30 s.

### V1-02 · Start `schema/` with Buf
**Role** contracts-engineer · **RFC** [§8.1](architecture/rfc-v3.md#81-one-schema-generated-everywhere) [§7.9](architecture/rfc-v3.md#79-api) [§5.5](architecture/rfc-v3.md#55-the-api-the-apps-use)
- **Goal.** One IDL for every boundary, generating Go first.
- **Notes.** `schema/api`, `schema/core` (lifecycle, one observed query, one command, a write-outcome type) and
  `routes.proto`. `buf lint` and `buf breaking`, with Go and Connect generated into `shared/gen`. Schema changes land
  in their own commit.
- **Done when.** `mise run gen --check` passes and fails on any drift.

### V1-03 · Build the codegen plugin
**Role** contracts-engineer · **RFC** [§8.1](architecture/rfc-v3.md#81-one-schema-generated-everywhere)
- **Goal.** Swift and Kotlin code use idiomatic generated types, never protobuf runtime classes.
- **Notes.** One Go plugin, about 600 lines. It emits the Go dispatcher, Swift structs and enums, and Kotlin data and
  sealed classes with closed enums and Compose-stable types, plus a generated fake client for previews and tests.
- **Done when.** Golden tests pass, and the output compiles in an empty Swift package and an empty Gradle module.

### V1-04 · Wire sqlc and migrations
**Role** contracts-engineer · **With** server-engineer, core-engineer · **RFC** [§8.2](architecture/rfc-v3.md#82-database) [§7.2](architecture/rfc-v3.md#72-storage-a-sqlite-file-per-tenant)
- **Goal.** Each database's schema is plain SQL, and every row type is generated.
- **Notes.** Numbered SQL per database (control, tenant, core), embedded, with a fresh baseline (D14). The runner
  migrates every file at boot. Enum CHECK lists are generated from proto enums, with an arch test.
- **Done when.** An empty baseline for each database migrates in a test, and sqlc output is in `gen/`.

### V1-21 · Build the shared Go module
**Role** core-engineer · **With** security-engineer (`sensitive`), server-engineer · **RFC** [§5.2](architecture/rfc-v3.md#52-layout) [§8.4](architecture/rfc-v3.md#84-derived-values-have-one-owner) [§7.4](architecture/rfc-v3.md#74-content-handling-and-isolation)
- **Goal.** Everything the core and the server both compute exists once, in Go.
- **Notes.** `shared/` holds:
  - `searchtext` (C105), tested on English, Chinese and Malay;
  - the chat key and canonical ids;
  - digests and `window_key`;
  - the `sensitive` types;
  - limits, each with a rationale.

  Port them from today's implementations.
- **Done when.** Table tests cover each, and the audit counts any re-implementation in core or server.

### V1-05 · Ship the Go lint pack and our analyzers
**Role** tooling-engineer · **With** security-engineer · **RFC** [§10.3](architecture/rfc-v3.md#103-the-rule-ladder) [§8.3](architecture/rfc-v3.md#83-validate-once) [§7.4](architecture/rfc-v3.md#74-content-handling-and-isolation) [§5.3](architecture/rfc-v3.md#53-networks-mautrix-bridgev2-is-the-one-layer)
- **Goal.** The rules that matter fail the build instead of living in prose.
- **Notes.** golangci-lint (staticcheck, errcheck, exhaustive, forbidigo, depguard). Our analyzers:
  - `sensitive` values unwrapped only in `server/ingest` and `server/llm`;
  - no validation outside boundary packages;
  - no `DangerousInternals`, SQL on upstream tables, or protocol clients outside `core/networks`;
  - no network-name checks outside `core/networks`;
  - no sleeps in tests.

  Each rule has tests with inline-marked expectations, and a meta-test that it is switched on.
- **Done when.** Each analyzer catches a bad sample and passes a good one, in CI-equivalent `mise run check`.

### V1-06 · Build the audit, the check, the gate and the nightly run
**Role** tooling-engineer · **RFC** [§11.5](architecture/rfc-v3.md#115-review-audit-and-coherence) [§9.1](architecture/rfc-v3.md#91-tiers) [§10.2](architecture/rfc-v3.md#102-one-task-runner)
- **Goal.** One fast check per commit and one honest gate per merge batch, which never overloads the Mac.
- **Notes.** `tools/audit` holds RFC §11.5's metrics plus the carried-patch count, with shrink-only baselines and
  `--diff`. `tools/gate` takes a machine-wide lock on a rebased tree and runs batches. `mise run nightly` runs iOS L3,
  L5, L6 and `-race`. The delivery lead starts it once a day: no background scheduler without the owner's OK. All are
  tested Go, with `--dry-run`, `--verbose` and `--yes`.
- **Done when.** `mise run check` takes at most 30 s, `mise run gate` at most 5 min, and two gates started together
  queue instead of racing.

### V1-07 · Build the test harness pieces
**Role** test-architect · **RFC** [§9.1](architecture/rfc-v3.md#91-tiers) [§9.4](architecture/rfc-v3.md#94-rules)
- **Goal.** Every tier has one way to fake time, HTTP, databases and the LLM.
- **Notes.** It provides:
  - an injected clock;
  - a strict HTTP stub that fails on unexpected calls;
  - SQLite template files copied per test;
  - an OpenAI cassette recorder and player whose cassettes are scrubbed;
  - the `add-test` recipe draft, with one template per kind.
- **Done when.** A sample L1 and a sample L4 test use them, in parallel, in under a second.

### V1-08 · Set up the recipe framework
**Role** agent-efficiency-consultant · **RFC** [§11.3](architecture/rfc-v3.md#113-recipes-skills)
- **Goal.** Recipes are short, live in the repository, and fail a test when they go stale.
- **Notes.** `.claude/skills/<name>/SKILL.md`, at most 60 lines each: when to use, steps, the reference paths, the done
  checks and the anti-patterns. The test checks that every path and symbol a recipe names exists. `.agents/skills`
  becomes a symlink. The recipes themselves come from the slice (V3-07).
- **Done when.** A sample recipe passes, and breaking one of its paths fails the test.

### V1-09 · Put the conformance reviewer in the merge loop
**Role** chief-architect · **With** delivery-lead · **RFC** [§11.5](architecture/rfc-v3.md#115-review-audit-and-coherence)
- **Goal.** Every merge is checked for second implementations by a reviewer that never sees the author's summary.
- **Notes.** Write the `review-conformance` recipe here: it needs no slice. The delivery lead sends the diff, the
  recipe and `mise run audit --diff` to the `conformance-reviewer` role. Items 2–4 block, and the rest become
  proposals.
- **Done when.** A seeded duplicate in a test branch is blocked with a correct `path:line`.

### V1-10 · Stand up staging-v3 on Fly
**Role** server-engineer · **RFC** [§7.10](architecture/rfc-v3.md#710-deployment-and-operations) [§7.2](architecture/rfc-v3.md#72-storage-a-sqlite-file-per-tenant)
- **Goal.** One Fly app, one machine, one volume, one bucket, deployed with `fly deploy`.
- **Notes.** `telephone-computer-staging-v3` in `sin` (D18). Only the bucket waits for O-5. Secrets are Fly secrets. Touch
  only `telephone-computer-staging-v3*`, never the owner's other apps.
- **Done when.** A hello-world binary serves `/healthz` from the volume-backed machine, and a redeploy keeps the volume.

### V1-11 · Build the server skeleton
**Role** server-engineer · **With** security-engineer (blocking review) · **RFC** [§7.1](architecture/rfc-v3.md#71-shape) [§7.4](architecture/rfc-v3.md#74-content-handling-and-isolation) [§7.9](architecture/rfc-v3.md#79-api) [§7.10](architecture/rfc-v3.md#710-deployment-and-operations)
- **Goal.** The server's frame, where validation, logging and secrets have one safe path.
- **Notes.** It includes:
  - `cmd/server`;
  - a typed `Config` that fails fast and generates `.env.example`;
  - the Connect mux with the protovalidate interceptor;
  - the allowlisted `slog`;
  - panic recovery that logs no arguments;
  - `/healthz`;
  - migration of every file at boot;
  - the `deferred` table and its one-minute ticker;
  - `mise run dev:server`, with seeded SQLite.

  It uses `shared/` from V1-21.
- **Done when.** L4 tests prove that a bad request is refused at the interceptor, a `sensitive` value logs as
  `[redacted]`, and boot migrates 1,000 tenant files.

### V1-12 · Run the restore drill
**Role** server-engineer · **With** systems-debugger · **RFC** [§7.2](architecture/rfc-v3.md#72-storage-a-sqlite-file-per-tenant) [§7.7](architecture/rfc-v3.md#77-identity-devices-billing-push-and-email) [§14](architecture/rfc-v3.md#14-risks) (R4, R9)
- **Goal.** Prove we can lose the host and come back, with deleted accounts staying deleted.
- **Notes.** Replication intervals: 10 s for `control.db`, 60 s for tenant files. 5,000 synthetic tenant files are
  replicated, destroyed, restored and timed, then a synthetic deletion log is re-applied. V4-06 re-runs the drill
  with the real one. Also measure Fly's proxy limits
  (request duration, body size) and the monthly cost.
- **Done when.** Restore time, cost and proxy limits are in the commit body, and the drill is a `mise` task.

### V1-13 · Build the recorder and scrubber into today's core
**Role** mautrix-engineer · **With** security-engineer (blocking review) · **RFC** [§9.2](architecture/rfc-v3.md#92-record-and-replay-replaces-the-hand-written-fake)
- **Goal.** Real WhatsApp traffic becomes safe, replayable fixtures.
- **Notes.** A debug-build tap at whatsmeow's event handler, *below* mautrix-whatsapp, in
  `packages/client/messenger/modules/connector-runtime/go`; it is an allowed edit under the freeze. The scrubber
  follows §9.2. Its tests prove that no key material and no original identifier survive. A diff summary is reviewed
  before anything is committed.
- **Done when.** A recording from a fake session is scrubbed, its tests pass, and the security engineer signs off.

### V1-14 · Record the seed cases from the test number
**Role** mautrix-engineer · **With** device-lab-engineer · **RFC** [§9.2](architecture/rfc-v3.md#92-record-and-replay-replaces-the-hand-written-fake) [§5.3](architecture/rfc-v3.md#53-networks-mautrix-bridgev2-is-the-one-layer)
- **Goal.** The walkthrough defects and the core behaviours exist as recorded fixtures.
- **Notes.** Link a recorder build to the emulator primary as a companion. Record §9.2's seed cases at human pace
  (C130), plus sends of each v1 kind: text, files, images, videos, audio and reactions. Cases that need messages from
  another person run in the owner's session (O-9). The recorder takes companion slot 1.
- **Done when.** Scrubbed fixtures for every seed case are committed after review.

### V1-16 · Measure the wrong-doorbell rate on Android
**Role** android-engineer · **With** core-engineer · **RFC** [§5.8](architecture/rfc-v3.md#58-notifications) [§16](architecture/rfc-v3.md#16-decisions-locked-2026-11-02) (D7)
- **Goal.** The owner decides on the iOS entitlement from a number, not a guess.
- **Notes.** On today's Android build, add a content-free counter of doorbells by outcome: shown, receipt, read
  elsewhere, muted, own message, undecryptable, timed out. It is a measurement-only exception to the freeze. Run for
  a week with the test number at human pace. Doorbells need inbound messages, which come from O-9. Today's build
  takes companion slot 2 for the week.
- **Done when.** The rate by reason is reported to the owner, with what it would mean for iOS without the entitlement.

### V1-22 · Bind the core into the apps
**Role** core-engineer · **With** ios-engineer, android-engineer · **RFC** [§5.5](architecture/rfc-v3.md#55-the-api-the-apps-use) [§6.2](architecture/rfc-v3.md#62-layout)
- **Goal.** Both apps link one Go core through three functions.
- **Notes.** `gomobile bind` builds an xcframework and an AAR, through `mise run build:core`. The transport is
  `Call(method, bytes)`, `Subscribe(method, bytes, sink)` and the `PlatformHost` callbacks. Measure the size against
  today's 101.5 MB archive and 58.8 MB AAR. `c-archive` stays an option, taken only for a measured reason.
- **Done when.** An empty Swift app and an empty Android app call `Start` and receive one subscribed value.

### V1-17 · Create the iOS project
**Role** ios-engineer · **RFC** [§6.2](architecture/rfc-v3.md#62-layout) [§10.1](architecture/rfc-v3.md#101-toolchain)
- **Goal.** An iOS app that builds from `project.yml` and already enforces the feature-module rules.
- **Notes.** XcodeGen, with `App`, `Packages/CoreClient` (generated), `DesignSystem` and `Features/*`, on a side-by-side
  bundle id. It links the bound core from V1-22. SwiftLint with literal bans in feature modules, plus a meta-test.
  iOS 26+, Swift 6 strict concurrency. `mise run dev:ios` builds against the local server.
- **Done when.** `mise run build:ios` builds for the Simulator, and a literal colour in a feature module fails lint.

### V1-18 · Create the Android project
**Role** android-engineer · **RFC** [§6.2](architecture/rfc-v3.md#62-layout) [§10.1](architecture/rfc-v3.md#101-toolchain)
- **Goal.** An Android app that builds and already enforces the feature-module rules.
- **Notes.** Gradle modules `app`, `core-client` (generated), `designsystem` and `feature/*`, on a side-by-side
  application id. It links the bound core from V1-22. `MaterialExpressiveTheme`. ktlint, detekt and Konsist rules with
  a meta-test, and Roborazzi wired. `mise run dev:android` builds against the local server.
- **Done when.** `mise run build:android` builds, and a literal dp in a feature module fails lint.

### V1-23 · Prove a free-provisioned install on the owner's iPhone
**Role** device-lab-engineer · **With** ios-engineer · **RFC** [§13](architecture/rfc-v3.md#13-migration-plan) [§16](architecture/rfc-v3.md#16-decisions-locked-2026-11-02) (D7)
- **Goal.** Know exactly what reaches the owner's iPhone before the Apple account exists.
- **Notes.** A side-by-side bundle id on the free Personal Team (O-14), installed with `mise run install:iphone`. Record
  the limits: 7-day profiles, no push, no Sign in with Apple, and whether App Groups and extensions sign.
- **Done when.** The v3 app runs on the owner's iPhone beside v0.x, and the limits are in the commit body.

### V1-19 · Generate the design tokens
**Role** chat-ux-engineer · **With** contracts-engineer · **RFC** [§6.5](architecture/rfc-v3.md#65-design-system)
- **Goal.** One token file feeds both platforms.
- **Notes.** Move today's theme values (grey ladder, type roles, spacing, radii, springs) into
  `schema/design/tokens.yaml`. The contracts engineer builds the generator into the codegen tool, producing
  `Tokens.swift` and `Tokens.kt`, the latter feeding `MaterialExpressiveTheme`. Keep the owner's values.
- **Done when.** Both platforms compile against the generated tokens, and changing one value changes both.

### V1-20 · Baseline the agents' cost per ticket
**Role** agent-efficiency-consultant · **RFC** [§11.5](architecture/rfc-v3.md#115-review-audit-and-coherence) (the steward pass); `docs/team.md`
- **Goal.** Know what a ticket costs in tokens, wall-clock time and docs read, so we can make it cheaper.
- **Notes.** Sample the reports and transcripts of the first Sprint 1 tickets. Find what agents read that did not
  change what they did, and the questions they repeated. Propose cuts to `agents.md`, the recipes or the roles.
- **Done when.** A baseline per role, and at least one cut with its measured effect.

## Sprint 2: the tracks (exits: G1, G2a, G3)

### V2-27 · Build the replay player and move the recorder into v3
**Role** test-architect · **With** mautrix-engineer (the taps), security-engineer (the scrubber) · **RFC** [§9.2](architecture/rfc-v3.md#92-record-and-replay-replaces-the-hand-written-fake) [§5.2](architecture/rfc-v3.md#52-layout)
- **Goal.** Replays exist before the tickets that prove themselves with them.
- **Notes.** `core/replay` holds:
  - the player, which feeds a protocol library's interface;
  - golden output, with `-update`;
  - the recorder framework and the scrubber, moved from today's core (V1-13);
  - today's Noise-level fake, ported for sockets.

  Until the Matrix side lands, one seed case replays through whatsmeow's interface into a stub sink.
- **Done when.** A recorded seed case replays deterministically in `mise run check`, and the scrubber's tests run in
  v3.

### V2-01 · Build `core.sqlite` and the diff engine
**Role** core-engineer · **RFC** [§5.4](architecture/rfc-v3.md#54-storage-on-the-device) [§5.5](architecture/rfc-v3.md#55-the-api-the-apps-use)
- **Goal.** One store for everything a screen shows, which answers with a complete snapshot and then keyed diffs.
- **Notes.** It follows §5.4's schema, including `chat.capabilities`. One writer plus WAL readers. Observed queries
  return a first snapshot, then insert, update, remove and move diffs. FTS5 uses `shared/searchtext`. The UI never
  opens the file.
- **Done when.** L1 tests pass, and the first snapshot of a 50k-message chat is measured.

### V2-02 · Build the Matrix side
**Role** mautrix-engineer · **With** core-engineer · **RFC** [§5.3](architecture/rfc-v3.md#53-networks-mautrix-bridgev2-is-the-one-layer) [§1.2](architecture/rfc-v3.md#12-five-failure-patterns)
- **Goal.** bridgev2 writes our product rows directly, used as designed, with no homeserver emulation.
- **Notes.** `core/bridge` implements `MatrixConnector` and `MatrixAPI`, as §5.3 lists:
  - the event id is our row key;
  - `BatchSending` is on;
  - `TagRoom` sets pins and archives;
  - mute and unread set their columns;
  - receipts become rows;
  - `formatted_body` becomes markup through one sanitizer;
  - ghosts become `person` rows;
  - `RoomFeatures` becomes capabilities.
- **Done when.** Replay cases for the seven defects on our side (§1.2) pass, and lint shows no forbidden call.

### V2-28 · Fix the history hot loop upstream
**Role** mautrix-engineer · **RFC** [§5.3](architecture/rfc-v3.md#53-networks-mautrix-bridgev2-is-the-one-layer) (rules) [§1.2](architecture/rfc-v3.md#12-five-failure-patterns)
- **Goal.** mautrix-whatsapp's `historySyncLoop` stops hot-looping for everyone, not just for us.
- **Notes.** First check whether upstream's latest release already fixes it. If not:
  1. reproduce it as a replay case through the real Matrix side;
  2. write the fix and the PR text;
  3. carry it in `third_party/patches/` through a `go.mod` replace to a local patched copy, with no published fork.

  The owner authorizes sending the PR (O-2).
- **Done when.** The replay case passes with the patch, and the patch is listed with its PR link (or "awaiting O-2").

### V2-03 · Package WhatsApp as a network
**Role** mautrix-engineer · **RFC** [§5.3](architecture/rfc-v3.md#53-networks-mautrix-bridgev2-is-the-one-layer) [§5.2](architecture/rfc-v3.md#52-layout)
- **Goal.** WhatsApp is one small package, and so is every network after it.
- **Notes.** `core/networks/whatsapp` holds:
  - the connector;
  - config overrides golden-diffed against upstream's example config (`pinned_tag`, `archive_tag`, the backfill queue
    on, `max_batches: -1`);
  - the keepalive probe with a 3 s deadline;
  - the recorder tap;
  - full sync per chat (on-demand requests to the chat's start), with account-wide full sync as a link-time option;
  - push registration through `PushableNetworkAPI`: WhatsApp's web push pointed at the relay, and
    `DeviceService.SetPushRegistration`;
  - the carried patch from V2-28.
- **Done when.** Replays show no history cap, lost chunks re-requested, and pins and archives kept.

### V2-04 · Send everything through `QueueMatrixEvent`
**Role** mautrix-engineer · **With** core-engineer (outbox) · **RFC** [§5.3](architecture/rfc-v3.md#53-networks-mautrix-bridgev2-is-the-one-layer) [§5.6](architecture/rfc-v3.md#56-lifecycle-and-background)
- **Goal.** Every outgoing action reaches every network through one door, with the C130 policy on it.
- **Notes.** The outbox turns each command into a Matrix event. That covers the v1 sends (text, files, images, videos,
  audio messages, reactions), plus edits, deletes, read receipts, typing and tags. `SendMessageStatus` updates rows in
  place. A send that had started dispatch becomes `unknown` after process death.
- **Done when.** Replay cases pass: an app send with an ack and no echo, a phone send by LID, each v1 kind, an edit, a
  delete, and a read receipt sent.

### V2-05 · Expose generic login steps
**Role** mautrix-engineer · **With** core-engineer; ftue-growth-specialist consults · **RFC** [§5.3](architecture/rfc-v3.md#53-networks-mautrix-bridgev2-is-the-one-layer) [§5.5](architecture/rfc-v3.md#55-the-api-the-apps-use)
- **Goal.** Any network's login is rendered by one set of screens.
- **Notes.** bridgev2's login flows reach the core API as `ObserveLogin` and `SubmitLoginStep`. Step types:
  display-and-wait (pairing code, QR), user input, cookies and complete. WhatsApp uses a pairing code against the
  emulator primary. The cookies step is ready for Meta.
- **Done when.** A replay links through the generic steps at the core API. The dev client then uses them live
  (V2-10).

### V2-06 · Define core API v1 and the lifecycle
**Role** core-engineer · **With** contracts-engineer · **RFC** [§5.5](architecture/rfc-v3.md#55-the-api-the-apps-use) [§5.6](architecture/rfc-v3.md#56-lifecycle-and-background) [§6.3](architecture/rfc-v3.md#63-state-and-navigation)
- **Goal.** Both apps get everything through one generated API, and the OS reaches the core only through lifecycle
  calls.
- **Notes.** It defines:
  - `schema/core`: lifecycle; `ObserveInbox`, `ObserveTimeline`, `ObserveChat`, `ObserveLogin` and
    `ObserveSyncStatus`; the v1 commands; write outcomes as closed types;
  - `Start`, `Foreground`, `Background`, `Wake` and `NetworkChanged`;
  - a foreground probe that reconnects at once.
- **Done when.** The generated fake drives a preview, and a replay proves a half-open socket reconnects within 3 s
  of `Foreground`.

### V2-07 · Feed the history ring
**Role** core-engineer · **With** mautrix-engineer · **RFC** [§6.4](architecture/rfc-v3.md#64-the-chat-timeline) [§5.3](architecture/rfc-v3.md#53-networks-mautrix-bridgev2-is-the-one-layer) [§16](architecture/rfc-v3.md#16-decisions-locked-2026-11-02)
- **Goal.** Each chat reports what is loadable, loaded and being loaded, and can switch to full sync.
- **Notes.** It adds:
  - the three numbers on `ObserveChat`;
  - a per-chat full-sync command;
  - a credit estimate for chats in a Space: the messages left to load, against the Space's remaining quota from
    `GetState`. Credits are memorised messages (C134), so no new server method is needed.

  Where the network gives no total, the total is an estimate, and the UI says so. O-13 confirms the reading of the
  arms.
- **Done when.** A replay shows the numbers moving through a full sync of one chat.

### V2-08 · Make the replay suite a gate
**Role** test-architect · **With** mautrix-engineer · **RFC** [§9.1](architecture/rfc-v3.md#91-tiers) [§9.2](architecture/rfc-v3.md#92-record-and-replay-replaces-the-hand-written-fake)
- **Goal.** Protocol regressions fail the per-commit check, through the real connector, bridgev2 and Matrix side.
- **Notes.** It uses V2-27's player and Noise-level fake. Goldens cover the read-model output. Sockets are covered:
  keepalive, half-open connections and reconnect. Every upstream bump re-runs the suite.
- **Done when.** All seed cases run in `mise run check` within 30 s.

### V2-09 · Add the Meta canaries
**Role** mautrix-engineer · **RFC** [§5.3](architecture/rfc-v3.md#53-networks-mautrix-bridgev2-is-the-one-layer) [§16](architecture/rfc-v3.md#16-decisions-locked-2026-11-02) (D6)
- **Goal.** Two more networks run through the same layer early, so nothing becomes WhatsApp-shaped.
- **Notes.** The `core/networks/meta` package, for Instagram and for Messenger, logs in with cookies through the
  generic step. Record a few seed cases for each at human pace, with the accounts from O-3, and add them to the replay
  suite. No release work.
- **Done when.** Instagram and Messenger replays pass through the same Matrix side, with no network check outside
  `core/networks`.

### V2-10 · Build the dev client
**Role** core-engineer · **RFC** [§5.2](architecture/rfc-v3.md#52-layout) [§13](architecture/rfc-v3.md#13-migration-plan) (G1)
- **Goal.** A Mac CLI runs the real core, for G1 and for debugging.
- **Notes.** `core/cmd/devclient` links to the test number with a pairing code, receives, prints chats and messages,
  and uploads windows to staging-v3 through the dev sign-in provider. It counts as one of WhatsApp's four companion
  slots.
- **Done when.** It links, receives a live message and uploads a window to staging-v3.

### V2-11 · Build the server client, planner and upload queue
**Role** core-engineer · **With** server-engineer · **RFC** [§5.7](architecture/rfc-v3.md#57-talking-to-the-server) [§7.3](architecture/rfc-v3.md#73-work-model-the-device-is-the-durable-queue)
- **Goal.** The phone is the durable queue: windows wait on the device until the server's receipt.
- **Notes.** Generated Connect client with explicit deadlines. The planner cuts by day and token budget, live first,
  newest chats first. `upload` rows have a stable `window_key`, and are re-uploaded after `next_at`. `GetState` and
  `GetChatState` are refreshed with versions.
- **Done when.** L1 tests against the strict HTTP stub show a window surviving a restart of the stub and being
  acknowledged once. The real exactly-once proof is G1 (V2-18).

### V2-12 · Build sign-in and devices
**Role** server-engineer · **With** security-engineer (blocking review) · **RFC** [§7.7](architecture/rfc-v3.md#77-identity-devices-billing-push-and-email) [§7.9](architecture/rfc-v3.md#79-api)
- **Goal.** People sign in with Apple or Google, and agents with the dev provider in dev and staging only.
- **Notes.** ID-token checks: JWKS cache, issuer, audience, expiry, issue time, and a nonce accepted once. Sessions are
  opaque, stored hashed and bound to the device. `DeviceService` is complete. Sign in with Apple is live only after
  O-6, so Google and dev come first.
- **Done when.** L4 tests cover every token failure, and the dev provider is absent from production config.

### V2-13 · Build state, minimal Spaces and `authz`
**Role** server-engineer · **RFC** [§7.6](architecture/rfc-v3.md#76-spaces-sharing-and-the-suggestion-cache) [§7.8](architecture/rfc-v3.md#78-how-devices-learn-of-server-changes) [§7.9](architecture/rfc-v3.md#79-api)
- **Goal.** Enough Space to fund G1, behind one authorization door.
- **Notes.** It covers:
  - `GetState` with an etag;
  - `SpaceService.Create` (idempotent), `Assign` and `SetSelectAll`;
  - `authz.Check`, with an arch test that no other package reads membership or assignment;
  - staging entitlements for dev sign-ins. The phone-number bypass (BI-8) lands with `RegisterChats` in V2-29.
- **Done when.** L4 tests show an unassigned chat refused and an assigned one admitted.

### V2-29 · Complete `SpaceService`, `RegisterChats` and invites
**Role** server-engineer · **RFC** [§7.6](architecture/rfc-v3.md#76-spaces-sharing-and-the-suggestion-cache) [§7.7](architecture/rfc-v3.md#77-identity-devices-billing-push-and-email) [§7.9](architecture/rfc-v3.md#79-api)
- **Goal.** The server side of Spaces is whole before the flows that use it.
- **Notes.** It covers:
  - `RegisterChats`: canonical chats, which doorbell routing and Select All need. It carries the account's own id,
    which the staging phone-number bypass (BI-8) checks;
  - the rest of `SpaceService`: invites and links, join, leave, remove, roles, transfer, delete, usage, and pausing,
    resuming and continuing history;
  - invite email through Resend, with `deferred` retries, once O-8 provides the account;
  - deleting a cancelled Space's state after 30 days (BI-6).
- **Done when.** L4 tests cover every SP-6 rule, including that the last owner cannot leave.

### V2-14 · Port the pipeline and the evals
**Role** memory-ai-engineer · **RFC** [§7.5](architecture/rfc-v3.md#75-ai-pipeline) [§2.1](architecture/rfc-v3.md#21-threat-model) (T7)
- **Goal.** Today's extraction quality, in Go, proven by today's evals.
- **Notes.** `server/llm` handles timeouts, structured outputs, the usage ledger and deferral at the spend limit (C141,
  C143). Prompts are verbatim, with revision hashes. `ingest.Process` is a pure function. The Go eval runner uses
  today's thresholds. Eval runs are authorized validation (C92); record their cost.
- **Done when.** The evals pass at today's thresholds, with the cost in the commit body.

### V2-15 · Build `UploadWindow`
**Role** server-engineer · **With** memory-ai-engineer · **RFC** [§7.3](architecture/rfc-v3.md#73-work-model-the-device-is-the-durable-queue)
- **Goal.** One request turns a window into memories, and work is never lost or done twice.
- **Notes.** It covers:
  - admission: a per-Space quota reservation under a mutex, a byte budget, and `ResourceExhausted` with a retry time;
  - a single-flight map;
  - detached processing per (tenant, chat) lane;
  - the processed set and `deleted_source`;
  - the tenant transaction with its receipt, then the idempotent control transaction;
  - a receipt replay after a crash.
- **Done when.** L4 tests cover a duplicate upload, a restart between the two transactions, and a quota refusal.

### V2-16 · Build the memories API, deletes and edits
**Role** server-engineer · **With** memory-ai-engineer · **RFC** [§7.3](architecture/rfc-v3.md#73-work-model-the-device-is-the-durable-queue) [§7.9](architecture/rfc-v3.md#79-api)
- **Goal.** Memories can be listed, searched and traced to sources, and a source change invalidates exactly what cites
  it.
- **Notes.** `MemoryService` covers List, Search, BySources and Delete. `ChatService` covers DeleteSource, Remember and
  ClearMemories. An edit re-extracts. A delete invalidates the memories that cite it, in the chat's lane.
- **Done when.** L4 tests cover delete, edit and Remember.

### V2-17 · Write the processed-set and multi-device race tests
**Role** test-architect · **With** server-engineer · **RFC** [§9.1](architecture/rfc-v3.md#91-tiers) (L4) [§7.3](architecture/rfc-v3.md#73-work-model-the-device-is-the-durable-queue)
- **Goal.** The races of the window path are proved closed before G1.
- **Notes.** Two devices uploading the same chat; a duplicate upload joining the run in flight; a delete racing a
  window in the chat's lane; a restart between the two transactions. Use the harness clock, with no sleeps. The
  suggestion cache's epoch races belong to V2-19.
- **Done when.** Each test fails if its guard (the processed set, the single-flight map, the lane or the receipt) is
  removed.

### V2-30 · Observe and harden staging-v3
**Role** server-engineer · **With** security-engineer (blocking) · **RFC** [§7.10](architecture/rfc-v3.md#710-deployment-and-operations) [§7.4](architecture/rfc-v3.md#74-content-handling-and-isolation)
- **Goal.** We know when staging breaks, and a crash leaks nothing.
- **Notes.** It covers:
  - Sentry, scrubbed, with no request bodies or local variables;
  - an external uptime check;
  - alerts on replication lag, disk and deferred-queue age;
  - no swap, core dumps off, and `GOTRACEBACK` never `crash`.
- **Done when.** A forced panic reaches Sentry with no content, and each alert has fired once in a drill.

### V2-18 · Pass G1: a real message becomes a memory
**Role** delivery-lead · **With** mautrix-engineer, core-engineer, server-engineer · **RFC** [§13](architecture/rfc-v3.md#13-migration-plan) (G1)
- **Goal.** The first end-to-end proof v2 never reached.
- **Notes.** A message to the test number arrives in the dev client, is uploaded to staging-v3, and is extracted. The
  memory is visible through `MemoryService`, with no shim in the RN app. Then tell the owner what passed, with
  evidence.
- **Done when.** The evidence is in the commit body, and the owner has been told.

### V2-19 · Build suggestions and Space search
**Role** memory-ai-engineer · **With** server-engineer · **RFC** [§7.5](architecture/rfc-v3.md#75-ai-pipeline) [§7.6](architecture/rfc-v3.md#76-spaces-sharing-and-the-suggestion-cache)
- **Goal.** Group-common reply options that are never stale, from memories every member may see.
- **Notes.** It covers:
  - candidates (FTS BM25, recent memories, the same people) with an exact rerank, across member files with deadlines
    and coverage;
  - the cache with epochs and conditional writes;
  - Get, Generate and Ask. Ask is private and never cached;
  - insert-only replyable flags, and the watermark;
  - one L4 race test per S06 trigger (§7.6).
- **Done when.** Evals pass, and each race test fails if its epoch or conditional write is removed.

### V2-20 · Tell devices about changes
**Role** server-engineer · **RFC** [§7.8](architecture/rfc-v3.md#78-how-devices-learn-of-server-changes) [§7.7](architecture/rfc-v3.md#77-identity-devices-billing-push-and-email)
- **Goal.** Devices learn of server changes without polling, and no doorbell is lost to a restart.
- **Notes.** `GetChatState` with versions. Durable, coalesced doorbells through `deferred`: at most one per device per
  10 s, with a collapse id. The `/push/<secret>` relay. The FCM sender now; the APNs sender in V4-10.
- **Done when.** L4 tests show a doorbell surviving a restart and coalescing a burst.

### V2-21 · Spike the iOS timeline
**Role** chat-ux-engineer · **With** ios-engineer · **RFC** [§6.4](architecture/rfc-v3.md#64-the-chat-timeline) [§13](architecture/rfc-v3.md#13-migration-plan) (G3)
- **Goal.** Choose the iOS list that never jumps, on measurements.
- **Notes.** Compare a `UICollectionView` (diffable data source, `UIHostingConfiguration` cells) with SwiftUI
  `LazyVStack`, on the generated fake diff stream. The stream has 10,000 mixed rows, prepends, inserts and sends,
  plus the keyboard and the reply sheet. Measure with XCTest scroll metrics.
- **Done when.** One implementation is chosen with numbers, and no visible row moves without animation.

### V2-22 · Spike the Android timeline
**Role** chat-ux-engineer · **With** android-engineer · **RFC** [§6.4](architecture/rfc-v3.md#64-the-chat-timeline)
- **Goal.** The same bar on Android.
- **Notes.** `LazyColumn(reverseLayout = true)` with `animateItem()`, `imePadding()` and `imeNestedScroll()`. Measure
  with Macrobenchmark `FrameTimingMetric`.
- **Done when.** Jank is within the platform budget on the same stream.

### V2-23 · Build design system v1
**Role** chat-ux-engineer · **With** art-director (blocking) · **RFC** [§6.5](architecture/rfc-v3.md#65-design-system) [§6.4](architecture/rfc-v3.md#64-the-chat-timeline)
- **Goal.** About 20 components per platform, with previews. Everything else is a system component.
- **Notes.** Bubble, Composer, ReplySheet, pills, Avatar, Callout, EmptyState, the skeleton row, the Space tile and the
  history ring. `ContentSwitch` owns motion, and lint bans ad-hoc animation outside it.
- **Done when.** Each component has previews in light, dark and the largest text, and the art director passed them.

### V2-24 · Generate snapshots from previews
**Role** app-test-engineer · **RFC** [§9.3](architecture/rfc-v3.md#93-ui-verification) [§9.1](architecture/rfc-v3.md#91-tiers) (L3)
- **Goal.** Every preview is a snapshot test, so no test asserts a pixel.
- **Notes.** Roborazzi on the JVM per merge; swift-snapshot-testing nightly and on demand. Accessibility audits at the
  default and largest text. The changed images are what the art director reviews.
- **Done when.** Changing a token produces a reviewed snapshot diff on both platforms.

### V2-25 · Pass G2a and G3, then re-plan
**Role** delivery-lead · **With** chief-architect; art-director judges · **RFC** [§13](architecture/rfc-v3.md#13-migration-plan)
- **Goal.** Confirm the core and the timeline before building the slice.
- **Notes.** G2a: the replay suite shows every walkthrough defect fixed, and lint is clean. G3: the spike evidence, the
  jank numbers and the art director's pass. Show the owner the UI rules D13 proposes to replace with system defaults,
  one by one, with evidence. Then re-plan Sprints 3–4 in this file, and tell the owner.
- **Done when.** Both gates have evidence, and this plan is updated.

### V2-26 · Prove the wake path without the Apple account
**Role** core-engineer · **With** systems-debugger, ios-engineer · **RFC** [§5.8](architecture/rfc-v3.md#58-notifications) [§5.6](architecture/rfc-v3.md#56-lifecycle-and-background)
- **Goal.** Everything about push that can be proved before the Apple account, is.
- **Notes.** It covers:
  - `Wake("push")` from FCM on Android, and in the dev client;
  - a desktop harness, held to about 24 MB, that measures `Wake` on the full bridge stack;
  - the extension target building;
  - simulated pushes on the Simulator, where Xcode supports them.
- **Done when.** Android notifies through v3's `Wake`, and the memory number is reported against the extension's limit.

## Sprint 3: the iOS slice (exit: G4), then Android

### V3-01 · Build the iOS app shell
**Role** ios-engineer · **RFC** [§6.3](architecture/rfc-v3.md#63-state-and-navigation) [§5.6](architecture/rfc-v3.md#56-lifecycle-and-background)
- **Goal.** The app starts the core once, and OS events reach it only through the lifecycle adaptor.
- **Notes.** `App.init` calls `Core.Start`, and `scenePhase` drives the adaptor. `NavigationStack` uses the generated
  routes. One `@Observable` view model per screen. The platform host covers keychain, database directory and time zone.
  Data at rest follows C102: keychain items after first unlock on this device only, backups off, file protection, and
  no `isProtectedDataAvailable` gate. The security engineer reviews.
- **Done when.** Background, then foreground, then process death reconcile correctly in an L6 journey.

### V3-02 · Sign in on iOS
**Role** ftue-growth-specialist · **With** ios-engineer · **RFC** [§7.7](architecture/rfc-v3.md#77-identity-devices-billing-push-and-email)
- **Goal.** Signing in takes one tap.
- **Notes.** Google and the dev provider now. Sign in with Apple arrives in V4-10, after O-6.
- **Done when.** A fresh install signs in against staging-v3 on the Simulator.

### V3-03 · Link a network on iOS
**Role** ftue-growth-specialist · **With** ios-engineer · **RFC** [§5.3](architecture/rfc-v3.md#53-networks-mautrix-bridgev2-is-the-one-layer) (login) [§6.6](architecture/rfc-v3.md#66-kept-platform-code)
- **Goal.** Linking any network uses the same few screens, with honest progress.
- **Notes.** It renders the generic steps: pairing code first, then QR, user input, cookies (web view) and complete.
  The pairing Live Activity is kept. Test against the emulator primary.
- **Done when.** The Simulator app links the test number, and the user sees their chats as soon as they arrive.

### V3-04 · Build the chats list on iOS
**Role** chat-ux-engineer · **RFC** [§6.3](architecture/rfc-v3.md#63-state-and-navigation) [§5.5](architecture/rfc-v3.md#55-the-api-the-apps-use)
- **Goal.** The inbox orders and counts exactly as the source does, live. It becomes the list reference module.
- **Notes.** It is built on `ObserveInbox`, with pins, archives and live unread counts, and no network names. The
  art director reviews it.
- **Done when.** Parity rows CH-1 to CH-3 for the list are evidenced, and the art director passed it.

### V3-05 · Build the conversation on iOS
**Role** chat-ux-engineer · **RFC** [§6.4](architecture/rfc-v3.md#64-the-chat-timeline) [§16](architecture/rfc-v3.md#16-decisions-locked-2026-11-02) (v1 scope)
- **Goal.** A conversation that feels like WhatsApp's. It becomes the composer reference module.
- **Notes.** It covers:
  - the spike's timeline;
  - a composer that sends text, files, images, videos, recorded audio and reactions;
  - swipe to reply (C151), long-press, ticks, quotes, and one draft per chat;
  - the history ring and its drawer;
  - behaviour driven by capabilities.
- **Done when.** Rows CH-1…CH-8, CH-12 and CH-13 are evidenced on the Simulator and the owner's iPhone build, and the
  art director passed it.

### V3-06 · Show suggestions and memory marks on iOS
**Role** chat-ux-engineer · **With** memory-ai-engineer · **RFC** [§7.6](architecture/rfc-v3.md#76-spaces-sharing-and-the-suggestion-cache) [§2](architecture/rfc-v3.md#2-requirements-this-design-serves)
- **Goal.** Replies show before the options, and tapping an option fills the composer. Sending is always explicit.
- **Notes.** Inline options for replyable targets, Ask, the memory sparkle and the entry to the Sources sheet. Late
  options enter through the list's own animation.
- **Done when.** The SU rows are evidenced on staging-v3 with the test number.

### V3-07 · Write the reference modules and recipes
**Role** agent-efficiency-consultant · **With** each domain role (writes its recipe); chief-architect signs off · **RFC** [§11.3](architecture/rfc-v3.md#113-recipes-skills) [§11.4](architecture/rfc-v3.md#114-reference-modules-first)
- **Goal.** Every kind of change has one recipe and one reference module, taken from the real slice.
- **Notes.** The recipes:
  - `add-server-method`, `add-table-or-migration`;
  - `add-core-query`, `add-core-command`;
  - `add-network`, `add-network-mapping`, `upstream-patch`;
  - `add-screen` (references: Chats, Conversation, and the link flow from V3-03 as the multi-step one),
    `add-design-component`;
  - `add-test`, `change-prompt-or-model`, `add-lint-rule`;
  - `refactor-proposal`, `deploy-and-operate`. (`review-conformance` lands in V1-09.)
- **Done when.** The names-exist test passes, and a fresh agent adds a trivial core query by following its recipe
  alone.

### V3-08 · Prove the chat parity checklist
**Role** product-steward · **With** chat-ux-engineer · **RFC** [§11.5](architecture/rfc-v3.md#115-review-audit-and-coherence) [§11.8](architecture/rfc-v3.md#118-evidence) [Appendix A](architecture/rfc-v3.md#appendix-a-requirements-traceability)
- **Goal.** Every chat requirement has real-device evidence, compared with WhatsApp and Beeper side by side.
- **Notes.** CH-1…CH-8, CH-12 and CH-13 (CH-9…CH-11 come with V4-08), on the Simulator and the owner's iPhone build,
  using the test number.
- **Done when.** Every row has an evidence link, or a ticket for its gap.

### V3-09 · Write the iOS device journeys
**Role** app-test-engineer · **With** device-lab-engineer · **RFC** [§9.1](architecture/rfc-v3.md#91-tiers) (L6)
- **Goal.** Eight journeys or fewer prove the slice works for a person.
- **Notes.** Link with a replay account, import progress, open a chat, send, ticks, reply, background then resume,
  process death. The two-device scenario against the live test number is L7: it runs at gates and on demand, at
  human pace, never nightly.
- **Done when.** The journeys run nightly, green three nights in a row.

### V3-10 · Pass G4: the owner's walkthrough
**Role** delivery-lead · **RFC** [§13](architecture/rfc-v3.md#13-migration-plan) (G4)
- **Goal.** The owner judges the slice on their own iPhone and their own account.
- **Notes.** A side-by-side build installed on the owner's iPhone (O-10), against staging-v3, before which the art
  director has passed it. Show the D13 rules still undecided. Turn the owner's comments into tickets at the owning
  component or token.
- **Done when.** The owner has walked through, and every comment is a ticket.

### V3-11 · Build the Android slice
**Role** android-engineer · **With** chat-ux-engineer, ftue-growth-specialist · **RFC** [§6.1](architecture/rfc-v3.md#61-why-native) [§13](architecture/rfc-v3.md#13-migration-plan)
- **Goal.** The same slice on Android, one milestone behind, on the same core API.
- **Notes.** Follow the recipes from V3-07. Material 3 Expressive with predictive back. Data at rest follows C102:
  `allowBackup=false` and data extraction rules. The same parity checklist, and Android journeys.
- **Done when.** The chat parity rows are evidenced on Android, and the art director passed it.

## Sprint 4: the remaining flows (exit: G5)

### V4-13 · Run catch-up and long imports in the background
**Role** ios-engineer · **With** android-engineer · **RFC** [§5.6](architecture/rfc-v3.md#56-lifecycle-and-background)
- **Goal.** History and memory imports advance without the app open, as far as each OS allows.
- **Notes.** On iOS:
  - `BGAppRefreshTask` for catch-up;
  - `BGContinuedProcessingTask` and `BGProcessingTask` for long imports;
  - a background `URLSession` for window files already written.

  On Android, WorkManager. Both reach `Wake("refresh", deadline)` only through the lifecycle adaptor.
- **Done when.** A long import advances across backgrounding on both platforms, with the numbers recorded.

### V4-01 · Build first run
**Role** ftue-growth-specialist · **RFC** [§5.7](architecture/rfc-v3.md#57-talking-to-the-server) (setup facts) [§6.6](architecture/rfc-v3.md#66-kept-platform-code)
- **Goal.** From install to the user's own chats, fast, honest and never stuck.
- **Notes.** It covers:
  - C131's setup facts, with one reconciler;
  - durable first-run progress;
  - permissions asked at the moment they are needed;
  - phone-import progress;
  - Android PiP pairing.

  The owner's outstanding items come from O-8.
- **Done when.** A fresh install reaches the chats list on both platforms, and the timings are recorded.

### V4-02 · Build the Spaces and billing flow
**Role** ftue-growth-specialist · **With** server-engineer · **RFC** [§7.6](architecture/rfc-v3.md#76-spaces-sharing-and-the-suggestion-cache) [§7.7](architecture/rfc-v3.md#77-identity-devices-billing-push-and-email) [§16](architecture/rfc-v3.md#16-decisions-locked-2026-11-02)
- **Goal.** Creating a Space, sharing chats, inviting people and paying all feel effortless.
- **Notes.** It covers:
  - creating a Space with its selection, and Select All;
  - invites by link, and by email through Resend once O-8 arrives; joining;
  - roles and the member screen: remove, transfer;
  - usage and pauses;
  - Play billing (O-7); the StoreKit client after O-6.

  An owner's account deletion is blocked until they transfer ownership or delete the Space.
- **Done when.** The SP and BI rows are evidenced on Android sandboxes and the staging bypass.

### V4-03 · Build billing on the server
**Role** server-engineer · **RFC** [§7.7](architecture/rfc-v3.md#77-identity-devices-billing-push-and-email)
- **Goal.** Store purchases become entitlements, verified once and rechecked.
- **Notes.** App Store Server Notifications v2 (JWS), Play RTDN (Pub/Sub, OIDC), and today's `store_subscriptions`
  state machine ported. Rechecks run through `deferred`. Plans follow C134.
- **Done when.** L4 tests with store fixtures cover every state transition.

### V4-04 · Build the memories flow and Study mode
**Role** memory-ai-engineer (behaviour and copy) · **With** chat-ux-engineer (builds the screens and the drawer) · **RFC** [§7.5](architecture/rfc-v3.md#75-ai-pipeline) [§6.4](architecture/rfc-v3.md#64-the-chat-timeline) [§16](architecture/rfc-v3.md#16-decisions-locked-2026-11-02)
- **Goal.** People can see, trust, steer and study what the app remembers.
- **Notes.** It covers:
  - the Sources sheet;
  - Remember this, which offers to add the chat to a Space when it has none;
  - delete and clear;
  - memory search;
  - the memory-import UX: quota-aware, with pause, resume and cancel, and coverage;
  - Study mode under Memories in the chat's settings, which opens the history ring's drawer, with its credit
    confirmation.
- **Done when.** The ME and HI rows are evidenced on both platforms.

### V4-05 · Build settings and devices
**Role** ios-engineer (flow owner on both platforms) · **With** android-engineer · **RFC** [§7.7](architecture/rfc-v3.md#77-identity-devices-billing-push-and-email) [§5.4](architecture/rfc-v3.md#54-storage-on-the-device)
- **Goal.** People control their devices, linked accounts, data and notifications.
- **Notes.** Devices and revoke; linked networks and unlink; notification settings (every message notifies, honouring
  the source's mute); account deletion and erase.
- **Done when.** The ID, NO-3 and ME-7 rows are evidenced on both platforms.

### V4-06 · Build erasure
**Role** server-engineer · **With** security-engineer (blocking) · **RFC** [§7.7](architecture/rfc-v3.md#77-identity-devices-billing-push-and-email)
- **Goal.** Deleting an account erases it everywhere, including from backups, and a restore cannot bring it back.
- **Notes.** It writes `deletion_log`, then runs resumable `deferred` steps: memberships, owned Spaces, cache rows,
  chat epochs, the tenant file and the bucket prefix. The log is re-applied after any restore.
- **Done when.** An L5 test restores a backup taken before a deletion and the account stays gone.

### V4-07 · Ship notifications on Android
**Role** android-engineer · **RFC** [§5.8](architecture/rfc-v3.md#58-notifications) [§5.6](architecture/rfc-v3.md#56-lifecycle-and-background)
- **Goal.** Every message notifies on Android as the source app would, through the content-free doorbell.
- **Notes.** FCM, then `Wake`, then `notify`. Previews; in-app behaviour; mute honoured; the 12–14-day reminder
  (CN-5).
- **Done when.** NO-1 to NO-4 are evidenced on Android, with the doorbell-to-notification latency measured.

### V4-08 · Build media, chat info and search
**Role** chat-ux-engineer · **With** mautrix-engineer · **RFC** [§5.3](architecture/rfc-v3.md#53-networks-mautrix-bridgev2-is-the-one-layer) [§5.4](architecture/rfc-v3.md#54-storage-on-the-device)
- **Goal.** The rest of chat parity.
- **Notes.** It covers:
  - attachments in and out, with a clearable cache in which pending files are pinned (CH-9);
  - chat info and admin actions from the source (CH-10);
  - search (CH-11, C105);
  - display of polls, stickers, locations and contacts.
- **Done when.** CH-9 to CH-11 are evidenced on both platforms.

### V4-09 · Run the L5 system suite
**Role** test-architect · **With** systems-debugger · **RFC** [§9.1](architecture/rfc-v3.md#91-tiers) (L5) [§7.5](architecture/rfc-v3.md#75-ai-pipeline)
- **Goal.** The system holds under kills, restores and Company volume.
- **Notes.** `kill -9` mid-window; restore plus the deletion log; a 50k-message import; Space search at Company volume
  within the p95 budget.
- **Done when.** It runs nightly in at most 10 minutes, green.

### V4-12 · Stand up production
**Role** server-engineer · **With** security-engineer · **RFC** [§7.10](architecture/rfc-v3.md#710-deployment-and-operations)
- **Goal.** Production exists, hardened and replicated, before the owner cuts over.
- **Notes.** The same shape as staging-v3: one app, one machine, a volume and a bucket. Production config has no dev
  provider and no payment bypass. Run the restore drill on it. Fly provisioning is authorized (C133, C141); any new
  spend beyond that waits for the owner.
- **Done when.** The restore drill and the hardening checks pass on production.

### V4-14 · Send APNs doorbells
**Role** server-engineer · **RFC** [§5.8](architecture/rfc-v3.md#58-notifications) [§7.7](architecture/rfc-v3.md#77-identity-devices-billing-push-and-email)
- **Goal.** iOS devices get content-free doorbells, as Android does.
- **Notes.** An APNs sender beside FCM, using the token-based key from the Apple account (O-6). The same coalescing and
  collapse ids.
- **Done when.** A doorbell reaches the owner's iPhone build, and L4 tests cover the sender against a stub.

### V4-10 · Pass G2b with the Apple account
**Role** ios-engineer · **With** systems-debugger · **RFC** [§5.8](architecture/rfc-v3.md#58-notifications) [§16](architecture/rfc-v3.md#16-decisions-locked-2026-11-02) (D7)
- **Goal.** iOS notifications work in the background, after the owner buys the account (O-6).
- **Notes.** It covers:
  - the extension on the owner's iPhone, within its memory limit;
  - one cross-process owner of the connection;
  - App Group lock discipline;
  - Sign in with Apple on iOS, and on Android through Apple's web flow (with the android-engineer);
  - the entitlement request, if V1-16's numbers call for it. Without it, iOS cannot keep muted chats silent.

  The APNs sender is V4-14. The StoreKit client is in V4-02.
- **Done when.** A message to the test number notifies within seconds with the app suspended, and no `0xdead10cc`
  occurs. Otherwise the owner decides NO-1's iOS scope.

### V4-11 · Pass G5: the release-candidate run
**Role** product-steward · **With** delivery-lead · **RFC** [§13](architecture/rfc-v3.md#13-migration-plan) [Appendix A](architecture/rfc-v3.md#appendix-a-requirements-traceability)
- **Goal.** Every requirement holds on real devices, on both platforms.
- **Notes.** The `docs/product.md` checklist, traced to RFC Appendix A. Real accounts: the test number, then the
  owner's own. D9's status is stated.
- **Done when.** Every row has evidence, and the owner has the summary.

## Sprint 5: cutover and deletion

### V5-01 · Ship on the existing bundle ids
**Role** device-lab-engineer · **With** ios-engineer, android-engineer · **RFC** [§13](architecture/rfc-v3.md#13-migration-plan) (Phase 5)
- **Goal.** v3 replaces v0.x on the owner's phone.
- **Notes.** Production comes from V4-12. Keep the bundle ids and keychain service names. The owner re-pairs (O-12).
  This is internal: distribution beyond the owner waits for D9 (O-11).
- **Done when.** The owner runs v3 on their own account.

### V5-02 · Retire staging v2
**Role** server-engineer · **RFC** [§13](architecture/rfc-v3.md#13-migration-plan)
- **Goal.** Nothing of v2 keeps running or costing money.
- **Notes.** Retire the staging v2 Fly apps and the Turso databases, only after O-12.
- **Done when.** They are gone, and the owner has been told.

### V5-03 · Delete v1
**Role** tooling-engineer · **With** chief-architect · **RFC** [§13](architecture/rfc-v3.md#13-migration-plan) [§10.2](architecture/rfc-v3.md#102-one-task-runner)
- **Goal.** One codebase.
- **Notes.** Delete `packages/`, `tests/`, `scripts/`, `tooling/`, `patches/`, the Bun workspace, the TS configs and the
  old core.
- **Done when.** The gate is green on the v3 tree alone.

### V5-04 · Condense the RFC into `docs/architecture.md`
**Role** chief-architect · **RFC** [§11.7](architecture/rfc-v3.md#117-docs-and-memory)
- **Goal.** Agents read 2.5k words of present-tense architecture, not a 17k-word RFC.
- **Notes.** Describe the present only. The RFC moves to the archive tag.
- **Done when.** `docs/architecture.md` is at most 2.5k words, and the links point to it.

## Sprint 6: more networks

### V6-01 · Bring Instagram and Messenger to parity
**Role** mautrix-engineer · **With** product-steward, chat-ux-engineer · **RFC** [§5.3](architecture/rfc-v3.md#53-networks-mautrix-bridgev2-is-the-one-layer) [§16](architecture/rfc-v3.md#16-decisions-locked-2026-11-02) (D6)
- **Goal.** Instagram and Messenger behave exactly like their own apps, on the same UI.
- **Notes.** Parity checklists against each app. Push registration through `PushableNetworkAPI`. Polish the cookie
  login. Distribution follows D9.
- **Done when.** Their checklists are evidenced on both platforms.

### V6-02 · Add the next mautrix network
**Role** mautrix-engineer · **RFC** [§11.3](architecture/rfc-v3.md#113-recipes-skills) (`add-network`)
- **Goal.** Prove a new network is a recipe, not a project.
- **Notes.** The owner picks the network (for example Signal, Telegram or Google Messages). Follow `add-network`, and
  measure the time it takes.
- **Done when.** The network links, syncs and sends through the same UI, and its replays pass.
