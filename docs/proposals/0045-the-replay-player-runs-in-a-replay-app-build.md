# 0045 · The replay player runs in a `replay` app build

**Status.** Proposed 2026-12-13, for the chief architect (RFC §9.2) and the test architect. The security engineer
reviews custody. **Author.** Core engineer, as the messenger outcome's builder (proposal 0043). **Tickets.** V3-09 (its
replay-tag part), and the messenger outcome's link and send lines.

## Problem

RFC §9.2 step 6 says device journeys link a replay account in an app build with the `replay` tag. §4's layout puts
the player in `core/replay`, for tests and for app builds with that tag. What the repository holds does not match:

- **The player is test support.** The Noise-level fake is `core/harness/phone` (about 3,000 lines outside its tests).
  - Every failure path reports through `testing.TB`, which appears 54 times.
  - The server is `httptest.NewTestServer(t, …)`, whose in-memory network only a test can make.
  - The phone's own whatsmeow device opens its store under `t.TempDir()`.
  - `Dispatched` paces a case by `synctest.Wait`.
  - The layers analyzer lets only tests import the harness. A product file, even a tagged one, may not import it.
- **No code serves a whole case.** Each flow test drives the fake line by line. For example,
  `phonesends_test.go` calls `ServePhoneMessage` and `ServeHistoryNotification` itself.
- **Pairing needs a hand.** `Phone.EnterPairingCode(code)` is "the owner typing code". In a flow test, the test passes
  it the code `LinkByCode` read from the link step. Inside an app, something has to play that part.
- **No tag exists.** There is no `scope.ReplayTag`, the layers analyzer admits only the recorder build's files, and
  `workspace.Configurations` has no `replay` build. The messenger outcome lists the first two as missing.

So an app build cannot link a replay account today. Adding a tag alone would add a build with nothing to compile.

## Proposal

Three commits, in order. Each passes `mise run check`.

1. **Core: the fake moves to `core/replay/player`.**
   - It is a move, so git records renames.
   - `testing.TB` becomes a two-method `Reporter` (`Errorf`, `Cleanup`), which `testing.TB` already satisfies. A
     protocol break is reported and the socket closes, as today.
   - The in-memory network is a `net.Pipe` listener that the player owns. Its `MakeWebSettings` dials it, as today.
   - The phone's device store goes in a directory the caller gives.
   - `core/harness/phone` keeps only what is test-only: `Dispatched`, `ReadRecordedCase`, `FindRecentHistory` and
     `New(t)`, which wraps the player with `t`.
   - Every flow test keeps its calls.
   - Nothing in this commit is build-tagged. `core/replay` is already importable only from tests and tagged files.
2. **Core and tooling: the first replay-tagged file, with the tag.** As V3-09 says, `scope.ReplayTag` lands with it.
   - Add `scope.ReplayTag = "replay"`.
   - Generalise `HasRecorderTag` to `HasBuildTag(pass, file, tags…)`. The layers analyzer then admits an import of
     `core/replay` from a file that needs `recorder` or `replay`.
   - Add `workspace.Replay` (the core, with the `replay` tag) to `Configurations` and `Tested`.
   - Add a test that loads `./core/api` with no tag and finds neither `core/replay` nor the player among its
     dependencies. That test is the proof that no release build carries a recording or the test root.
   - Add `core/api/replay.go`, which only the `replay` build compiles: a replay account.
     - Before `Start`, it gives the WhatsApp network the player's settings (`Network.Dial`, as `launch.StartCore`
       does).
     - It adds one phone, keyed to the committed case's companion LID.
     - The case is embedded from a `replay`-tagged file in `core/networks/whatsapp`, because `go:embed` cannot reach
       outside its package.
     - Once the account is linked, the player serves the case's history notification and app-state key, as
       `TestAChatMarkedUnreadOnThePhone…` does.
   - Tests in `core/flows/linking` link through it.
3. **Tooling: the binds.**
   - Add `build:core:ios-replay` and `build:core:android-replay`. They write `.build/core-replay/`, never the
     default `Core.xcframework` or `core.aar`.
   - Only the journey tasks link those artefacts. The Xcode project's Release configuration and Gradle's release
     variant cannot name them, and the lint in `tools/lint/tasks` holds that.

## Open questions for the chief architect

1. **Who types the pairing code?** In a flow test, the test passes the code the link step shows to
   `Phone.EnterPairingCode`, playing the person. In an app, nobody does. I propose that the replay account watch the
   core's own link run (`ObserveLink`, in-process) and enter the code its step shows. The app's screens and the
   core's steps run unchanged. The alternative is a journey step that reads the code on screen and hands it to the
   player. That needs a channel from the UI test into the app's process, which iOS and Android both make awkward.
2. **What answers an app send?** RFC §9.2 step 4 answers each call from the recording. No committed case holds a
   send in a chat that pairing-history's history holds. So either the player acknowledges a send at the time it
   takes it, as `AnswerSend` does in flow tests (the protocol fake answering, not a recorded line), or sends wait
   for the missing case below. Until this is ruled, the journey's send line does not run.

## What it cannot show yet: missing cases

Each committed case was recorded under its own key. pairing-history, app-sends, phone-sends and chat-state share no
LID, and that is by design (RFC §9.2). Serving lines from one case into another's chats would be a hand-written
fake, so the player serves one case. Today's cases give:

- **Link, then chats arrive:** pairing-history. Its history holds the chats, including one with a message the user
  received.
- **Send, then one tick:** only if open question 2 allows the player's own acknowledgement. Otherwise this is
  missing too.
- **Delivered and read ticks on an app send:** missing. pairing-history holds no send, and app-sends holds only
  `sender` receipts. phone-sends holds three delivered receipts, but in its own chats, and no read receipt.
- **A received message appearing live:** missing. Every live `events.Message` in the cases is from me (phone-sends)
  or a protocol message (pairing-history).

The case the journeys need is one recording from the test number:

1. pairing;
2. the recent history;
3. an app send into a chat that history holds;
4. that chat's delivered and read receipts;
5. a reply from the other person.

It needs the recorder (`core/cmd/devclient`, V2-107) and the owner sending the reply during the recording session
(O-9; RFC §9.2 step 7).

## Cost

- The move is renames, plus about 150 changed lines for `Reporter`, the pipe listener and the store directory.
- The first tagged commit (the tag, the layers rule, the configuration, the deps test and the replay account) is
  about 350 lines.
- The binds are about 50 lines.
- The work is over the ~300-line line, so it comes by this proposal.
- Review is high-risk for custody. The test root's `WACertPubKey` swap and a recording must never reach a release
  build, and the deps test plus the separate artefacts are the controls.

## If declined

The journeys stay on the fake inbox seed (`tools/cmd/inbox`), and link and send wait. The alternative is a live link
to the test number (L7), which RFC §9.1 keeps off the nightly.
