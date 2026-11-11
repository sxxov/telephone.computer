# Plan: the v3 rewrite

What happens next, and who does it. The [RFC](architecture/rfc-v3.md) is locked (C152). Roles are defined in
[team.md](team.md), and the [manifesto](manifesto.md) explains why we work this way.

**How to use this file.**
- The delivery lead takes tickets in table order (ids are names, not order) once their **Needs** are done, and starts each with its **Role**.
  Tickets in different domains run in parallel.
- Work runs in impl drives and review drives, about 6:2 ([team.md](team.md), "Running a role"). A branch waiting for
  its review drive has the status `review-me`. A high-risk change's dependents start once it has passed review.
- **A ticket is a goal, not a fence.** If the right fix lies outside it, do it through the owning role. If the ticket
  is wrong, say so in your report.
- A done ticket is deleted from this file. Its commit subject is the ticket's title, and its commit body (Why / Change /
  Evidence) is the record.
- Sprints end at **gates** (RFC [§13](architecture/rfc-v3.md#13-migration-plan)), not dates.
- Owner steps are listed first. An agent blocked on one does everything else and reports the block in one line.

## Owner steps

| # | Step | Needed by | When |
| --- | --- | --- | --- |
| O-2 | Authorize upstream pull requests to mautrix, and name the GitHub account to send them from | V2-28 | Sprint 2 |
| O-3 | A test Instagram account and a test Facebook account, for the Meta canary | V2-09 | Sprint 2 |
| O-6 | Buy the Apple Developer Program, and decide whether to request the notification-filtering entitlement, using V1-16's numbers (D7). Without it, iOS cannot keep muted chats silent | V4-10, V4-14 | At the end |
| O-7 | A Google Play Console account (US$25), for Play billing sandboxes and internal testing | V4-02 | Sprint 4 |
| O-8 | Still outstanding from before: an invite-link domain; a Resend account and domain; the Enterprise contact email; the PiP step pictures; the pairing-guide choice (DR-11) | V4-01, V4-02 | Sprint 4 |
| O-9 | A 15-minute recording session: message the test number from your own phone while the recorder runs. For V1-16, a week of inbound messages: send some yourself, or add the test number to a group with regular traffic if you are comfortable with that | V1-14, V1-16 | Sprint 1 |
| O-10 | The G4 walkthrough on your iPhone, with your own account | V3-10 | Sprint 3 |
| O-11 | The licence route for distribution (D9) | before any external build | Before release |
| O-12 | Go-ahead to retire staging v2; re-pair your phone at cutover | V5-01, V5-02 | Sprint 5 |
| O-14 | Keep your Apple ID signed in to Xcode (the free Personal Team) so side-by-side builds reach your iPhone. Free profiles expire every 7 days, so a reinstall needs the phone reachable | V1-23, V3-08, V3-10 | Sprint 1 |
| O-16 | Apply to OpenAI for zero data retention on the project, so the retention callout (NF-2) can say so | — | Any time |
| O-17 | Confirm the OpenAI organisation's data-sharing setting is off, and keep it off: the privacy copy says OpenAI doesn't train on our data (NF-2) | before any external build | Any time |
| O-18 | Create Google OAuth client ids for the iOS and Android apps (Google Cloud console), so Google sign-in works on staging; V2-12 reads them as `GOOGLE_CLIENT_IDS`. Until then agents sign in with the dev provider. Until V2-29's id check lands, the server refuses `PAYMENT_BYPASS` beside them, so whoever sets the secret turns the bypass off in `server/fly.toml` in the same change, or staging won't boot | V3-02, V4-01 | Sprint 3 |
| O-15 | Optional: authorize a private GitHub push so the same gate also runs in CI (D11) | — | Any time |
| O-20 | Go-ahead for V2-40's paid eval run, and to record three OpenAI envelopes on synthetic input (a few cents) in it; and a project key with no credit, so a real `insufficient_quota` answer can be recorded | V2-40, V2-35 | Sprint 2 |
| O-21 | In the Sentry console, for the project that gets staging-v3's reports: add an uptime check on `https://telephone-computer-staging-v3.fly.dev/healthz` and alert rules, and turn on spike protection, server-side data scrubbing and "Prevent Storing of IP Addresses" | V2-18 | Sprint 2 |

The WhatsApp primary (O-1, done 2026-11-03) is `emulator-5584`: `mise run wa-primary:start` and `wa-primary:stop`. WhatsApp's four companion slots are kept in [`tools/devices/README.md`](../tools/devices/README.md).

## Status

| ID | Ticket | Role | Needs | Gate | Status |
| --- | --- | --- | --- | --- | --- |
| V1-14 | Record the seed cases from the test number | mautrix-engineer | O-9 to finish | S1 | in progress |
| V1-16 | Measure the wrong-doorbell rate on Android | android-engineer | O-9 to finish | S1 | in progress |
| V1-23 | Prove a free-provisioned install on the owner's iPhone | device-lab-engineer | O-14 | S1 | todo |
| V2-27 | Build the replay player and move the recorder into v3 | test-architect | V1-14 | G2a | in progress |
| V2-02 | Build the Matrix side | mautrix-engineer | V2-27 | G2a | in progress |
| V2-28 | Fix the history hot loop upstream | mautrix-engineer | V2-02 (sending the PR: O-2) | G2a | todo |
| V2-56 | Bump mautrix-whatsapp to v0.2610.0 with replays | mautrix-engineer | V2-27 | G2a | todo |
| V2-03 | Package WhatsApp as a network | mautrix-engineer | V2-02, V2-28 | G2a | todo |
| V2-04 | Send everything through `QueueMatrixEvent` | mautrix-engineer | V2-02 | G2a | todo |
| V2-05 | Expose generic login steps | mautrix-engineer | V2-02 | G2a | todo |
| V2-07 | Feed the history ring | core-engineer | V2-03, V2-06 | G2a | todo |
| V2-09 | Add the Meta canaries | mautrix-engineer | V2-05, O-3 | G2a | todo |
| V2-08 | Make the replay suite a gate | test-architect | V2-03, V2-04, V2-27 | G2a | todo |
| V2-29 | Complete `SpaceService`, `RegisterChats` and invites | server-engineer | V2-13 (invite email: O-8) | G1 | in progress |
| V2-40 | Prove the Go pipeline with a paid eval run | memory-ai-engineer | O-20 | G1 | todo |
| V2-35 | Split the test recipe and record OpenAI's envelopes | test-architect | O-20 | G1 | waiting on O-20 |
| V2-15 | Build `UploadWindow` | server-engineer | V2-13, V2-14, V2-31, V2-32 | G1 | in progress |
| V2-16 | Build the memories API, deletes and edits | server-engineer | V2-15 | G1 | todo |
| V2-17 | Write the processed-set and multi-device race tests | test-architect | V2-15, V2-16 | G1 | todo |
| V2-42 | Report a real crash to Sentry with frames only | server-engineer | V2-30 | G5 | in progress |
| V2-10 | Build the dev client | core-engineer | V2-03, V2-05, V2-12, V2-15, V2-30 | G1 | todo |
| V2-18 | Pass G1: a real message becomes a memory | delivery-lead | V2-10, V2-16, V2-17, V2-30, V1-12 | **G1** | todo |
| V2-19 | Build suggestions and Space search | memory-ai-engineer | V2-16, V2-29 | G4 | todo |
| V2-20 | Tell devices about changes | server-engineer | V2-13, V2-29 | G4 | in progress |
| V2-21 | Spike the iOS timeline | chat-ux-engineer | V2-06 | G3 | in progress |
| V2-22 | Spike the Android timeline | chat-ux-engineer | V2-06 | G3 | in progress |
| V2-24 | Generate snapshots from previews | app-test-engineer | V2-23 | G3 | in progress |
| V2-25 | Pass G2a and G3, then re-plan | delivery-lead | V2-05, V2-06, V2-07, V2-08, V2-09, V2-28, V2-21, V2-22, V2-23, V2-24 | **G2a, G3** | todo |
| V2-26 | Prove the wake path without the Apple account | core-engineer | V2-03, V2-06, V2-12, V2-20, V2-33 | G2b prep | todo |
| V2-74 | Limit heavy builds by a lock, and remove merged worktrees | tooling-engineer | — | — | todo |
| V2-75 | Keep tickets in a CLI tracker, not in one plan file | tooling-engineer | — | — | in progress |
| V2-44 | Pin what the core ships with `go work sync` | tooling-engineer | — | G2a | in progress |
| V2-45 | Make the doorbell a sensitive identifier | core-engineer | V2-20 (its `Doorbell` message) | G2b prep | todo |
| V2-46 | Report the goroutine that crashed, and every signal death | server-engineer | V2-42 | G5 | todo |
| V2-47 | Strip messages from uncaught exceptions | android-engineer | V2-43 | G4 | todo |
| V2-48 | Report the core's own writes to standard output and error | tooling-engineer | V2-32 | G4 | todo |
| V2-49 | Generate SwiftLint's custom rules from named fragments | tooling-engineer | — | G4 | todo |
| V2-50 | Refuse a tools test path that climbs out of its module | tooling-engineer | — | G4 | todo |
| V2-51 | Name the timeline test and the jank harness in add-test | test-architect | V2-22 | G3 | todo |
| V2-54 | Refuse a connection on the content path by its type | tooling-engineer | V2-32 | G4 | todo |
| V2-55 | Name each type role's text style once, in the tokens | contracts-engineer | V2-23 | G3 | todo |
| V2-57 | Compile the iOS packages in the gate | tooling-engineer | — | G3 | todo |
| V2-58 | Send each timeline row's run from the core | core-engineer | V2-23 | G3 | todo |
| V2-59 | Rebuild the sensitive flow rule as backward walks on given | tooling-engineer | — | G4 | todo |
| V2-61 | Fail a design system view with no board | tooling-engineer | V2-21 | G3 | todo |
| V2-63 | Check the server URL each app build produces | tooling-engineer | — | G4 | todo |
| V2-64 | Rerun a test whose go list input changed | tooling-engineer | — | G4 | todo |
| V2-65 | Read the owner's ids from the messages they sent | core-engineer | V2-02 | G2a | todo |
| V2-66 | Rebuild the search index in bounded steps | core-engineer | V2-02 | G4 | todo |
| V2-67 | Bound the reply sheet's message | chat-ux-engineer | V2-23 | G3 | todo |
| V2-68 | Keep bridgev2's read position from every source | mautrix-engineer | V2-02 (sending the PR: O-2) | G2a | todo |
| V2-69 | Clear deleted text from the phone's WAL | core-engineer | V2-02 | G4 | todo |
| V2-70 | Serve the inbox from the core | core-engineer | V2-02 | G4 | in progress |
| V2-71 | Serve a chat's bar from the core | core-engineer | V2-70 | G4 | todo |
| V2-72 | Serve contacts from the core | core-engineer | V2-70 | G4 | todo |
| V2-73 | Give the reply strip the core's quote | core-engineer | V2-23 | G4 | todo |
| V3-01 | Build the iOS app shell | ios-engineer | V2-25 | G4 | todo |
| V3-02 | Sign in on iOS | ftue-growth-specialist | V3-01, V2-12 | G4 | todo |
| V3-03 | Link a network on iOS | ftue-growth-specialist | V3-01, V2-05 | G4 | todo |
| V3-04 | Build the chats list on iOS | chat-ux-engineer | V3-01, V2-70 | G4 | todo |
| V3-05 | Build the conversation on iOS | chat-ux-engineer | V3-04, V2-07, V2-23 | G4 | todo |
| V3-06 | Show suggestions and memory marks on iOS | chat-ux-engineer | V3-05, V2-19, V2-20 | G4 | todo |
| V3-07 | Write the reference modules and recipes | agent-efficiency-consultant | V3-03, V3-05, V2-19 | G4 | todo |
| V3-08 | Prove the chat parity checklist | product-steward | V3-05, V1-23 | G4 | todo |
| V3-09 | Write the iOS device journeys | app-test-engineer | V3-05 | G4 | todo |
| V3-10 | Pass G4: the owner's walkthrough | delivery-lead | V3-06, V3-08, V3-09, V1-23, O-10 | **G4** | todo |
| V3-11 | Build the Android slice | android-engineer | V3-07 | G4 (Android) | todo |
| V4-13 | Run catch-up and long imports in the background | ios-engineer | V3-11 | G5 | todo |
| V4-01 | Build first run | ftue-growth-specialist | V3-11, O-8 | G5 | todo |
| V4-03 | Build billing on the server | server-engineer | V2-13 | G5 | in progress |
| V4-02 | Build the Spaces and billing flow | ftue-growth-specialist | V2-19, V2-29, V4-03, V3-11, O-7, O-8 | G5 | todo |
| V4-04 | Build the memories flow and Study mode | memory-ai-engineer | V3-06, V2-07, V4-13 | G5 | todo |
| V4-06 | Build erasure | server-engineer | V2-16 | G5 | todo |
| V4-05 | Build settings and devices | ios-engineer | V3-11, V4-06 | G5 | todo |
| V4-07 | Ship notifications on Android | android-engineer | V2-26, V3-11 | G5 | todo |
| V4-08 | Build media, chat info and search | chat-ux-engineer | V3-11 | G5 | todo |
| V4-09 | Run the L5 system suite | test-architect | V2-19, V4-06, V4-13 | G5 | todo |
| V4-12 | Stand up production | server-engineer | V4-06, V2-30, V2-42 | G5 | todo |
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
| `mise run nightly` once a day | delivery-lead |

---

## Sprint 1: foundations (exit: check and gate run, seed cases recorded, restore drill passed)

### V1-14 · Record the seed cases from the test number
**Role** mautrix-engineer · **With** device-lab-engineer · **RFC** [§9.2](architecture/rfc-v3.md#92-record-and-replay-replaces-the-hand-written-fake) [§5.3](architecture/rfc-v3.md#53-networks-mautrix-bridgev2-is-the-one-layer)
- **Goal.** The walkthrough defects and the core behaviours exist as recorded fixtures.
- **Notes.** Link a recorder build to the emulator primary as a companion. Record §9.2's seed cases at human pace
  (C130), plus sends of each v1 kind: text, files, images, videos, audio and reactions. Cases that need messages from
  another person run in the owner's session (O-9). The recorder takes companion slot 1. Record
  no poll votes or encrypted reactions until the scrubber has synthetic keys for them (V1-13's `doc.go`), and no
  locations, payments, events or business messages until the security engineer has looked: some of their integer
  fields hold content.
  - The cases the test number records alone are on main, and the tests read them. Left: the cases that need another
    person's messages (O-9). After them, the recorder unlinks from slot 1 and its private originals are deleted.
  - For this ticket's and V1-16's v1 freeze-exception branches, the conformance prompt's "Kind of change" reads: "a v1
    freeze exception, judged against RFC §8.3 by analogy, with connector-runtime/go/localmatrix as the Matrix side;
    its audit is empty by construction. v1's zz_generated.go emits validators but no route or enum constants, so item
    4 is met by a typed call or by dropping the literal." `tools/internal/scope` never sees the v1 module.
- **Done when.** Scrubbed fixtures for every seed case are committed after review.

### V1-16 · Measure the wrong-doorbell rate on Android
**Role** android-engineer · **With** core-engineer · **RFC** [§5.8](architecture/rfc-v3.md#58-notifications) [§16](architecture/rfc-v3.md#16-decisions-locked-2026-11-02) (D7)
- **Goal.** The owner decides on the iOS entitlement from a number, not a guess.
- **Notes.** On today's Android build, add a content-free counter of doorbells by outcome: shown, receipt, read
  elsewhere, muted, own message, undecryptable, timed out. It is a measurement-only exception to the freeze. Run for
  a week with the test number at human pace. Doorbells need inbound messages, which come from O-9. Today's build
  takes companion slot 2 for the week. The counter is on main; the week runs a build of it for the backend the
  owner picks, and ends with `stop-week.sh`, which deletes the stack's data. Its conformance prompt: V1-14's note.
- **Done when.** The rate by reason is reported to the owner, with what it would mean for iOS without the entitlement.

### V1-23 · Prove a free-provisioned install on the owner's iPhone
**Role** device-lab-engineer · **With** ios-engineer · **RFC** [§13](architecture/rfc-v3.md#13-migration-plan) [§16](architecture/rfc-v3.md#16-decisions-locked-2026-11-02) (D7)
- **Goal.** Know exactly what reaches the owner's iPhone before the Apple account exists.
- **Notes.** A side-by-side bundle id on the free Personal Team (O-14), installed with `mise run install:iphone`. Record
  the limits: 7-day profiles, no push, no Sign in with Apple, and whether App Groups and extensions sign.
- **Done when.** The v3 app runs on the owner's iPhone beside v0.x, and the limits are in the commit body.

## Sprint 2: the tracks (exits: G1, G2a, G3)

### V2-27 · Build the replay player and move the recorder into v3
**Role** test-architect · **With** mautrix-engineer (the taps), security-engineer (the scrubber) · **RFC** [§9.2](architecture/rfc-v3.md#92-record-and-replay-replaces-the-hand-written-fake) [§5.2](architecture/rfc-v3.md#52-layout)
- **Goal.** Replays exist before the tickets that prove themselves with them.
- **Notes.** `core/replay` holds:
  - the player, which feeds a protocol library's interface;
  - golden output, with `-update`;
  - the recorder framework and the scrubber, moved from today's core (V1-13). Before the next whatsmeow bump, the
    scrubber plants a phone-shaped integer in every integer field and fails on any survivor outside a reviewed list
    of structure fields (V1-13 review items 4b/4c);
  - today's Noise-level fake, ported for sockets;
  - synthetic message-secret keys in the scrubber, so encrypted reactions and phone edits, which now arrive as
    `secretEncryptedMessage`, can be recorded. V1-14 saw one such edit never acknowledged and redelivered at every
    connect: replay it once the keys exist, and fix it upstream if the cause is there;
  - `core/cmd/devclient`'s first version, ported from today's `mobile/cmd/recorder`: it links to the test number by
    pairing code and, built with the recorder tag, drives one case per run from stdin. It is the one recording path
    (RFC §9.2), and V2-10 grows the same command.

  It adopts V1-13's harness pieces (`compareGolden` with `-update`, the reflective planter in `fill_test.go`), and
  the tap moves into the WhatsApp network package (§9.2 step 1), out of the shared runtime. The `newmc` analyzer then
  joins `analyzers.All`, allowing that package's `recorder_tap.go`. The tap's `recover()` goes (proposal 0002): a
  tap that panics leaves a recording that cannot be committed. A lint then holds every `panic(` in the recorder to a
  schema constant, so a panic message can't carry a recorded value (V1-14's security review). devclient's crash
  output keeps only frames, because a tap's traceback shows integer arguments in hex. It promotes
  `server/logging`'s `frames` to `shared/` for that, rather than copying it (V1-11's conformance review). Before the
  first file with the `recorder` tag lands in `core/`, `workspace.Configurations` gains a recorder build over
  `core/`, because the analysed check fails any file no build compiles (V1-27's security review).

  From V1-14's conformance review: the seed-case readers (`CasePath`, `Cases`, `ReadCase`) move into a package that
  only tests import, listed in `scope.Harness`. devclient takes the login statuses and the linked-account page from
  the generated core API, not from string literals and JSON. The three test helpers that write and approve a seed
  case (`approved`, `toApprove`, review's `main_test`) become one there. A capture holds its `*wa.WhatsAppClient`,
  set once, so no site type-checks the client again. The audit switches on the rules' own `zeroValue` and `mapID`
  results, so the order `isZeroed` before `isIDName` lives in one place (V1-14's last conformance review, declined
  in frozen v1).

  From V1-14's last security review:
  - The id map becomes one-to-one at every width: a keyed permutation that keeps the format, so a number maps the
    same in integers, JIDs and text. The recorded-case check fails on a merge at any width; today it skips values
    under six characters.
  - Above MaxInt64, `unsignedRule` and the review honour `isZeroed`.
  - `msgOrderID` is the phone's message counter and stays zeroed. If a reader ever needs it, write each order's rank
    among the recording's orders, never the value.
  - The leak check walks every folder that holds recordings waiting for a stamp, not only the cases and held ones,
    so the summary the reviewer reads covers everything that will be stamped.

  The harness's checks only ever get stricter (V1-07's security review): `logtest.Holds` squeezes every
  non-alphanumeric run to one space and drops `0x`, catching `% #x`, `%c`, `%o`, `%U`, `%b` and comma-separated
  decimals. httpstub's query words add pass, pwd and credential, and a nameless query pair holding one is refused.

  Until the Matrix side lands, one seed case replays through whatsmeow's interface into a stub sink. The scrubber
  treats the pairing code, the QR text and typed inputs as session material, and goldens show only their length
  (V2-31's core review).

  From V2-27's own reviews, for its remaining list:
  - `core/replay` keeps the framework, and `core/networks/whatsapp` registers WhatsApp's rule set: its event list and
    error kinds, its servers and hosts, and the upstream analyzer's widening. That lands before any second network's
    recorder (D6).
  - When a test outside `core/replay` first reads a seed case, the same change extends the review's sweep to the
    testdata of every package whose tests import `core/replay`.

  Landed at 1df765c7: the player, its goldens, the recorder framework and the scrubber. At 296d75c3: the tap in
  `core/networks/whatsapp`, `newmc` in `analyzers.All`, the panic-constant lint and the recorder build. At 687e692e:
  slice 2, the Noise-level fake in `core/networks/whatsapp/whatsapptest`, which clients reach through whatsmeow's
  public HTTP-client setters, since `socket.URL` is a constant. The tap fetches history only for the account's own
  notifications, under the bridge's background context. Left: devclient (slice 3), then the fake as the player
  (slice 4), and the synthetic message-secret keys. At close, the security engineer extends product.md's T8 text to
  goldens.

  Slice 3 starts with slice 2's reviews:
  - name whatsmeow's and mautrix-whatsapp's history rule (message.go:888, handlewhatsapp.go:332) in the tap's
    comment, and the mautrix engineer decides whether the tap also checks `Backfill.Enabled`;
  - a `logtest.Line(level, msg)` in the harness replaces `core/bridge/upstreamtest`, converting the other three
    hand-written log lines in the same effort (rule of two);
  - review_test's doubled-key stamp repeats a key taken from the stamp itself.

  The chief architect's ruling (2026-11-09): the fake becomes the player, because the player has no permitted way to
  hand events to mautrix-whatsapp (`handleWAEvent` is unexported, and `DispatchEvent` is banned). An upstream export
  is rejected: history blobs and send results answer the connector's own calls, so they need the fake anyway. The fake
  pushes each recorded event as its stanza, encrypting it as its sender under the fake's own keys, and sends
  app-state patches under synthetic sync keys. It answers each call the connector makes from the recording. A bare
  whatsmeow client over it dispatches exactly the recorded events, which also replays ack-level defects such as
  V1-14's unacknowledged edit. It serves event kinds in the order V2-02's cases need, and `Play`'s direct handoff goes
  once the fake serves a case.
- **Done when.** A recorded seed case replays deterministically in `mise run check`, and the scrubber's tests run in
  v3.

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
  - `shared/chatkey.CanonicalID` stops checking `"whatsapp"` and `@g.us`: a shared or per-receiver portal comes
    from bridgev2 (`PortalKey.Receiver`), with the security engineer.

  From V2-06's security review: the core's first log lines arrive through bridgev2's zerolog, whose event methods are
  content sinks since V2-33. The core logs only through an allowlisted logger, promoting `server/logging`'s `Attr` to
  `shared/`. Release builds cap
  upstream's level at Info, because whatsmeow and mautrix log event bodies at debug and trace. The cap alone is not
  enough: Meta's push handling logs the ids it decrypts at Warn (V2-06's second security review). Errors reaching the apps
  through `Sink.Done`, such as `Wake`'s joined connection errors, carry the core's own text or a code, never
  upstream's text with JIDs. gomobile sends Go's `log` package to os_log and standard error on iOS, and to logcat
  (tag GoLog) on Android, through fds 1 and 2. whatsmeow logs every node it sends and receives at Debug, pair-device
  refs among them, so the Info cap also keeps the new SECRET fields out (V2-31's security review).

  From V2-33's security review, preconditions for whichever ticket builds the product's Bridge (this one or V2-03),
  which the security engineer blocks on:
  - `zerolog.Nop()` for the Bridge, dbutil and whatsmeow, in one constructor the analyzer allows;
  - the analyzer refuses `zerolog/log`, `New`, `Output`, `ConsoleWriter`, zeroconfig, lumberjack, journald,
    `exzerolog.SetupDefaults` and `DefaultContextLogger` writes in core, but allows `zerolog.New` into a test buffer in
    `_test.go` files;
  - `DeadlockDetection` stays off (petermattis/goid);
  - the core's entry calls `shared/logging`'s `SetDefault` once, with the core's allowlisted logger, before it builds
    bridgev2, whatsmeow or dbutil. Its test: once the core has started, a `log.Print` and a `slog.Info` carrying a
    marker each come out as the constant line, without the marker (V2-41's security review).

  `core/core/lifecycle_test.go` runs a real `*bridgev2.Bridge` over a test connector, with no seam of our own. core/bridge's
  tests are its second user: they promote it to a harness package, and the `add-test` recipe names it as the L1 shape
  for code that drives bridgev2 (the test architect's ruling).

  From V2-23's security review: `Quote.Message` (`schema/core/v1/timeline.proto`) has no deleted state, and
  `core/store/timeline.go` only fills an empty quote today. The commit that fills real quotes adds `bool deleted`
  ("text is then empty") first, so a reply to a message deleted for everyone never carries its text. Check first
  what WhatsApp on iOS shows there.

  From the chief architect's ruling on V2-27's player (2026-11-09): each defect replay runs against the Noise-level
  fake's socket, never through `Play`'s handoff or `DispatchEvent`. The cases are recorded once devclient lands
  (V2-27 slice 3). Each case's test lands when the fake serves its event kinds, with no skips. L1 tests of the Matrix
  side at bridgev2's seams go ahead meanwhile. The core's startup calls `libsignallog.Setup`
  (`core/networks/whatsapp/libsignallog`) once, routed to the allowlisted logger, before any login connects, because
  libsignal's default logger prints Info and above to stdout. Nothing outside tests calls it yet, so the change that
  first starts the connector does (the mautrix engineer's reviews of V2-27 slice 2).

  Merged at b82298cc: the Matrix side over bridgev2 (rows, receipts, profiles, markup, search deletes, unread through
  `UnreadAfter`), `shared/logging`, `core/bridge/bridgetest`, and the forbidigo ban on `Attr.Err` under `core/` and
  `shared/`. Left, on a fresh branch: `Read` returns a core error with constant text, a ban on building loggers in
  core, `ErrorReason` mapped to a closed set, `secure_delete=on` with a scan test, `IndexText`'s output pinned to the
  latest search migration, `markup.HTML.Scan` refused outside gen/, and the narrower `shared/logging` exclusion. Then
  the defect replays, once the fake serves their event kinds. A chat's first read covering every unread message moved
  to V2-68, a carried bridgev2 patch, and the account's own ids to V2-65 (the chief architect's ruling on item 12).

  From part 2: sending from this app marks earlier messages read in the core but tells the network nothing. The
  product steward found no reliable evidence on whether a WhatsApp for iOS notification quick-reply sends read
  receipts, so it is the owner's call: (a) as Beeper, any send marks the chat read and sends receipts per PU-4, or
  (b) a quick reply leaves it unread. (a) holds provisionally. Retrying a refused read is V2-68's.
- **Done when.** Replay cases for the seven defects on our side (§1.2) pass, and lint shows no forbidden call.

### V2-28 · Fix the history hot loop upstream
**Role** mautrix-engineer · **RFC** [§5.3](architecture/rfc-v3.md#53-networks-mautrix-bridgev2-is-the-one-layer) (rules) [§1.2](architecture/rfc-v3.md#12-five-failure-patterns)
- **Goal.** mautrix-whatsapp's `historySyncLoop` stops hot-looping for everyone, not just for us.
- **Notes.** First check whether upstream's latest release already fixes it. If not:
  1. reproduce it as a replay case through the real Matrix side;
  2. write the fix and the PR text;
  3. carry it in `third_party/patches/` through a `go.mod` replace to a local patched copy, with no published fork.

  The owner authorizes sending the PR (O-2). Two more for the same batch, from V1-13's review: a history-sync parse with
  no side effects (or an MC callback carrying the decoded chunk), which deletes the recorder's copy of
  `DownloadHistorySync`'s decode and its second download; and a typed whatsmeow error carrying the server's code,
  which deletes two parsers of error text.

  More for the same batch, each its own carried patch:
  - mautrix-whatsapp keeps the pin time. It turns a pin into a bare room tag (`handlewhatsapp.go:882`,
    `chatinfo.go:134`), so after a resync pins can't be ordered newest first (the product steward's pins rule).
  - `handleWAMarkChatAsRead` (`handlewhatsapp.go:710`) honours the action's read/unread flag. Today a phone's "Mark as
    unread" arrives as a read receipt. bridgev2 already handles a remote mark-unread (`portal.go:3888`).
  - bridgev2: `RunOnce`'s per-login branch (`bridge.go:162-176`) becomes a `UserLogin` method, so the core's pass is one
    call (the chief architect, from V2-33).
  - bridgev2: a `UserLogin` disconnect that can run more than once. Today the core calls `ul.Client.Disconnect` past
    `UserLogin.Disconnect`'s `sync.Once` (`userlogin.go:543-550`), which skips `StopUnknownErrorReconnect`. Judge it by
    RFC §5.3's steps first.
- **Done when.** The replay case passes with the patch, and the patch is listed with its PR link (or "awaiting O-2").

### V2-68 · Keep bridgev2's read position from every source
**Role** mautrix-engineer · **With** security-engineer, product-steward · **RFC** [§5.3](architecture/rfc-v3.md#53-networks-mautrix-bridgev2-is-the-one-layer)
- **Goal.** A chat's first read in this app tells the network about every message the user hadn't read, through
  bridgev2's own read state.
- **Notes.** From V2-02 part 2: its `startRead` wrote bridgev2's `user_portal` row itself, copying portal.go's receipt
  bookkeeping outside the portal's event lock. With a non-zero `PortalEventBuffer`, two back-to-back reads then lose
  receipts (handlematrix.go:297). The independent mautrix engineer's review (2026-11-09) found no designed way in
  mautrix v0.31.0 or v0.32.0: bridgev2 writes `LastRead` only after relaying a Matrix receipt, never for the user's
  reads on other devices (`handleRemoteReadReceipt`, portal.go:3808-3884) or backfill's mark-read. AGENTS.md says
  never wrap, so the lead dropped it from V2-02. By V2-28's route, as its first carried patch in
  `third_party/patches/`:
  - when `handleRemoteReadReceipt` handles a receipt whose sender `IsFromMe`, set the source login's
    `user_portal.LastRead` to `readUpTo` if it is later, inside the portal's event loop, as `callReadReceiptHandler`
    already does; do the same when a backfill marks the room read;
  - mautrix-whatsapp, with a bridgev2 field such as `FetchMessagesResponse.MarkReadUpTo`: report a backfilled chat's
    read position from its unread count, since backfill.go:502 marks a chat read only when nothing in it is unread.
  The PR text goes on the owner's upstream batch (O-2). Then V2-02's first-read test lands on the patch. The product
  steward's read-receipt answers on V2-02's card shape the test.
- **Done when.** A replay or L1 case shows a chat's first read sending receipts for every unread message, two
  back-to-back reads lose none, and the patch is listed with its PR text.

  From the product steward's parity check (2026-11-09): WhatsApp probably sends a read it couldn't send once the phone
  is back online, about 75% sure. whatsmeow's `MarkRead` sends once, and mautrix-whatsapp only logs a failure, so the
  retry is ours: a read the network hasn't accepted goes out when the login reconnects. Whether it survives an app
  restart waits on the owner's force-quit test. For sends, mautrix-whatsapp's `ImplicitReadReceipts` makes bridgev2
  send a receipt up to each event the user sends (portal.go:891), once sends go through `QueueMatrixEvent` (V2-04).
  Whether a notification quick-reply does the same is the owner's call.

### V2-69 · Clear deleted text from the phone's WAL
**Role** core-engineer · **With** security-engineer (blocking), android-engineer · **RFC** [§5.4](architecture/rfc-v3.md#54-storage-on-the-device)
- **Goal.** Once a deletion the user asked for finishes, no page of core.sqlite or its WAL holds the deleted text.
- **Notes.** From product.md's T12 (security, after V2-02 part 2): `secure_delete` zeroes freed pages, but the WAL holds
  a message's text in the frames of every write to a page that held it, and the core never closes its store, so those
  frames survive restarts. After a chat's or an account's deletion, run `PRAGMA wal_checkpoint(TRUNCATE)`. Set
  `journal_size_limit` on the writer through a connect hook only the writer uses; today one ConnectHook serves the
  readers too, and mattn's DSN has no parameter for it. Test with the store kept open between the write and the delete,
  scanning the file and the WAL. Also a test that reads Android's backup rules, which nothing tests yet (the Android
  engineer).
- **Done when.** The scan finds no sentinel in core.sqlite or its WAL after a deletion, with the store open
  throughout, and T12's pending items shrink to what lies below SQLite.

### V2-70 · Serve the inbox from the core
**Role** core-engineer · **With** contracts-engineer (`MessageSummary`), product-steward · **RFC** [§5.5](architecture/rfc-v3.md#55-the-api-the-apps-use) [§8.4](architecture/rfc-v3.md#84-derived-values-have-one-owner)
- **Goal.** `ObserveInbox` serves the chat list from core.sqlite, so V3-04 draws only what the core sends.
- **Notes.** From V2-52, which this folds in: the core serves only `ObserveTimeline`, so no row carried `initials`.
  `initials` is ready at c747ae8f6 (`core/store/initials.go`, grapheme clusters through `uax29/v2`, MIT), and lands
  with this read, its first caller. Proposal 0015 (docs/proposals/0015-inbox-read.md, branch
  worktree-agent-ace02d607d7ffb0a2) has the design; the chief architect's rulings (2026-11-10), in commit order:
  1. the contracts engineer's `MessageSummary` in schema/core/v1, alone: `sender_name`, `from_me`, `text`, a closed
     media kind, and `deleted` (text empty), used by `InboxPreview.Message` and `TimelineRow.Quote.Message`; status
     stays beside it in the inbox; one core/store function derives the kind from `media_json`;
  2. `chatkey.AccountKey(network, loginID)` beside `Of`, with its own digest domain, computed and never stored;
  3. an observed read takes `now` and returns its next clock instant, and `store.Observe` wakes on a commit, the
     context's end or that instant; `ObserveTimeline` converts in the same commit;
  4. the read, with `initials(title)` set beside `Title`, and the network name from a lookup `core.ObserveInbox` builds
     from its connectors (`GetName().DisplayName`), with no column.
  The product steward's parity answers:
  - CH-1's network badge shows even with one network linked.
  - A timed mute's glyph goes when the mute ends, with no new message.
  - The media kinds, provisional until the owner's phone check: photo, video, voice note (with its length), audio,
    document (its file name), sticker, GIF, contact (its name), location, live location, view-once and poll (its
    question). A caption replaces the word, and each app draws its own glyph and word. mautrix delivers a contact as
    a `text/vcard` file and a poll as text or a poll-start event, so the kind reads those.
  - "This message was deleted", or "You deleted this message" for your own.
  Initials or WhatsApp's silhouette is the owner's call; until they answer, the read keeps initials (V2-23's look).
- **Done when.** A row test per case sets title, initials, preview kind and muted, a timed mute ends with no new
  commit, and the iOS chat list's preview reads the row.

### V2-71 · Serve a chat's bar from the core
**Role** core-engineer · **With** contracts-engineer · **RFC** [§5.5](architecture/rfc-v3.md#55-the-api-the-apps-use)
- **Goal.** `ObserveChat` serves the conversation bar, its avatar's initials included.
- **Notes.** The chief architect's ruling on proposal 0015: `ChatRow` gains `initials` in this read's schema commit,
  filled by `initials`, never before a read fills it. It follows V2-70's shape and clock instant.
- **Done when.** A row test sets the bar's title, initials and status, and the app's bar reads them.

### V2-72 · Serve contacts from the core
**Role** core-engineer · **With** contracts-engineer · **RFC** [§5.5](architecture/rfc-v3.md#55-the-api-the-apps-use)
- **Goal.** `ObserveContacts` serves the contact picker, its avatars' initials included.
- **Notes.** As V2-71: `ContactRow` gains `initials` in this read's schema commit, filled by `initials`.
- **Done when.** A row test sets each contact's name and initials, and the picker reads them.

### V2-73 · Give the reply strip the core's quote
**Role** core-engineer · **With** chat-ux-engineer, contracts-engineer · **RFC** [§8.2](architecture/rfc-v3.md#82-database) [§8.4](architecture/rfc-v3.md#84-derived-values-have-one-owner)
- **Goal.** No app builds a quote. The core decides what a photo, a deleted or an edited message quotes as, and how
  its sender is named.
- **Notes.** The chief architect's ruling on V2-21's conformance review (2026-11-10):
  - The core composes `TimelineRow.Quote.Message` once, in core/store's timeline composition, which composes no quote
    yet.
  - The same composition serves a row's quoted reply and the reply strip. The strip's quote arrives in the core's
    answer for the message being replied to, together with its suggestions.
  - ReplyStrip's init stays as it is on both platforms; only its callers change.
  - Order: the schema commit, then the core's composition, then both platforms' callers.
  - It touches `timeline.go`, as V2-58 does, so sequence the two.
  - V2-21's spike builds one by hand (`SpikeConversation.swift`). That code goes when G3 deletes the spike's
    controls.
- **Done when.** A core test composes each kind of quote, and no Swift or Kotlin code builds a `Quote.Message`.

### V2-74 · Limit heavy builds by a lock, and remove merged worktrees
**Role** tooling-engineer · **With** device-lab-engineer · **RFC** [§10](architecture/rfc-v3.md#10-tooling)
- **Goal.** The Mac stays usable with every ready ticket running, and nobody pauses agents by message.
- **Notes.**
  - In the sprint to 2026-11-10, the lead sent about 40 messages pausing or resuming builders for disk, load or swap.
    It ran about 240 `df`, `du` and load checks, and builders ran another 550.
  - A heavy job (Gradle, xcodebuild, an emulator start, `go test` over the workspace, the gate) takes a slot from one
    machine-wide counting lock, like the gate's own lock. It waits when the slots are taken or free disk is under a
    floor, and it says what it waits for.
  - Slot count and disk floor are constants in the tool, measured on this Mac and stated in the commit body.
  - A merged branch's worktree is removed, with its build output, by the step that merges it.
- **Done when.** Six builders started at once queue their heavy jobs instead of filling the disk. A merge leaves no
  worktree behind.

### V2-75 · Keep tickets in a CLI tracker, not in one plan file
**Role** tooling-engineer · **With** delivery-lead, agent-efficiency-consultant · **RFC** [§11.7](architecture/rfc-v3.md#117-docs-and-memory)
- **Goal.** Each role reads and changes one ticket by command. Progress and scope growth are one command, not a
  script over the plan's history.
- **Notes.**
  - Proposal [0017](proposals/0017-tickets-in-a-cli-tracker.md), accepted by the owner on 2026-11-11.
  - `mise run t` writes one Markdown file per ticket or owner step, in the main checkout's `plan/tickets/`, even
    when run from a worktree.
  - Every ticket that has left the plan comes back from git history as a closed ticket, with its closing commit.
  - Every role file, recipe and doc that points at the plan's table or `### <id>` sections converts in the same
    change.
  - High-risk: it changes how every role finds its ticket.
- **Done when.** `docs/plan.md` holds no ticket. `mise run t progress` gives Sprint 2's numbers by gate, and
  `mise run t ready` lists what can start.

### V2-56 · Bump mautrix-whatsapp to v0.2610.0 with replays
**Role** mautrix-engineer · **With** security-engineer (blocking: the lockfiles and the scrubber), product-steward · **RFC** [§5.3](architecture/rfc-v3.md#53-networks-mautrix-bridgev2-is-the-one-layer) [§9.2](architecture/rfc-v3.md#92-record-and-replay-replaces-the-hand-written-fake)
- **Goal.** The core runs upstream's current WhatsApp connector, proven on the seed replays.
- **Notes.** From V2-27's review: V2-27 pins v0.2609.0, whose requirements are the core's and the seeds' pins. v0.2610.0
  leaves the tap's hook file byte-identical, but brings whatsmeow 0b0a1cdac3e2 (a new `events.NewsletterMilestone`
  for the scrubber's type list, proto changes that kept-fields.golden re-reviews, and store migration
  16-wasa-root-secret.sql), mautrix v0.32.0 (a breaking `GetChatInfoChange`, block/unblock and view-once interfaces,
  panic-recovery fixes), util v0.11.0 and v26.10's behaviour: block/unblock, quoted-reply fill, undecryptable resends
  only as edits, mute not bridged while app-state sync fails, and a fix for "delete for me" in DMs. On its own branch.
  The product steward gets a summary of the behaviour changes. If V2-02 merges first, this converts its code;
  otherwise V2-02 rebases onto it. Security's review of the bump also greps the packages the core links for
  `Logger.Output`, `Logger.Hook`, zerolog/log calls and `exzerolog.SetupDefaults`, which our zerolog rule cannot see
  (V3-07 makes it a recipe step).
- **Done when.** Every seed replay passes on the new pins, the scrubber's lists are re-reviewed, and the product
  steward has the summary.

### V2-03 · Package WhatsApp as a network
**Role** mautrix-engineer · **RFC** [§5.3](architecture/rfc-v3.md#53-networks-mautrix-bridgev2-is-the-one-layer) [§5.2](architecture/rfc-v3.md#52-layout)
- **Goal.** WhatsApp is one small package, and so is every network after it.
- **Notes.** `core/networks/whatsapp` holds:
  - the connector;
  - config overrides golden-diffed against upstream's example config (`pinned_tag`, `archive_tag`, the backfill queue
    on, `max_batches: -1`);
  - the keepalive probe with a 3 s deadline;
  - the recorder tap;
  - at startup, `libsignallog.Setup` called once beside `bridge.Zerolog`, before any login connects, since
    libsignal's default logger prints Info and above to stdout (V2-02). The network's constructor calls it, so no
    WhatsApp bridge exists without it, and a lifecycle test asserts libsignal's logger is ours after start (V2-02's
    security review);
  - each network's config overrides that V2-02's sends need: `outgoing_message_re_id`, `permissions` with
    `send_events` for the user, and `phone_numbers_in_profile`;
  - full sync per chat (on-demand requests to the chat's start), with account-wide full sync as a link-time option;
  - push registration through `PushableNetworkAPI`: WhatsApp's web push pointed at the relay, and
    `DeviceService.SetPushRegistration`;
  - the carried patch from V2-28.

  From the chief architect's ruling on proposal 0015 (2026-11-10): set `private_chat_portal_meta: true`, so a DM
  takes its ghost's name and avatar and follows a rename (`Ghost.updateDMPortals`), with a test that a renamed ghost
  renames its DM's row. The displayname template is ours, since upstream's default puts the push name before the
  number and never uses the saved name. CH-2 rules: the saved name first; otherwise the number with "~" and the
  person's own name; "~" and the name alone when the number is hidden; a business's name when nothing is saved. The
  title changes live when the contact is saved (the product steward).

  The probe is a function of the login, the only thing the network package adds to the lifecycle (RFC §5.6).
  whatsmeow has no public keepalive call, so it may need an upstream change. With V2-27's player, V2-06's half-open
  test becomes a replay case: a WhatsApp socket that goes silent, inside a synctest bubble.

  From V2-27's security review: mautrix-whatsapp brings go.mau.fi/webp, which compiles libwebp 1.6.0's C (for
  outgoing stickers, `pkg/msgconv/from-matrix.go`). When the connector enters a release build, that C enters both
  apps, and T5 requires a proposal for it first.

  From V2-33's reviews:
  - config keeps `unknown_error_auto_reconnect` null, because bridgev2's unknown-error reconnect would reconnect behind
    the lifecycle. A test proves it stays off, and an L1 case shows that an UnknownError state, then `Background`,
    leaves nothing reconnecting;
  - a replay case for WhatsApp's `ResetNetworkConnections`, which doesn't reconnect a client with no open socket;
  - the WhatsApp probe returns when its context ends;
  - unless V2-02 does it, `Start` calls `StartConnectors`, `GetUsersToStart`, `go RunBackfillQueue`, then `PostStart`,
    outside the extension and through exported calls only. `StartLogins` alone starts the backfill queue, and the
    lifecycle never calls it. In the extension, `br.Background = true` goes before `StartConnectors`, as `RunOnce` does;
  - `networks/*.sqlite` opens through core/store's connector with `secure_delete=fast`, not `dbutil.NewWithDialect`'s
    defaults. Its driver is the core's own mattn/go-sqlite3 v1.14.52, through mautrix's sqlite3-fk-wal; ncruces isn't
    in the graph. When the opener lands, `core/core/lifecycle_test.go` opens its file through `sqlitetest.New` inside
    the bubble, and starts its bridge with the product's config rather than by hand (`:189-201`);
  - with the chief architect: `RawData` is the whole doorbell. mautrix-whatsapp reads `data.pn` from it and sends it
    to WhatsApp in an IQ (`client.go:301-303`), and Meta tries to decrypt it as web push and logs the failure. Either a
    server test proves every doorbell holds only the login reference, or RFC §5.6 passes `RawData` `{}` once the core
    has decoded the reference. Check what WhatsApp's `pn` needs first.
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
  emulator primary. V2-06 left the cookies step out of core.v1: this ticket adds it schema-first, modelled on
  bridgev2's `LoginCookiesParams` (its sources, required fields and extract_js), with the contracts engineer. It also
  brings bridgev2's emoji display, select options, and the client_http and webauthn steps as the core's policy needs
  them. bridgev2's display-and-wait carries no expiry, so V2-06 drops `DisplayAndWait.expires_at`; CN-1's countdown
  needs an upstream `ExpiresAt` in bridgev2 and the connectors, drafted here; sending it upstream is the owner's
  call, as for V2-28.

  From V2-31's core review:
  - login steps and inputs live in memory only: never in `core.sqlite`, the outbox, the upload queue, a deferred
    payload or an error, and a login in progress dies with the process;
  - a public URL the connector fixes, such as the cookies login page, gets a NONE field of its own, and `data` is
    never lowered;
  - cookie values are SECRET. Select options may be NONE, but the submitted value stays SECRET.
- **Done when.** A replay links through the generic steps at the core API. The dev client then uses them live
  (V2-10).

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
  keepalive, half-open connections and reconnect, among them a half-open socket replaced within 3 s of `Foreground`,
  which V2-06 and V2-33 proved only against test connectors. Every upstream bump re-runs the suite. V2-27's replay
  golden sits in `core/replay/testdata/whatsapp/`; once the Matrix side replays it, it moves beside its case in
  `core/networks/<network>/testdata/<case>/`, as RFC §9.1's L2 row puts it (V2-27's conformance review).
- **Done when.** All seed cases run in `mise run check` within 30 s.

### V2-09 · Add the Meta canaries
**Role** mautrix-engineer · **RFC** [§5.3](architecture/rfc-v3.md#53-networks-mautrix-bridgev2-is-the-one-layer) [§16](architecture/rfc-v3.md#16-decisions-locked-2026-11-02) (D6)
- **Goal.** Two more networks run through the same layer early, so nothing becomes WhatsApp-shaped.
- **Notes.** The `core/networks/meta` package, for Instagram and for Messenger, logs in with cookies through the
  generic step. Record a few seed cases for each at human pace, with the accounts from O-3, and add them to the replay
  suite. No release work. The core's one bridge becomes a list of bridge-and-probe pairs, and a reset is per network
  (V2-33).
- **Done when.** Instagram and Messenger replays pass through the same Matrix side, with no network check outside
  `core/networks`.

### V2-10 · Build the dev client
**Role** core-engineer · **RFC** [§5.2](architecture/rfc-v3.md#52-layout) [§13](architecture/rfc-v3.md#13-migration-plan) (G1)
- **Goal.** A Mac CLI runs the real core, for G1 and for debugging.
- **Notes.** `core/cmd/devclient`, which V2-27 starts as the recorder, gains receiving, printing chats and messages,
  and uploading windows to staging-v3 through the dev sign-in provider. It keeps the recorder's companion slot, so the
  Mac holds one of WhatsApp's four. It can't import `server/`, so `idtoken`'s `DevIssuer`, `DevAudience` and `SignDev`
  move to `shared/` when it first signs in (V2-12's contracts review). The dev client is the core's one place that
  reveals a SECRET field: through one named function, to the terminal. A sentinel test shows the pairing code stays out
  of its log and its recording (V2-31's core review).
- **Done when.** It links, receives a live message and uploads a window to staging-v3.

### V2-29 · Complete `SpaceService`, `RegisterChats` and invites
**Role** server-engineer · **RFC** [§7.6](architecture/rfc-v3.md#76-spaces-sharing-and-the-suggestion-cache) [§7.7](architecture/rfc-v3.md#77-identity-devices-billing-push-and-email) [§7.9](architecture/rfc-v3.md#79-api)
- **Goal.** The server side of Spaces is whole before the flows that use it.
- **Notes.** It covers:
  - `RegisterChats`: canonical chats, which doorbell routing and Select All need. It carries the account's own id,
    which the staging phone-number bypass (BI-8) checks;
  - the rest of `SpaceService`: invites and links, `RequestToJoin`, `AcceptJoinRequest` and `DeclineJoinRequest`
    with pending requests in `GetState` (SP-5), the billing authz actions (SP-6), join, leave, remove, roles, transfer, delete, usage, and pausing,
    resuming and continuing history;
  - invite email through Resend, with `deferred` retries, once O-8 provides the account;
  - deleting a cancelled Space's state after 30 days (BI-6).

  From V2-13's reviews:
  - Unassign under Select All writes the explicit list (registered chats less the deselected) in one transaction,
    which freezes it (RFC §7.6, C55), replacing V2-13's FailedPrecondition;
  - an unforgeable `authz.Grant` that every write to the guarded tables takes, so no package but authz can grant. Since
    V2-60 it carries `At()`, the instant Check decided at, which stamps those writes; making Space, Role and SelectAll
    unexported, with getters, leaves the zero Grant as the only one another package can write (V2-60's security
    review), and closes T11's review-only residual by type;
  - every write that removes access answers once the bucket holds it (`server/replica`'s Landed wait), each with a
    test, Select All off among them (T9);
  - a membership change bumps every member's state version;
  - BI-8's id check lifts `config.Load`'s refusal of the bypass beside Apple or Google; `server/fly.toml`'s comment
    follows;
  - Assign, Unassign and Select All off are rate-limited, since each nudges a control.db copy;
  - with the contracts engineer: codegen's read limit counts a `string.uuid` as 36 bytes, and `services_test` takes its
    routes from codegen rather than building each by hand;
  - `add-test` names `authztest` and `apitest.Admitted` beside `replicatest`.

  From the chief architect's ruling on V2-23's tokens (2026-11-08), with the contracts engineer, the schema commit
  first: a Space's colour is an enum in `schema/api`, stored as RFC §8.2 describes. `tools/codegen/tokens` refuses a
  `color.content.space` key the enum's stored names lack and an enum case with no token, and generates each app's
  lookup from case to fill and ink. Until the owner says who picks a Space's colour, the creator picks it and the
  server gives a new Space the first one when none is chosen.

  From V2-11's security review: under Select All the phone plans every chat it holds, but the server assigns only the
  chats a device has registered. So any state version bump releases each refused chat, which sends one window again
  and is refused again. With the core engineer: under Select All, the core plans only chats the server knows are
  registered, or releases a held chat only when that chat's own assignment changes.
- **Done when.** L4 tests cover every SP-6 rule, including that the last owner cannot leave.

### V2-40 · Prove the Go pipeline with a paid eval run
**Role** memory-ai-engineer · **RFC** [§7.5](architecture/rfc-v3.md#75-ai-pipeline)
- **Goal.** Today's extraction quality, in Go, proven by today's evals.
- **Notes.** V2-14 ported the pipeline, the gateway and the eval runner, but made no paid run on the merged code. Once
  O-20 is answered, run the evals once through `*llm.Gateway` at today's thresholds. A dry run is free. Record the
  cost per 1,000 messages and per suggestion. Round 1's partial runs put a case at 118.6 micro-USD for extraction
  (v1: 88.2) and 103.8 for replyability (v1: 91.6). One difference from v1 stays: no guard refuses an oversized
  request, so OpenAI refuses it, since ingest bounds what it sends.
- **Done when.** The evals pass at today's thresholds, with the cost in the commit body.

### V2-15 · Build `UploadWindow`
**Role** server-engineer · **With** memory-ai-engineer · **RFC** [§7.3](architecture/rfc-v3.md#73-work-model-the-device-is-the-durable-queue)
- **Goal.** One request turns a window into memories, and work is never lost or done twice.
- **Notes.** It covers:
  - admission: a per-Space quota reservation under a mutex, a byte budget, and `ResourceExhausted` with a retry time.
    The budget counts body bytes up to the read limit, since a full JSON window peaks at about 40 MB in memory;
  - a single-flight map, and `committed_windows`, both keyed by (tenant, `window_key`): a chat's other party knows
    every input of a live window's key, so a global key lets them pre-commit it and drop the victim's window;
  - the boundary recomputes `window_key` from the upload and rejects a mismatch;
  - detached processing per (tenant, chat) lane;
  - the processed set and `deleted_source`;
  - the tenant transaction with its receipt, then the idempotent control transaction;
  - a receipt replay after a crash;
  - a receipt stores its commit time and becomes the acknowledgement only once both replica sets' `Through` is past
    it; until then the answer carries `next_at` (RFC §7.2, §7.3; V1-12's review);
  - from V2-60's security review: `authz.Check(Process)` reads the clock itself when the request arrives, and the
    detached work stamps what it writes from that Grant's `At()`, never a window's or a client's time;
  - from V2-14's security review: a deadline on `ingest.Process`; the gateway gets a client with no Transport; the
    query embedding `ContextFn` receives is never stored or logged, since it is derived from raw text; and a decision,
    with the contracts engineer, on the sensitivity of `Window.Names`, since display names go into prompts;
  - from V2-30's security reviews: the first code to open a tenant file for a request's user passes a user type that
    can't be empty, or `TenantPath` takes the session's user type. An empty user would write `tenants/.db`, which the
    next pass copies, and every later restore then refuses the bucket, so after a host loss the server doesn't boot
    until that key is deleted;
  - with the contracts engineer: a surrogate-pair JSON escape takes 12 bytes, but the generated read limits allow 6
    per rune, so a window full of such runes can be refused below its schema's bound (V2-31's security review);
  - from V2-11's security review: the core trusts `retry_after_ms` (RFC §8.3), and its 1 s floor is now only the
    schema's `gte 1000`. So a test proves the handler never answers under 1000, or a bad answer makes phones
    re-upload in a tight loop.
- **Done when.** L4 tests cover a duplicate upload, a restart between the two transactions, a quota refusal, and a
  restore whose tenant copy is older than `control.db`'s.

### V2-16 · Build the memories API, deletes and edits
**Role** server-engineer · **With** memory-ai-engineer · **RFC** [§7.3](architecture/rfc-v3.md#73-work-model-the-device-is-the-durable-queue) [§7.9](architecture/rfc-v3.md#79-api)
- **Goal.** Memories can be listed, searched and traced to sources, and a source change invalidates exactly what cites
  it.
- **Notes.** `MemoryService` covers List, Search, BySources and Delete. `ChatService` covers DeleteSource, Remember and
  ClearMemories. An edit re-extracts. A delete invalidates the memories that cite it, in the chat's lane. With the
  core engineer: the core's `EditPart` and `DeletePart` bump a change seq the upload planner reads, since today an edit
  or delete rewrites a row and leaves no mark of what changed (C10; V2-02's security review).
- **Done when.** L4 tests cover delete, edit and Remember.

### V2-17 · Write the processed-set and multi-device race tests
**Role** test-architect · **With** server-engineer · **RFC** [§9.1](architecture/rfc-v3.md#91-tiers) (L4) [§7.3](architecture/rfc-v3.md#73-work-model-the-device-is-the-durable-queue)
- **Goal.** The races of the window path are proved closed before G1.
- **Notes.** Two devices uploading the same chat; a duplicate upload joining the run in flight; a delete racing a
  window in the chat's lane; a restart between the two transactions. Use the harness clock, with no sleeps. The
  suggestion cache's epoch races belong to V2-19.
- **Done when.** Each test fails if its guard (the processed set, the single-flight map, the lane or the receipt) is
  removed.

### V2-59 · Rebuild the sensitive flow rule as backward walks on given
**Role** tooling-engineer · **With** security-engineer (blocking) · **RFC** [§7.4](architecture/rfc-v3.md#74-content-handling-and-isolation) [§10.3](architecture/rfc-v3.md#103-the-rule-ladder)
- **Goal.** One definition of what a variable holds serves every analyzer, the T7 flow rule included.
- **Notes.** The chief architect's ruling on V2-41 (2026-11-09): every sink asks a backward question ("does this
  argument hold a revealed value?"), so sensitive's forward marks in spread.go and taint.go, and what V2-41 leaves of
  index.go, become backward walks on `tools/internal/given`. Each sink becomes a walk: another package's call or
  struct field, a package variable, a channel, an exported return. Each kind of reveal (content, secret) gets its own
  walk, which replaces the marks. It is a redesign of a T7 rule, so it gets its own review; the queue-37 ruling serves
  as its proposal at any size. From the chief architect's ruling on V2-41's API: two pieces only spread and taint need land here. One is
  `Index` recording a buffer's write methods. The other is a fold over every leaf
  (`Leaves(x, func(ast.Expr))`), with `Untrusted` built on it, for taint's set of marks. From V2-41's security review
  (A2): binary writers stay allowed at the write, because `core/replay` and the boundary move data with them, so the
  sink side catches them. Report a sink argument whose walk reaches `proto.Marshal`, `MarshalOptions.Marshal` or
  `MarshalAppend` of an opaque or content message, and treat `*anypb.Any` as opaque.

  From V2-41's round-3 security review, each with a case (none is a regression; product.md's T3 names them):
  - Count a foreign error stored in an exported field of the content path's own struct, directly or through an open
    method's receiver, as a place it may leave, as `Stored`'s `o.Err = io.EOF` already counts for another package's
    field (a case in handsback.go).
  - A conversion or assignment into one of the package's struct types from a different struct type opens the target's
    fields (`slots.Of` gives both types). Today `c := clean(raw{err: foreign}); return c.err` passes.
  - An Open walk misses a write through a copied pointer (`q := p; *q = x`), because `handBack` reads only the
    pointer's own writes.
  - The flow rule uses `Index.Opened` at each call, judging an argument given to an open parameter.
  - From its conformance review: `Index.root` and sensitive/reads.go's `root` differ only on package variables, `&` and
    method selections, and sensitive/index.go's `values` is `Index.Valued` plus test files' calls. Convert both when
    spread and taint move.
  - From V2-62's security review, at low priority: slots finds no place for a map or channel whose type is a type
    parameter (`M ~map[any]bool`, `C ~chan any`), since `Underlying()` gives the constraint. Use the constraint's
    single term, promoting decoded.go's `terms` under the rule of two.
- **Done when.** sensitive's and content's marked testdata pass unchanged, spread.go and taint.go are gone, and the
  security engineer has ruled on every verdict that changed.

### V2-61 · Fail a design system view with no board
**Role** tooling-engineer · **With** chat-ux-engineer · **RFC** [§9.3](architecture/rfc-v3.md#93-ui-verification) [§10.3](architecture/rfc-v3.md#103-the-rule-ladder)
- **Goal.** No design system view ships without a board, so every one has a snapshot the art director sees.
- **Notes.** The chief architect's ruling on V2-21 (2026-11-09) is this check's proposal. tools/catalogue's arch test
  also fails when a public `View`, `UIViewRepresentable` or `UIViewControllerRepresentable` declared in DesignSystem has
  no `<Name>Board` that the catalogue lists. Motion/ and Catalogue/ are left out, since a motion primitive has no look
  of its own. Android's twin, under the rule of two: a Konsist rule that every public designsystem `@Composable` has
  a `@Preview`, without which Roborazzi's scanner never draws it. Each lands with its retroactive fix and marked cases.
- **Done when.** Both checks fail a board-less public view in a marked case, and pass on main.

### V2-63 · Check the server URL each app build produces
**Role** tooling-engineer · **With** security-engineer (blocking) · **RFC** [§10.3](architecture/rfc-v3.md#103-the-rule-ladder)
- **Goal.** No app build talks to the server over plain http except a dev build over loopback.
- **Notes.** From V2-11's tooling review: each round found one more route a URL takes into a build (mise's `[vars]`,
  build-logic's conventions, next an `.xcconfig` through `-xcconfig` or project.yml's `configFiles`). Check what each
  build produces instead: the built Info.plist's `TelephoneServer`, and the generated `BuildConfig.SERVER_URL`. Then
  `tools/tasks_test.go`'s input rules can shrink to what the output check cannot see. Also from that review:
  `varsTemplate`'s `[^}%]*` stops at a `}` or `%` inside a template's own string, so such a template is neither filled
  in nor refused. Find each template by its close, then refuse any that names `vars`.
- **Done when.** A marked case of each build type fails on a plain http URL from any input, and main passes.

### V2-64 · Rerun a test whose go list input changed
**Role** tooling-engineer · **RFC** [§10.3](architecture/rfc-v3.md#103-the-rule-ladder)
- **Goal.** No tools test passes on a cached result after a file it reads through go list changed.
- **Notes.** V2-53 (merged at 2928e8ed) reruns, uncached, only the tests that call `packages.Load`. Its probe found
  the rest of the class: tests that run go list over testdata are just as stale. tools/workspace's `TestList` misses
  an in-place edit, since go list only stats the folder, and an analysistest test misses a new fixture file.
  `tools/uncached`'s `Loading` doc names the gap. Also: the lint fixture accepts a line that has an extra gofmt
  finding beside the expected one, so each line's findings should match its marks exactly.
- **Done when.** An in-place testdata edit and a new fixture file each make the next `mise run check` rerun the test
  that reads them, and a fixture line with one unmarked finding fails.

### V2-65 · Read the owner's ids from the messages they sent
**Role** core-engineer · **RFC** [§5.4](architecture/rfc-v3.md#54-storage-on-the-device) [§8.4](architecture/rfc-v3.md#84-derived-values-have-one-owner)
- **Goal.** A chat's `self` comes from the rows bridgev2 already marked as the owner's, with no second copy stored.
- **Notes.** The chief architect's ruling on V2-02's item 12 (2026-11-09):
  - Main replaced InsertAccount with `Account(network, login_id)`, so nothing writes `account.self_id`, which V2-11's
    memory windows read.
  - bridgev2 gives no own id per login, but every message row has `sender` and `from_me`, bridgev2's own decision
    (core/bridge/write.go). `schema/api/v1/chat.proto`'s `self` is the distinct non-empty `sender` of the chat's
    `from_me` rows. A phone-number id and a LID both show up, and a chat the owner never wrote in has none, rightly.
  - Add that query in core/store/queries.sql, and fill `req.Self` from it in core/store/window.go's `Read`.
  - Drop `a.self_id` and the `JOIN account` from DueUploads.
  - A migration, numbered after V2-02 part 2's 0007, drops `account.self_id`.
  - Add no index unless a measured upload is slow.
  - V2-11's tests seed `from_me` rows instead of `self_id`.
  - The commit body cites the ruling.
- **Done when.** A window's `self` holds every id the owner sent from, an unwritten chat's is empty, and no `self_id`
  remains.

### V2-66 · Rebuild the search index in bounded steps
**Role** core-engineer · **With** security-engineer · **RFC** [§5.4](architecture/rfc-v3.md#54-storage-on-the-device)
- **Goal.** A change to the search index never re-indexes a phone's whole history at startup.
- **Notes.** From V2-02's second security review: migrations 0004 and 0007 each re-index every message, which costs
  nothing while no shipped file holds history. research/2026-10-03 rules out an unbounded rebuild at startup. Once
  files with history exist, a change to IndexText rebuilds in bounded, resumable steps, and search stays correct
  meanwhile.
- **Done when.** A migration test over a large file shows startup bounded, and an interrupted rebuild resumes.

### V2-67 · Bound the reply sheet's message
**Role** chat-ux-engineer · **With** art-director, contracts-engineer (the count token) · **RFC** [§6.5](architecture/rfc-v3.md#65-design-system)
- **Goal.** The composer stays visible whatever message the reply sheet answers (SU-3).
- **Notes.** From V2-21's round 2: ReplySheet has no height limit. A 718 pt message pushed the composer off-screen and
  squeezed the list to 0, which makes the spike's jump test flaky when the newest message is long. The art director's
  design (2026-11-09) goes in ReplySheet itself on both platforms (C139), never in a screen:
  1. The message clamps to a line-count token (4 lines of its body type) and ends in an ellipsis.
     - VoiceOver and TalkBack read the whole text.
     - Tapping it shrinks the sheet to the reply strip.
     - A real reply keeps the quote's own limit.
  2. The sheet never exceeds the room between the conversation bar and the composer, which the screen proposes as the
     bottom inset.
     - Past that height, the options scroll inside the sheet, with the header and Ask pinned.
     - Drag-to-shrink follows each platform's nested scroll.
- **Done when.** A board with a long message shows the composer on both platforms at the largest text, and the art
  director passes it.

### V2-42 · Report a real crash to Sentry with frames only
**Role** server-engineer · **With** security-engineer (blocking), tooling-engineer (the `processes` exemption) · **RFC** [§7.4](architecture/rfc-v3.md#74-content-handling-and-isolation) [§7.10](architecture/rfc-v3.md#710-deployment-and-operations)
- **Goal.** A crash shows in Sentry with its frames and nothing else, not only as a restart.
- **Notes.** Merged at ce405b96: the crash monitor, `harden.Trimmed` checked by `sentry.New`, RFC §7.4's line and
  §8.3's "Machine and build → server" row. The drill fixes merged at 2b44b039, and the drill from main passed (run
  drill-20261108-162107: `crashed` at 16:36:11 UTC, frames only, its copies purged). Left: the owner's look in Sentry.
- **Done when.** The drill crashes a server for real on Fly (SIGQUIT from the agent, no hook), and Sentry shows one
  `crashed` event with frames and no text.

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
    and coverage. The memory index is the second FTS5 table, so `core/store/search_test.go`'s check that the
    `tokenize` literal is `searchtext.Tokenizer` moves into `tools/storecheck` for every table (V2-01's review);
  - the cache with epochs and conditional writes. A restore empties it, since its rows may cite memories newer than
    their tenant file's copy (RFC §7.2);
  - Get, Generate and Ask. Ask is private and never cached;
  - insert-only replyable flags, and the watermark;
  - one L4 race test per S06 trigger (§7.6);
  - from V2-13's security review: `access_epoch` moves in the same transaction as each assignment or Select All change,
    and the search asks `authz.Check(ReadMemories)` for each member's chat before it opens their tenant file, with a
    test that an unassigned chat's memories are never read (T11's pending note);
  - from V2-23's conformance review: when suggestions land in `schema/core`, their type lands first, and the design
    system's hand-written option types (Android's `ReplyOption` in `ReplySheet.kt`, iOS's `Option` in
    `ReplySheet.swift`) take it instead. The sheet's target comes with them from the core: today the Android
  conversation picks the newest row from someone else itself (`ConversationScreen.kt`).
- **Done when.** Evals pass, and each race test fails if its epoch or conditional write is removed.

### V2-20 · Tell devices about changes
**Role** server-engineer · **RFC** [§7.8](architecture/rfc-v3.md#78-how-devices-learn-of-server-changes) [§7.7](architecture/rfc-v3.md#77-identity-devices-billing-push-and-email)
- **Goal.** Devices learn of server changes without polling, and no doorbell is lost to a restart.
- **Notes.** `GetChatState` with versions. Durable, coalesced doorbells through `deferred`: at most one per device and
  login per 10 s, each with its own collapse id. The `/push/<secret>` relay keeps nothing of the push, and its
  secret is stored hashed and looked up by hash. A generated `Doorbell` message in `schema/` names the login reference,
  or none for the server's changes, under one key in both APNs's and FCM's payloads. That key is not `data`, which
  mautrix-whatsapp decodes as an object. With the core engineer: the core's push registration mints each login's
  reference at random, never from the network's account id, and keeps the mapping in `core.sqlite`. The FCM sender
  now; the APNs sender in V4-14. As the first `deferred` kind lands, `kind` becomes a stored enum (§8.2) with a
  generated CHECK, and each kind's payload a generated message that `tools/sensitivity` holds to no CONTENT or SECRET field.

  Before the FCM sender rings a gateway token, the device proves it holds it: the server sends a challenge doorbell
  and the device echoes it. Only a proven registration may take a token from another user's device, which also lifts
  V2-12's refusal of a phone whose previous account never signed out (V2-12's security review; the security engineer
  reviews).

  `/push/<secret>` is the first plain route admitted without a session, unless V4-03's store webhooks land first. That
  route reads its body through `http.MaxBytesReader`. Its path carries a secret, as a web push endpoint's does, so the
  server logs its route pattern, never `r.URL.Path` (V2-31's and V2-30's security reviews). Since V2-60, GetState's
  ETag is a digest of the whole answer, user id included, so no two users share one.
- **Done when.** L4 tests show a doorbell surviving a restart and coalescing a burst.

### V2-21 · Spike the iOS timeline
**Role** chat-ux-engineer · **With** ios-engineer · **RFC** [§6.4](architecture/rfc-v3.md#64-the-chat-timeline) [§13](architecture/rfc-v3.md#13-migration-plan) (G3)
- **Goal.** Choose the iOS list that never jumps, on measurements.
- **Notes.** Compare a `UICollectionView` (diffable data source, `UIHostingConfiguration` cells) with SwiftUI
  `LazyVStack`, on the generated fake diff stream. The stream has 10,000 mixed rows, prepends, inserts and sends,
  plus the keyboard and the reply sheet. Measure with XCTest scroll metrics.

  The collection view leads on numbers: while the stream plays, it takes 1.96 s of CPU against the stack's 5.98 s, and
  63.8 MB against 86.5 MB.

  Rounds 2 and 2b merged at 228e2098; the art director passed the board. They brought:
  - only each update's changes applied;
  - a frame-by-frame glide through Motion;
  - the meter, which reads trailing from the view tree with no copy of the spring;
  - one bottom offset and one frame rate;
  - rows drawn from the feed;
  - the reply's sheet and strip switched through ContentSwitch;
  - CollectionTimelineBoard, with a run.

  Its jump test fails: 11 moves of 0.5–0.8 pt during glides. The chief architect's P5 ruling (2026-11-09) keeps the
  offset written after layout.

  Left, in one quiet window (load under 4):
  - the meter samples after Core Animation's commit, to tell the list from two display links;
  - the `invalidationContext` variant, run once;
  - three runs each, then the fling tables. `sheet-close` now measures sheet to strip.
  - the art director's recordings of the reply switching (none to sheet, sheet to strip and back, a drag down), at
    the default and the largest text, with the rows held still through each change.
  If the moves persist, the systems debugger traces them and the device-lab engineer runs the test on a device.
- **Done when.** One implementation is chosen with numbers, and no visible row moves without animation.

### V2-22 · Spike the Android timeline
**Role** chat-ux-engineer · **With** android-engineer · **RFC** [§6.4](architecture/rfc-v3.md#64-the-chat-timeline)
- **Goal.** The same bar on Android.
- **Notes.** `LazyColumn(reverseLayout = true)` with `animateItem()`, `imePadding()` and `imeNestedScroll()`. Measure
  with Macrobenchmark `FrameTimingMetric`.

  Merged at dbe873b6, 704dea83 and 47b2a512. V2-23 converted the timeline to its components (92e1e9a6), and the art
  director passed it. Merged pieces:
  - the timeline;
  - the jank harness on the fake stream;
  - the benchmark build's own app id, named from the build logic;
  - the check that the measured APK's id ends in a non-empty `BENCHMARK_SUFFIX`;
  - the desugar_jdk_libs licence row;
  - designsystem's glide, with detekt's ban on every other animated scroll;
  - a short chat that starts at the top (`Arrangement.Top`, RFC §6.4).

  Left, in one quiet window (load under 4, or a phone):
  - the jank run on the converted timeline (`mise run test:android-jank`, 5–10 minutes). `TimelineJankBenchmark`
    compiles but has not run since the conversion.
  - the art director's two motion recordings before the owner sees the flow: a send in a short chat, and the send
    that first fills the view.
  - the reply sheet shrinking to its strip, recorded beside V2-21's, so the art director can rule on R-12.
- **Done when.** Jank is within the platform budget on the same stream.

### V2-24 · Generate snapshots from previews
**Role** app-test-engineer · **RFC** [§9.3](architecture/rfc-v3.md#93-ui-verification) [§9.1](architecture/rfc-v3.md#91-tiers) (L3)
- **Goal.** Every preview is a snapshot test, so no test asserts a pixel.
- **Notes.** Roborazzi on the JVM per merge; swift-snapshot-testing nightly and on demand. Accessibility audits at the
  default and largest text. The changed images are what the art director reviews.

  From V2-22's last round: ConversationScreen's and ChatsScreen's previews use `@PreviewLightDark`, so the
  conversation has no largest-text image (RFC §9.1's L3 row). Either move them to `@BoardPreviews`, or have the
  `add-snapshot-test` recipe say how a feature screen differs. Settle it with the chief architect.
- **Done when.** Changing a token produces a reviewed snapshot diff on both platforms.

### V2-25 · Pass G2a and G3, then re-plan
**Role** delivery-lead · **With** chief-architect; art-director judges · **RFC** [§13](architecture/rfc-v3.md#13-migration-plan)
- **Goal.** Confirm the core and the timeline before building the slice.
- **Notes.** G2a: the replay suite shows every walkthrough defect fixed, and lint is clean. G3: the spike evidence, the
  jank numbers and the art director's pass. Show the owner the UI rules D13 proposes to replace with system defaults,
  one by one, with evidence. Then re-plan Sprints 3–4 in this file, and tell the owner. The jank budget for both
  platforms, provisional until the test architect confirms it: on the full fake stream, frameOverrunMs P99 ≤ 0 (at
  most 1% late frames) and no frame over 700 ms. V2-22 met it only in its two iterations on a quiet host, so G3 takes
  one full run on a quiet host (load under 4) or a phone, on each platform.

  From V2-21's conformance review: once G3 passes, the iOS spike's control list (StackTimeline) is deleted, with the
  probe plumbing only it needs. Before G3's full run, the test architect gives the `add-test` recipe an iOS
  jank-harness template that waits on the harness's readout, not the clock, and finds controls by label and role.
- **Done when.** Both gates have evidence, and this plan is updated.

### V2-26 · Prove the wake path without the Apple account
**Role** core-engineer · **With** systems-debugger, ios-engineer · **RFC** [§5.8](architecture/rfc-v3.md#58-notifications) [§5.6](architecture/rfc-v3.md#56-lifecycle-and-background)
- **Goal.** Everything about push that can be proved before the Apple account, is.
- **Notes.** It covers:
  - a doorbell `Wake` from FCM on Android, and in the dev client (§5.6, §5.8): it runs only the login the doorbell
    names, and nothing of a network's push reaches the phone. Relaying Meta's push ciphertext unchanged would change
    NO-4, so that is the owner's call. A doorbell on Android never goes into WorkManager's `Data`, which is saved to
    disk (V2-06's security reviews);
  - no adaptor picks a `Wake` deadline. The first whose OS hands it no number (FCM, WorkManager, the extension's
    ~30 s) brings Wake's conversion, with the contracts engineer: the core bounds a `Wake` that states none, with one
    constant per mechanism if their measured budgets differ (§5.6);
  - from V2-06's systems review: whether a doorbell ends a running grace or refresh, as `Foreground` does. The notify
    pass reads the store, not only the offline-sync stream, because under `SynchronousAck` WhatsApp does not resend
    what the live connection already acked;
  - with the mautrix engineer, track N's count of pushes WhatsApp redelivers or delays once no `pn` is answered.
    mautrix-whatsapp's `ConnectBackground` fails on empty `RawData`; no refresh calls it, and sending the fix
    upstream is the owner's call, as for V2-28;
  - how `Start` learns it runs in the extension's process, so it sets `Bridge.Background` and runs no backfill
    queue, disappearing-message loop or `PostStart` (V2-33), with the contracts engineer;
  - a desktop harness, held to about 24 MB, that measures `Wake` on the full bridge stack;
  - the extension target building;
  - simulated pushes on the Simulator, where Xcode supports them;
  - the gate that lets `Background` and `Wake` answer with no transaction open: one gate in the core's SQLite
    connector over core.sqlite and networks/*.sqlite, held from `Background`'s quiesce to the next `Foreground` or
    `Wake`, and §5.8's owner lock (RFC §5.6). Its harness: once either answers, a second process's
    `PRAGMA wal_checkpoint(TRUNCATE)` with `busy_timeout` 0 gets busy=0 on every file in the data directory.
- **Done when.** Android notifies through v3's `Wake`, and the memory number is reported against the extension's limit.

### V2-35 · Split the test recipe and record OpenAI's envelopes
**Role** test-architect · **With** agent-efficiency-consultant · **RFC** [§9.4](architecture/rfc-v3.md#94-rules)
- **Goal.** Each kind of test has a recipe within its cap, and OpenAI's fakes are built from recorded envelopes.
- **Notes.** The recipe split, goldentest, httpstub's checked exchange and the alert proofs landed (1a8e176f). What's
  left waits on O-20: record a structured answer, an embeddings answer and one cut short by `max_output_tokens`, on
  synthetic input, then build `httpstub.Answer` and `Embeddings` from them, and record `insufficient_quota`. The first
  OpenAI cassette brings the httpstub stamp rule and T8's cassette row. Until then, agents.md's "Not built yet" names
  the interim: OpenAI's answers are hand-built in `shared/httpstub/openai.go`.
- **Done when.** No hand-built OpenAI envelope is left where a recorded one exists.

### V2-44 · Pin what the core ships with `go work sync`
**Role** tooling-engineer · **With** security-engineer · **RFC** [§10.2](architecture/rfc-v3.md#102-one-task-runner)
- **Goal.** A bump in `tools/` or `server/` never silently changes the core the apps ship.
- **Notes.** In workspace mode, x/crypto v0.58.0, x/net v0.61.0 and x/text v0.43.0 reach the core from tools' x/tools
  v0.52.0, and x/sys v0.49.0 and go-isatty v0.0.24 from server and tools (V2-33's security review). `go work sync`
  writes them into `core/go.mod`, so the core's own go.mod pins what ships. A check proves the sync stays a no-op.
  Its go.sum diff goes to the security engineer.
- **Done when.** `core/go.mod` names every module the core's build selects, and changing a tools requirement that
  moves the core fails `mise run check`.

### V2-45 · Make the doorbell a sensitive identifier
**Role** core-engineer · **With** security-engineer, contracts-engineer · **RFC** [§5.6](architecture/rfc-v3.md#56-lifecycle-and-background) [§5.8](architecture/rfc-v3.md#58-notifications)
- **Goal.** A doorbell can't reach a log, an error or a report (NF-12).
- **Notes.** At the boundary, the doorbell becomes a `shared/sensitive` identifier type: `String`, `Format`,
  `MarshalJSON` and `MarshalZerologObject` redact it, and only `RawData` reveals it. The content analyzer's sinks
  refuse IDENTIFIER fields (V2-33's security review).
- **Done when.** A test logs, formats and marshals a doorbell and finds no byte of it, and lint refuses an IDENTIFIER
  field at a sink.

### V2-46 · Report the goroutine that crashed, and every signal death
**Role** server-engineer · **With** security-engineer (blocking) · **RFC** [§7.4](architecture/rfc-v3.md#74-content-handling-and-isolation) [§7.10](architecture/rfc-v3.md#710-deployment-and-operations)
- **Goal.** A crash report shows the goroutine that crashed, and no death goes unreported.
- **Notes.** From V2-42: after a fatal error or a signal, the runtime prints the crashing goroutine first, but the
  monitor keeps the tail of the output. Keep its head as well, and report that goroutine's frames. On Linux, raise
  the crash pipe to 1 MiB with `F_SETPIPE_SZ`, and log a signal death, such as an OOM's SIGKILL, as an Error.
- **Done when.** A test crash on a busy server reports the crashing goroutine's frames, and a killed server logs one
  Error line.

### V2-47 · Strip messages from uncaught exceptions
**Role** android-engineer · **With** security-engineer (blocking), ios-engineer · **RFC** [§7.4](architecture/rfc-v3.md#74-content-handling-and-isolation)
- **Goal.** An uncaught exception reaches a crash report with its class and frames, never its message.
- **Notes.** From V2-43's security review: library exceptions quote their input (Kotlin's `NumberFormatException`, a
  Foundation or UIKit exception's reason), and the apps' lint reads only our own code. On Android a default handler
  swaps in copies with no message: the class through a no-arg constructor or a fixed wrapper, with frames, causes and
  suppressed exceptions copied the same way. That covers ApplicationErrorReport, DropBox and Play vitals, but not
  logcat, since `RuntimeInit`'s pre-handler writes FATAL EXCEPTION with the message first. iOS has no such hook: a
  trap runs no handler, and `NSSetUncaughtExceptionHandler` can't swap the reason, so those stay in T1's residual.
- **Done when.** A test crash with a sentinel in its message leaves no sentinel in what the handler hands on, and
  T1's residual names only logcat and iOS.

### V2-48 · Report the core's own writes to standard output and error
**Role** tooling-engineer · **With** security-engineer (blocking) · **RFC** [§7.4](architecture/rfc-v3.md#74-content-handling-and-isolation)
- **Goal.** A field the core holds can't reach logcat through the core's own stdout or stderr.
- **Notes.** From V2-32's security review: gomobile `dup3`s fds 1 and 2 to logcat, so `os.Stderr.WriteString(x)` or
  `fmt.Println(x)` in a package the apps link reaches the device's log. forbidigo refuses only the `print` builtins.
  Report these as sinks in the content analyzer (V2-32's), for the core's packages the binds link, not `core/cmd/`.
- **Done when.** A `// want` case for each write is reported, and `mise run check` passes on today's core.

### V2-49 · Generate SwiftLint's custom rules from named fragments
**Role** tooling-engineer · **RFC** [§10.3](architecture/rfc-v3.md#103-the-rule-ladder)
- **Goal.** A regex the custom rules share is written once.
- **Notes.** The chief architect's ruling on V2-43's reviews: the module-prefix lookbehind was edited the same way in
  three places across five rules. `tools/generate` builds `ios/.swiftlint.yml`'s custom rules from named Go fragments
  (the module-prefix lookbehind, the free-function prefix, the one-argument matcher, the no-interpolation literal) into
  a generated file SwiftLint reads. `mise run gen --check` is the drift check, and the SwiftLint fixtures prove the
  rules unchanged. These regexes already match brackets three deep: a rule that needs more parsing comes as a
  SwiftSyntax proposal, not a longer regex. One such case, from V2-21's conformance review: ad_hoc_animation can't see
  a CADisplayLink that moves a scroll offset outside Motion/, as ScrollGlide does inside it.
- **Done when.** Each fragment appears once in source, and every SwiftLint fixture mark still holds.

### V2-50 · Refuse a tools test path that climbs out of its module
**Role** tooling-engineer · **RFC** [§10.3](architecture/rfc-v3.md#103-the-rule-ladder)
- **Goal.** A tools test reads files outside its module only through `fixture.Outside`.
- **Notes.** From V2-39's conformance review, as the chief architect ruled: a tools analyzer refuses, in a tools test
  outside `tools/internal/fixture`, a constant path whose `..` climbs out of its module. It lands with its retroactive
  fix.
- **Done when.** A `// want` case is reported, and `mise run check` passes on today's tools.

### V2-51 · Name the timeline test and the jank harness in add-test
**Role** test-architect · **With** chat-ux-engineer · **RFC** [§9.1](architecture/rfc-v3.md#91-tiers) [§9.3](architecture/rfc-v3.md#93-ui-verification)
- **Goal.** The next timeline test and jank measurement copy a named reference, not V2-22's files.
- **Notes.** From V2-22's conformance review: `add-test` has no template for a Robolectric Compose test stepped frame
  by frame on `mainClock` (V2-22's `TimelineTest`) or for the Macrobenchmark jank harness (`TimelineJankBenchmark`
  with `BenchmarkConvention`, its app id read from the app's APK into BuildConfig). Add both by the `add-recipe`
  recipe, or split the harness into a recipe of its own if it passes 60 lines. Since 5c8a37ea, `TimelineTest` also
  asserts the glide's speed in px per frame. The template covers that step.
- **Done when.** `mise run check:recipes` passes, and each template names V2-22's files as its reference.


### V2-54 · Refuse a connection on the content path by its type
**Role** tooling-engineer · **With** security-engineer (blocking) · **RFC** [§7.4](architecture/rfc-v3.md#74-content-handling-and-isolation)
- **Goal.** A socket the content path is handed is refused whatever function hands it over.
- **Notes.** From V2-32's last security review: `nodisk` refuses named functions and fields, so a future export of a
  listed module package that returns a dialer or a connection (as round 2's `direct.Dial` did) would pass. On
  `scope.ContentPath`, refuse any value of type net.Conn, net.Listener or net.PacketConn, and any function value
  returning one, with `// want` cases for each.
- **Done when.** Each case is reported, and `mise run check` passes on today's server/llm and server/ingest.

### V2-55 · Name each type role's text style once, in the tokens
**Role** contracts-engineer · **With** chat-ux-engineer · **RFC** [§6.5](architecture/rfc-v3.md#65-design-system) [§8.4](architecture/rfc-v3.md#84-derived-values-have-one-owner)
- **Goal.** Which text style a type role scales with is written once, by `tools/codegen/tokens`.
- **Notes.** From V2-23's conformance review: the iOS components pass `relativeTo:` by hand (`Pill.swift`,
  `UnreadBadge.swift`, `MessageStatusMark.swift`), restating which `UIFont.TextStyle` each role uses, which
  `Tokens.Typography` owns. Emit each role's text style from the generator, and convert every site in the same effort.
- **Done when.** No `relativeTo:` under `ios/` names a text style by hand, and `mise run check` passes.

### V2-57 · Compile the iOS packages in the gate
**Role** tooling-engineer · **With** test-architect · **RFC** [§10.2](architecture/rfc-v3.md#102-one-task-runner) [§9.1](architecture/rfc-v3.md#91-tiers)
- **Goal.** Swift that doesn't compile never reaches main.
- **Notes.** From V2-23's round 3: a main-actor isolation error in `ios/Packages/DesignSystem` passed `mise run check`,
  and only `test:ios-l3` caught it. The gate compiles Go and runs Android L3 but builds no Swift. Build the iOS
  packages in the gate, beside Android L3, or in `check` if an incremental build fits its budget. Measure both.
- **Done when.** A main-actor isolation error planted in `ios/Packages/DesignSystem` fails the gate, and the gate's
  time is reported before and after.

### V2-58 · Send each timeline row's run from the core
**Role** core-engineer · **With** chat-ux-engineer, contracts-engineer · **RFC** [§6.4](architecture/rfc-v3.md#64-the-chat-timeline) [§8.4](architecture/rfc-v3.md#84-derived-values-have-one-owner)
- **Goal.** Both apps group bubbles into the same runs, and two people with one name never share a run.
- **Notes.** From V2-23's conformance review: the Android conversation decides which messages run together (the same
  sender on the same local day) in `Timeline.kt`'s `runAt` and `joins`. It compares `senderName`, a display name,
  because `TimelineRow` has no sender key, so two group members with the same name merge. The core carries the run's
  position (or a sender key) on `TimelineRow`, schema first, before iOS's conversation needs it, and Android converts.
- **Done when.** A core test covers two senders with one name and a day boundary, and no app code compares senders.

## Sprint 3: the iOS slice (exit: G4), then Android

### V3-01 · Build the iOS app shell
**Role** ios-engineer · **RFC** [§6.3](architecture/rfc-v3.md#63-state-and-navigation) [§5.6](architecture/rfc-v3.md#56-lifecycle-and-background)
- **Goal.** The app starts the core once, and OS events reach it only through the lifecycle adaptor.
- **Notes.** `App.init` calls `Core.Start`, and `scenePhase` drives the adaptor. `NavigationStack` uses the generated
  routes. One `@Observable` view model per screen. The platform host covers keychain and time zone; the data
  directory goes to `Start`. Data at rest follows C102: keychain items after first unlock on this device only, backups
  off, file protection, and no `isProtectedDataAvailable` gate. The security engineer reviews. The server URL goes to
  `Start` from Info.plist's `TelephoneServer` alone, with a check that no Swift names another (V2-11's tooling
  review).

  From V2-06's reviews:
  - The adaptor calls `beginBackgroundTask` before `Background`, passing now plus `backgroundTimeRemaining` while
    that is finite, and no deadline otherwise, and ends the task after the answer. The expiration handler ends it and counts
    an overrun. `Foreground` is sent at once, even while `Background` is pending.
  - The data directory is the App Group container, so the app runs on a device only once V2-26's quiesce gate has
    landed, or the core.sqlite half of it has moved earlier. Otherwise iOS can kill it for holding a lock while
    suspended (`0xdead10cc`).
  - The data directory gets `NSFileProtectionCompleteUntilFirstUserAuthentication` explicitly, with a test.
    `Complete` would crash on SQLite's mapped `-shm` file while the device is locked. The keychain item is
    `AfterFirstUnlockThisDeviceOnly`, in an access group shared with the extension.
  - `ios/.swiftlint.yml` lints only `App` and `Packages`, so the Notification Service Extension lives under one of
    them or joins the list (V2-31's security review).
- **Done when.** Background, then foreground, then process death reconcile correctly in an L6 journey, and an L1 test
  with a transport double proves the lifecycle adaptor awaits each call before the next (§5.6).

### V3-02 · Sign in on iOS
**Role** ftue-growth-specialist · **With** ios-engineer · **RFC** [§7.7](architecture/rfc-v3.md#77-identity-devices-billing-push-and-email)
- **Goal.** Signing in takes one tap.
- **Notes.** Google and the dev provider now. Sign in with Apple arrives in V4-10, after O-6. `DeviceDescription.model`
  is NONE, so the app sends the hardware model, never the name the person gave the device (V2-12's security review).
- **Done when.** A fresh install signs in against staging-v3 on the Simulator.

### V3-03 · Link a network on iOS
**Role** ftue-growth-specialist · **With** ios-engineer · **RFC** [§5.3](architecture/rfc-v3.md#53-networks-mautrix-bridgev2-is-the-one-layer) (login) [§6.6](architecture/rfc-v3.md#66-kept-platform-code)
- **Goal.** Linking any network uses the same few screens, with honest progress.
- **Notes.** It renders the generic steps: pairing code first, then QR, user input, cookies (web view, once V2-05
  adds the step to core.v1) and complete. The pairing Live Activity is kept. Test against the emulator primary.
- **Done when.** The Simulator app links the test number, and the user sees their chats as soon as they arrive.

### V3-04 · Build the chats list on iOS
**Role** chat-ux-engineer · **RFC** [§6.3](architecture/rfc-v3.md#63-state-and-navigation) [§5.5](architecture/rfc-v3.md#55-the-api-the-apps-use)
- **Goal.** The inbox orders and counts exactly as the source does, live. It becomes the list reference module.
- **Notes.** It is built on `ObserveInbox`, with pins, archives and live unread counts, and no network names. New
  chat starts from a compose icon at the top right of Chats, which opens a contact picker for the linked network
  (CH-14). The art director reviews it.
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

  From the art director's pass on V2-22: neither spike draws a day chip. This ticket owns iOS's, and V3-11 owns
  Android's.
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
  - `change-prompt-or-model`, `add-lint-rule`;
  - `refactor-proposal`, `deploy-and-operate`. (`review-conformance` and `add-test` exist.)
  - `add-test` names the style of Go benchmarks and the task that runs them, with `core/store/bench_test.go` as its
    reference (V2-01's conformance review).
  - `add-server-method` gets a step: if the method reads an input no §8.3 row covers (an outside service's token, a
    webhook), stop and write a proposal. Once it is decided, the §8.3 row and the `scope.Boundaries` entry land
    first, in their own commit.
  - `upstream-patch` (or a bump recipe of its own) gets a step from V2-02's security review. On each bump of
    mautrix, whatsmeow, libsignal or util, grep the packages the core links for `Logger.Output`, `Logger.Hook`,
    zerolog/log calls and `exzerolog.SetupDefaults`, because the zerolog rule reads only our own code.
- **Done when.** The names-exist test passes, and a fresh agent adds a trivial core query by following its recipe
  alone.

### V3-08 · Prove the chat parity checklist
**Role** product-steward · **With** chat-ux-engineer · **RFC** [§11.5](architecture/rfc-v3.md#115-review-audit-and-coherence) [§11.8](architecture/rfc-v3.md#118-evidence) [Appendix A](architecture/rfc-v3.md#appendix-a-requirements-traceability)
- **Goal.** Every chat requirement has real-device evidence, compared with WhatsApp and Beeper side by side.
- **Notes.** CH-1…CH-8, CH-12 and CH-13 (CH-9…CH-11 come with V4-08), on the Simulator and the owner's iPhone build,
  using the test number.

  From V2-23's art director review, two rows to add once a real iPhone confirms them:
  - one's own message deleted for everyone: ticks or only the time? No source settles it (product steward);
  - the reactions capsule overlaps the bubble's bottom edge (about 3 pt in WABetaInfo's iOS 25.35.10.71 screenshot,
    from before the July 2026 rounder bubbles). V2-23 draws it below the bubble.
- **Done when.** Every row has an evidence link, or a ticket for its gap.

### V3-09 · Write the iOS device journeys
**Role** app-test-engineer · **With** device-lab-engineer · **RFC** [§9.1](architecture/rfc-v3.md#91-tiers) (L6)
- **Goal.** Eight journeys or fewer prove the slice works for a person.
- **Notes.** Link with a replay account, import progress, open a chat, send, ticks, reply, background then resume,
  process death. The two-device scenario against the live test number is L7: it runs at gates and on demand, at
  human pace, never nightly.

  The journeys' app build links the replay player under the `replay` build tag; `recorder` stays the tap's, and no
  release build sets either (the chief architect, 2026-11-08). The first replay-tagged file lands with `scope.ReplayTag`,
  `tools/analyzers/layers` admitting a file that needs either tag, and a `replay` build over `core/` in
  `workspace.Configurations`. The test architect builds that part with this ticket.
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

  From V2-22's spike:
  - the day chip (the art director's minor; V3-05 has iOS's);
  - Attach, which does nothing yet;
  - a failed send's retry, since the spike's row has no `onRetry`.

  From V1-18's security review:
  - The app adds `INTERNET`. mise.toml's rule refuses a server URL that is not https, because Android's cleartext
    block does not reach Go's networking. `tools/tasks_test.go` holds it: only `dev:*` tasks override the URL, and
    only to loopback; dev:android reaches the Mac through `adb reverse` (the chief architect's ruling on V2-11 and
    security's on 10.0.2.2, 2026-11-09).
  - Once the app passes the server URL to `Start`, it reads only `BuildConfig.SERVER_URL`, with a check that no
    Kotlin names another (V2-11's tooling review).
  - With the security and tooling engineers: a test that fails if the manifest or either backup rule file loosens,
    and the T1 and NF-3 rows updated.
  - Before the next Robolectric or Roborazzi bump: resolve `android-all-instrumented` through a Gradle configuration
    so verification-metadata pins it, and set `robolectric.offline` and `robolectric.dependency.dir`.
  - The dependency-verification test also reads every mise config file name at the root, refuses a gradle `-I` or
    `--init-script` on a run line, and reads a future `buildSrc` as it reads build-logic.
  - detekt runs as a JavaExec in `android/lint/detekt`, not through its Gradle plugin, whose artifacts aren't in the
    verified cache. At the next detekt bump, move to the plugin from build-logic, with a regeneration the security
    engineer reviews. Once detekt has type resolution, PrintOrLog's call checks become `ForbiddenMethodCall`
    configuration and the custom rule goes (the chief architect, on V2-31).
  - The adaptor sends `Background` on ON_STOP with no deadline, and the core bounds it by `stopBound` (§5.6). Before
    the adaptor lands:
    - the Android engineer, with the systems debugger, measures how long a stopped app runs on the test devices before
      Android freezes it. If the adaptor keeps the process running for `Background` (an expedited job, say), measure
      that instead;
    - the contracts engineer lands lifecycle.proto's `BackgroundRequest` comment first, in its own commit: the
      deadline is the OS's, an adaptor never chooses one, and where the OS states none the core bounds the call;
    - the core engineer lands `stopBound` beside `backgroundGrace`, below the measured time and well above
      `probeDeadline` plus `deadlineMargin`, with the measurement in the commit body and an L1 test: a `Background`
      without a deadline, sent while a `Foreground`'s probe runs to `probeDeadline`, still disconnects. `Background`'s
      doc then says a missing deadline ends by `stopBound`, not at once. The exact texts are in the chief architect's
      batch-4 ruling, item 8 (main checkout, `docs/scratch/chief-architect-batch-4.md`).

  From V1-19's contracts review: Theme.Telephone inherits Material's window background (#FAFAFA, #303030), so
  launch probably steps to the page's colour. Set `android:windowBackground` and `windowSplashScreenBackground` in
  values and values-night themes.xml to the generated `surface_screen_base_light` and `_dark`, measured on a device.
  `resource` in tokens.yaml then declares `[light, dark]`, which only the token fixture's bytes prove today: no build
  compiles the fixture's output (V1-19's last contracts review). A Konsist rule refuses `.java` files in product
  code, since detekt lints only Kotlin (V2-31's security review).
- **Done when.** The chat parity rows are evidenced on Android, the art director passed it, and an L1 test with a
  transport double proves the lifecycle adaptor awaits each call before the next (§5.6).

## Sprint 4: the remaining flows (exit: G5)

### V4-13 · Run catch-up and long imports in the background
**Role** ios-engineer · **With** android-engineer · **RFC** [§5.6](architecture/rfc-v3.md#56-lifecycle-and-background)
- **Goal.** History and memory imports advance without the app open, as far as each OS allows.
- **Notes.** On iOS:
  - `BGAppRefreshTask` for catch-up;
  - `BGContinuedProcessingTask` and `BGProcessingTask` for long imports;
  - a background `URLSession` for window files already written.

  On Android, WorkManager. Both reach `Wake(deadline)` only through the lifecycle adaptor.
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
  - roles and the member screen: remove, transfer. Only the owner changes the plan; admins see usage and seats
    read-only; before a transfer the app tells the owner that the new owner must subscribe and the old subscription
    be cancelled, and the Space runs through the current period (SP-6);
  - usage and pauses;
  - Play billing (O-7); the StoreKit client after O-6.

  An owner's account deletion is blocked until they transfer ownership or delete the Space.
- **Done when.** The SP and BI rows are evidenced on Android sandboxes and the staging bypass.

### V4-03 · Build billing on the server
**Role** server-engineer · **RFC** [§7.7](architecture/rfc-v3.md#77-identity-devices-billing-push-and-email)
- **Goal.** Store purchases become entitlements, verified once and rechecked.
- **Notes.** App Store Server Notifications v2 (JWS), Play RTDN (Pub/Sub, OIDC), and today's `store_subscriptions`
  state machine ported. Rechecks run through `deferred`. Plans follow C134. Only the Space owner, who
  holds the store subscription, changes the plan (SP-6). From V2-13's reviews: billing ends the no-end grants that
  staging's payment bypass leaves. Since V2-60, GetState's ETag is a digest of the answer, so a lapse changes it
  with no write. Every billing write to an entitlement, renewals included, still bumps each member's state version,
  as every state write does.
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
  the source's mute); account deletion and erase. The deletion screen states how long erasure takes, and no backup
  retention, since the bucket is the only backup (RFC §7.7). The device list shows the hardware model, never a name
  the person gave the device, and has neither a cap nor paging yet (V2-12).
- **Done when.** The ID, NO-3 and ME-7 rows are evidenced on both platforms.

### V4-06 · Build erasure
**Role** server-engineer · **With** security-engineer (blocking) · **RFC** [§7.7](architecture/rfc-v3.md#77-identity-devices-billing-push-and-email)
- **Goal.** Deleting an account erases it everywhere, including from backups, and a restore cannot bring it back.
- **Notes.** RFC §7.7's order:
  - one transaction writes `deletion_log` and revokes devices and sessions;
  - the deletion answers once a copy of `control.db` holding it has landed (`server/replica`'s wait, from V2-13);
  - resumable `deferred` steps: memberships, owned Spaces, cache rows, chat epochs, then the tenant file through
    V1-12's one erasure function, which removes the bucket's copy before the file;
  - `deletion_log` gains a finished mark, so every boot re-queues unfinished erasures;
  - the user's tenant handles close before erasure so nothing recreates the file, and a tenant file with no account
    is erasable (V1-12's security review);
  - a deferred step counts any `Erase` error, its context's end included, as not done, and retries it;
  - moving `REPLICA` leaves the old location's copies, which erasure can't reach, so a move purges the old location
    (fly.toml's note beside `REPLICA`);
  - the product steward rewords ME-7 and the deletion copy's pending note: with no backup retention, the deletion
    screen states how long erasure takes (RFC §7.7; V1-12's security review);
  - the deletion transaction deletes the `users` row, so devices and push registrations go by cascade. Otherwise a
    returning person reuses the deleted id, and every boot erases their new tenant file. Test: the same provider
    account signs in again and gets a new id that isn't in `deletion_log`;
  - `openFile` turns on `secure_delete`, so revoked rows, deleted users' digests and deleted memories don't stay in
    the volume's free pages; the bucket's copies are already clean (V2-12's security review);
  - on the phone, sign-out and erase delete every upload and plan row in `core.sqlite`, and the held server state,
    before the token is deleted or written, so a later sign-in uploads no old queue. Until then the core forgets them
    when a new state's user differs from the held one (V2-11's security review);
  - a shared group two logins of one network are in is one chat today, owned by the first login, so erasing either
    takes or leaves the other's history. The chief architect's ruling on per-login chats feeds this design (V2-02's
    security review);
  - on the phone, an account's erase runs V2-69's checkpoint, so no deleted text stays in core.sqlite or its WAL
    (product.md's T12).
- **Done when.** An L5 test kills the host at each step of a deletion and restores from the bucket; once the deletion
  has answered, the account stays gone.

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
  - display of polls, stickers, locations and contacts;
  - Star and starred messages (product.md lists both). bridgev2 has no generic path for them, so core API v1 has no
    Star command (V2-06). whatsmeow builds the app-state star mutation, so the mautrix engineer finds the route
    through bridgev2, upstream if needed, before this ticket starts.
- **Done when.** CH-9 to CH-11 are evidenced on both platforms.

### V4-09 · Run the L5 system suite
**Role** test-architect · **With** systems-debugger · **RFC** [§9.1](architecture/rfc-v3.md#91-tiers) (L5) [§7.5](architecture/rfc-v3.md#75-ai-pipeline)
- **Goal.** The system holds under kills, restores and Company volume.
- **Notes.** `kill -9` mid-window; restore plus the deletion log; a kill between a tenant pass and a control pass,
  then a restore, with no acknowledged window having lost its memories (RFC §7.2); a 50k-message import; Space search
  at Company volume within the p95 budget. Its `kill -9` test in `server/system` may add a test-file exemption to depguard's
  `processes` rule in its own commit, with no new proposal (decided in V1-25's depguard split).
- **Done when.** It runs nightly in at most 10 minutes, green.

### V4-12 · Stand up production
**Role** server-engineer · **With** security-engineer · **RFC** [§7.10](architecture/rfc-v3.md#710-deployment-and-operations)
- **Goal.** Production exists, hardened and replicated, before the owner cuts over.
- **Notes.** The same shape as staging-v3: one app, one machine, a volume and a bucket. Production config has no dev
  provider and no payment bypass. Run the restore drill on it. Fly provisioning is authorized (C133, C141); any new
  spend beyond that waits for the owner. Production's fly config sets `ENVIRONMENT=production`, and a test loads each
  fly config's environment through `config.Load`, so a production config labelled staging, or one carrying
  `DEV_SIGN_IN_KEY`, fails (V2-12's security review). The bucket keeps no versions (§7.2): the deploy note says how
  that was confirmed for production's bucket, which is created without Tigris's opt-in snapshots (V1-12's review).
  From V2-30's reviews:
  - Security engineer:
    - the server checks the bucket's versioning at boot, and the deploy check refuses a service that auto-stops by
      suspending;
    - weigh a Sentry project of production's own;
    - `/healthz` shows the lag as "on time" or "late", since the step between "through" times gives away activity;
    - the store sets `_pragma=temp_store(memory)` where it opens files, and then the image drops `/tmp` and
      `/home/nonroot`;
    - Sentry's client gets `CheckRedirect: ErrUseLastResponse`, as llm's has;
    - the drill prints `/proc/sys/fs/suid_dumpable` beside undumpable, and once a Linux test lane exists, a non-root
      test reads `PR_GET_DUMPABLE` as 0 after `harden.Process`.
  - The tooling engineer, with the security engineer:
    - a test diffs the linked packages' environment reads against `server/config`'s names, Runtime, Tuning and a
      reviewed list the server never reaches (HOME, XDG_*, PATH, GOROOT, SYSTEMROOT, AWS_ENDPOINT_URL), and reports
      writes to `net/http.DefaultTransport` or its fields, since `shared/direct` clones it;
    - a check that the image's build context excludes every gitignored path; `server/.dev` now holds the dev sign-in
      key, and `server/Dockerfile.dockerignore`'s comment names it (V2-13's security review);
    - imagecheck wants a literal `.dockerignore` line for every gitignored path under a folder the image copies.
  - The product steward records where Tigris stores and caches the bucket's data, and whether it keeps copies outside
    S3 versioning; `docs/product.md`'s T9 residual names that record.
  - If `control.db` moves to WAL shipping (§7.2), or a third replica set is added, first move each set's lag limit into
    `server/replica`'s `sets` (a `lag` field carried in `Pass`), so `server/alert`'s check names no set (the chief
    architect).
- **Done when.** The restore drill and the hardening checks pass on production.

### V4-14 · Send APNs doorbells
**Role** server-engineer · **RFC** [§5.8](architecture/rfc-v3.md#58-notifications) [§7.7](architecture/rfc-v3.md#77-identity-devices-billing-push-and-email)
- **Goal.** iOS devices get content-free doorbells, as Android does.
- **Notes.** An APNs sender beside FCM, using the token-based key from the Apple account (O-6). The same coalescing,
  collapse ids and proof of token possession as V2-20.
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
- **Notes.** Retire the staging v2 Fly apps and the Turso databases, only after O-12. Their tenant databases hold an
  unsalted digest of every message, so delete them rather than archive them.
- **Done when.** They are gone, and the owner has been told.

### V5-03 · Delete v1
**Role** tooling-engineer · **With** chief-architect · **RFC** [§13](architecture/rfc-v3.md#13-migration-plan) [§10.2](architecture/rfc-v3.md#102-one-task-runner)
- **Goal.** One codebase.
- **Notes.** Delete `packages/`, `tests/`, `scripts/`, `tooling/`, `patches/`, the Bun workspace, the TS configs and the
  old core. `evals/graders/*.ts` and `evals/runs/`, which v1's `scripts/eval*.ts` use, sit beside the Go port in
  `evals/` and go too.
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
