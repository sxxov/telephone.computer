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

Four commits, in order. Each passes `mise run check`.

1. **Tooling (test architect's part of V3-09).**
   - Add `scope.ReplayTag = "replay"`.
   - Generalise `HasRecorderTag` to `HasBuildTag(pass, file, tags…)`. The layers analyzer then admits an import of
     `core/replay` from a file that needs `recorder` or `replay`.
   - Add `workspace.Replay` (the core, with the `replay` tag) to `Configurations` and `Tested`.
   - Add a test that loads `./core/api` with no tag and finds neither `core/replay` nor the player among its
     dependencies. That test is the proof that no release build carries a recording or the test root.
2. **Core: the fake moves to `core/replay/player`.**
   - It is a move, so git records renames.
   - `testing.TB` becomes a two-method `Reporter` (`Errorf`, `Cleanup`), which `testing.TB` already satisfies. A
     protocol break is reported and the socket closes, as today.
   - The in-memory network is a `net.Pipe` listener that the player owns. Its `MakeWebSettings` dials it, as today.
   - The phone's device store goes in a directory the caller gives.
   - `core/harness/phone` keeps only what is test-only: `Dispatched`, `ReadRecordedCase`, `FindRecentHistory` and
     `New(t)`, which wraps the player with `t`.
   - Every flow test keeps its calls.
3. **Core: a replay account.** A file that only the `replay` build compiles, `core/api/replay.go`:
   - Before `Start`, it gives the WhatsApp network the player's settings (`Network.Dial`, as `launch.StartCore` does).
   - It adds one phone, keyed to the committed case's companion LID.
   - The case is embedded from a `replay`-tagged file in `core/networks/whatsapp`, because `go:embed` cannot reach
     outside its package.
   - **Pairing.** The player watches the core's own link run (`ObserveLink`, in-process). When a code step appears,
     its phone enters that code, which models the person typing it on their phone. The app's screens and the core's
     link steps run unchanged.
   - Once the account is linked, the player serves the case's history notification and app-state key, as
     `TestAChatMarkedUnreadOnThePhone…` does. It acknowledges each send at the time it takes it (`AnswerSend`).
   - It serves nothing the case does not hold.
4. **Tooling: the binds.**
   - Add `build:core:ios-replay` and `build:core:android-replay`. They write `.build/core-replay/`, never the
     default `Core.xcframework` or `core.aar`.
   - Only the journey tasks link those artefacts. The Xcode project's Release configuration and Gradle's release
     variant cannot name them, and the lint in `tools/lint/tasks` holds that.

## What it cannot show yet: missing cases

Each committed case was recorded under its own key. pairing-history, app-sends, phone-sends and chat-state share no
LID, and that is by design (RFC §9.2). Serving lines from one case into another's chats would be a hand-written
fake, so the player serves one case. Today's cases give:

- **Link, then chats arrive:** pairing-history. Its history holds the chats, including one with a message the user
  received.
- **Send, then one tick:** the player's own acknowledgement. This needs no recorded line.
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
- The replay account is about 250 lines, with tests in `core/flows/linking` that link through it.
- The tooling and binds are about 150 lines.
- The work is over the ~300-line line, so it comes by this proposal.
- Review is high-risk for custody. The test root's `WACertPubKey` swap and a recording must never reach a release
  build, and the deps test plus the separate artefacts are the controls.

## If declined

The journeys stay on the fake inbox seed (`tools/cmd/inbox`), and link and send wait. The alternative is a live link
to the test number (L7), which RFC §9.1 keeps off the nightly.
