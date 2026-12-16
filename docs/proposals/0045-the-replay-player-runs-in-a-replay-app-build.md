# 0045 · The replay player runs in a `replay` app build

**Status.** Accepted with amendments by the chief architect on 2026-12-13 (see "Ruling", which overrides the plan
where they differ). The test architect and the security engineer review what it builds. **Author.** Core engineer, as the messenger outcome's builder (proposal 0043). **Tickets.** V3-09 (its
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
   - Add a test that loads the bind (`./core/api`, for the binds' targets) without the replay tag and finds neither
     `core/replay` nor the player among its dependencies (the ruling's commit 2).
   - Add a replay account under `core/replay`, which `core/api` starts from a file only the `replay` build compiles.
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
   - Only the journey tasks link those artefacts, and the built product proves it (the ruling's commit 3).

The two questions this proposal asked, who types the pairing code and what answers an app's send, are answered in
the ruling.

## What it cannot show yet: missing cases

Each committed case was recorded under its own key. pairing-history, app-sends, phone-sends and chat-state share no
LID, and that is by design (RFC §9.2). Serving lines from one case into another's chats would be a hand-written
fake, so the player serves one case. Today's cases give:

- **Link, then chats arrive:** pairing-history. Its history holds the chats, including one with a message the user
  received.
- **Send, then one tick:** missing too, since the ruling allows no acknowledgement the case does not record.
- **Delivered and read ticks on an app send:** missing. pairing-history holds no send, and app-sends holds only
  `sender` receipts. phone-sends holds three delivered receipts, but in its own chats, and no read receipt.
- **A received message appearing live:** missing. Every live `events.Message` in the cases is from me (phone-sends)
  or a protocol message (pairing-history).

The case the journeys need is one recording from the test number. The ruling gives its script. It needs the recorder
(`core/cmd/devclient`, V2-107) and the owner as the other person during the recording session (O-9; RFC §9.2 step 7).

## Cost

- The move is renames, plus about 150 changed lines for `Reporter`, the pipe listener and the store directory.
- The first tagged commit (the tag, the layers rule, the configuration, the deps test and the replay account) is
  about 350 lines.
- The binds are about 50 lines.
- The work is over the ~300-line line, so it comes by this proposal.
- Review is high-risk for custody. The test root's `WACertPubKey` swap and a recording must never reach a release
  build. The controls are the deps test and the read of each built product (the ruling's commit 3).

## Ruling

**Chief architect, 2026-12-13: accepted with amendments.** I consulted the test architect's role (the player) and
the security engineer's (custody) through their role files. The plan builds RFC §5.2's layout and §9.2 step 6 as
written, so no RFC text changes now. `core/replay/decode.go` lists whatsmeow's types itself, so a replay build decodes
a case with no network's file. When §9.2's "Per network" split moves those types into each network, the file of
types to read compiles in the replay build too, while the ids to map stay the recorder's. §9.2's bullet changes in
that commit.

- **Deleted:** the open questions (answered below), the player's own acknowledgement as an option in a replay build,
  the five-line case list, and "If declined".
- **Changed:** commit 3's control moves from the build variant to the built product. The answer to the first
  question moves from the replay account to the journey, since only `StartLink`'s caller holds the link's key.
- **Added:** what commits 1 and 2 left unsaid, mainly the whole-case code and the lints the move brings.

### The record-and-replay rule holds

§9.2 replaces a hand-written fake of what a network delivers (`fakeconnector`): messages, receipts, history and app
state. The Noise-level fake is the player that §9.2 steps 4 and 5 call for. Its handshake, its answers to info
queries, its ack stanzas and its media host are WhatsApp's protocol, written once, as the server speaks it. Moving it
to `core/replay/player` is §5.2's layout. The rule binds what the new whole-case code serves:

- **Only the case.** The replay account serves only lines of the case it embeds, decoded by `replay.ReadRecording`
  and nothing else. It builds no message, receipt, history or app state. It maps only ids and times (below), as the
  flow tests map ids.
- **One case per process,** chosen when the build is made. Until the case below lands, it is pairing-history.
- **Times move to now.** Every recorded time moves from the scrubber's `Epoch` onto the replay's start (start plus
  the recorded time's distance from `Epoch`), so a served message is not dated 2100.
- **The protocol paces it, never a sleep.** Each stanza it serves waits for the companion's ack of the one before.
  The lines after an app action wait for that action.
- **What arrives while the companion is away waits for it.** Lines the case records after a disconnect are served at
  the next connection. The player gains the offline sync's markers (whatsmeow's offline preview and its completion)
  when a case records them. Today it holds nothing back for an offline sync.
- **A restart resumes.** It keeps the phone's store, the companion it linked, the replay's start time and the last
  line it served, in the directory it is given. A restart resumes after that line, at the same times, so nothing is
  served twice or dated anew, as the outcome's "restart without duplicating" needs. The test root is made per process
  and never written: each process's whatsmeow trusts that process's root.
- **The journeys are one ordered pass over one install.** The saved position means the journeys run in the case's
  order on one install. A fresh install starts the case again.

### Commit 1, the move: accepted, with its licences named

- **No harness licence travels with it.** The player keeps none of the harness's licences: the boundary rule's
  decoding and temporary files, `helpers`, and `logging`'s Spec. It reads no fixture file, and its store goes in the
  directory the caller gives.
- **It takes only the `core/replay` licences it needs.** It stays network-specific. The content rule lets it write
  an opaque message, which it needs to encrypt as the sender, and still reports every sink. The panics rule applies,
  since in a replay build it handles what a person types. `lint.yml` lists `core/replay` among the boundaries for the
  recording's decoder, not for the player, which is no new row of §8.3. The player passes the boundary analyzer as a
  package outside that list would. If the list's entry hides a use in it, the entry narrows to `core/replay`'s own
  package.
- **No lint gains an exemption for the player.** If meeting those lints takes more than the ~150 lines counted, that
  needs no second proposal.
- **`Reporter` is accepted.** In a replay build its `Errorf` goes to the core's log by line number, quoting nothing,
  and the socket closes.

### Commit 2, the tag: accepted, amended

- **One predicate over the set.** `HasBuildTag(pass, file, tags…)` reports a file whose `//go:build` line is false
  whenever every listed tag is unset, evaluated once over the set. It is not `RequiresTag` per tag joined by "or":
  `recorder || replay` must count, and `replay || ios` must not. Its analyzer tests hold both.
- **Narrow.** The layers import rule admits a file that needs `recorder` or `replay`, and the panics rule widens to
  replay-tagged files. The tap rule stays `recorder` alone, so a replay build never sets `NewMC` and records nothing.
  `scope.Replay`'s doc and the layers message both say "the recorder"; they change in the same commit.
- **No seam in the release build.** `NewCore` (`core/api/api.go`) builds `whatsapp.New()` inline. The tag chooses
  between a pair of files: `//go:build !replay` holds today's line, and `//go:build replay` starts the replay account.
  Untagged code gains no setter, registry, `init` hook, environment read or runtime flag (§9.4). The bound API is the
  same in both builds, so the apps' code is too.
- **The replay account lives under `core/replay`,** where whatsmeow's types may be named (the upstream rule). The
  tagged file in `core/api` is the one call that starts it.
- **A replay build reaches no WhatsApp server.** Every connection dials the player (`Network.Dial`), and whatsmeow
  trusts only the process's test root, so a real server's chain fails.
- **The dependency test loads the bind, not the host.** It loads `./core/api` for `GOOS=ios` and `GOOS=android` on
  arm64, with the tags the binds set (`GOFLAGS`) and neither `recorder` nor `replay`. It fails on any package under
  `core/replay` or `core/harness`. It also loads the replay build and finds the player there, so it cannot pass by
  loading nothing.

### Commit 3, the binds: amended, because the control is the product

The plan's control does not hold:

- `build:android` (staging) and `dev:android-journey` build the same `:app:assembleDebug`.
- `CoreBinding/Package.swift` and `core-binding/build.gradle.kts` name `.build/core/…` literally.
- So "the release variant cannot name them" separates nothing.

Here a release build is every app build that is not a journey's, `install:iphone` included. Commit 3 now holds:

- **Separate artefacts, chosen by one input.** `build:core:ios-replay` and `build:core:android-replay` write
  `.build/core-replay/` only. A journey build picks it by an input only the journey tasks give: an environment value
  or a Gradle property, named in the commit. Without that input, every build links `.build/core/`.
- **Nothing replaces the default artefact.** Nothing overwrites, copies or links over `.build/core/`. mise skips a
  bind whose output looks newer, so the next `build:ios` would ship a replaced artefact.
- **The product proves it.** The boundary is held on what was built, as the server already is. Every installing task
  runs the reader `tools/cmd/https`, which `tools/lint/tasks` requires.
  - That reader also reads whether the product's core holds `telephone.computer/core/replay`. It reads this from the
    binary itself, never from what the task says it built. The commit names how, and shows the reader refusing an
    unmarked replay product, and passing the default one, on both platforms.
  - It refuses such a product unless the task marks the build a journey's. It refuses a journey product that carries
    any server but this Mac's loopback.
  - `tools/lint/tasks` lets only the journey tasks mark one.
  - Because the reader then reads more than its name says, a preparatory commit renames it.

### Open question 1: who types the pairing code

The journey, as a person does: it reads the code on the app's screen and types it on the phone, which is the player.
The proposed in-process option does not hold. `ObserveLink` takes the link's key, and only `StartLink`'s caller, the
app, receives it. The replay account could follow the run only through a seam in untagged code or a copy of the API's
dispatch, and this ruling forbids both.

- **The phone has a keypad.** The replay account opens a listener on loopback (127.0.0.1, never another interface),
  in code only the replay build compiles. It takes two things:
  - the question "what is your number", which the phone answers with its account's number;
  - a code to enter (`EnterPairingCode`) or a QR to scan (`ScanPairingQR`).

  It quotes nothing back and refuses a malformed input.
- **The journey plays the person.** It asks the keypad for the number and types it into the link screen. It reads the
  code from the screen by its accessibility label and gives it to the keypad. So the journey proves that the code
  the screen draws is the one that links, which the in-process option could not.
- **The port has one owner,** a journey variable in `mise.toml`. The journey tasks pass it to both journeys as an
  argument, and the replay binds pass it to the replay-tagged code as a linker value (`-X`). Swift and Kotlin never
  spell the port or the number. The number's one owner is the replay account, in Go.
- **Both platforms reach it.** The Simulator shares the Mac's loopback with the UI test runner, and on Android the
  journeys run on the app's device.
- **The apps carry no hook.** The keypad is Go in the replay build. Swift and Kotlin change only in the journeys.

The proposal judged a channel from the UI test awkward. This channel runs to the player, which plays the phone, and
the phone is where a person types the code.

### Open question 2: what answers an app's send

The case, never the player's clock. The ack stanza is the player's protocol either way. The recording gives its time,
its id and the result, as `appsends` already serves them: `AnswerSend` takes the line's time, and the recorded id
maps to the sent one.

- **Sends pair with lines in order.** The app's first send takes the case's first send line, its second the second,
  and so on. Each must be of the same kind as its line: a text, a quote, a reaction or its removal.
- **The line answers it.** The ack carries the line's time, moved to now, and the sent id stands in for the line's.
  The lines after it, receipts and a reply, are then served, with ids and times mapped.
- **A send of another kind** is a protocol break: reported, and the socket closes.
- **A send past the case's last send line** gets no ack from the player.
- **The player's own acknowledgement stays a flow-test control** and never runs in a replay build.
  - §9.2 step 4 names a send's ack among what the recording answers.
  - A tick from our clock would be a success no one recorded (proposal 0043, rule 2).
  - The send line needs delivered and read ticks, a quote, a reply and a reaction, which only the new case holds,
    so an unrecorded ack would buy nothing on the path.

pairing-history holds no send, so the journeys' send line waits for the case below.

### The recording the owner makes (O-9, with the V2-107 recorder)

It is one run of `core/cmd/devclient` under the recorder tag: one companion, one case. The player replays it in
order, so its script is the journeys' script. It takes about fifteen minutes, as O-9 plans.

Before the session:

- The recorder has a command for each of the script's recorder steps. It is V2-107's dev client, at
  `core/cmd/dev/client` on its branch, which drives a case from stdin. The steps are: link by code, wait for the
  history to finish, send a text, send a reply quoting a message, react, mark a message read, and disconnect then
  reconnect. A command it lacks is added before the session.
- V2-107's own case waits on O-22, another sitting with the owner. Both cases are recorded in one sitting.
- The test number's primary (`telephone-wa-primary`) is online, with read receipts on and one of its four companion
  slots free.
- The owner's phone, the other person, has read receipts on. Its chat with the test number already holds messages
  both ways, so the recent history holds the chat.

The script, in order, with who acts:

1. The recorder links by pairing code. Someone types the code on the test number's primary.
2. The recent history and the app-state keys arrive. The recorder waits for the history to finish.
3. The recorder sends a text into the owner's chat.
4. The owner's phone, online, delivers it. The owner opens the chat, which reads it.
5. The owner replies with a text that quotes it.
6. The recorder reads the owner's reply.
7. The recorder sends a reply quoting the owner's message. It is delivered and read as in step 4.
8. The recorder reacts to the owner's message, and the owner reacts to the recorder's.
9. The recorder disconnects. The owner sends two texts. The recorder reconnects, and they arrive by offline sync.

Push is not in this case: the doorbell has its own. A restart needs no line of its own, because the replay account's
saved position covers it. The scrubbed case is committed only with the security engineer's stamp (§8.3).

### Review and tickets

Each commit is high-risk for custody (proposal 0043, rule 4). The security engineer reviews all three, and the test
architect reviews commits 1 and 2. They are V3-09's replay-tag part, carried by the messenger outcome's builder. The
case is O-9's, recorded after V2-107 lands.

### Where commit 2 departs from the Ruling

Messenger outcome builder, 2026-12-16. These are for the chief architect and the security engineer to accept or send
back. Until then, none of them counts as a held line of this Ruling.

- **The pair chooses a function, not `NewCore`.**
  - `NewCore` and `Core` stay in `core/api/api.go`. `NewCore` calls `installReplay`, which is defined twice:
    - `replay.go` (`//go:build replay`) installs the account and opens the keypad;
    - `replay_other.go` (`//go:build !replay`) installs nothing and returns a close that does nothing.
  - Two rules forbid the pair as ruled:
    - The files rule needs every top-level name to carry its file's words, and neither `Core` nor `NewCore` carries
      `replay`.
    - The mounts rule counts each build's `NewPlatformHostServiceClient` call as a second mount of the service.
  - `Core` gains a `closeReplay` field, so a test can close the player. In a release build it does nothing.
  - Untagged code still has no setter, registry, `init` hook, environment read or runtime flag. The choice is made
    when the bind compiles.
- **The account reaches the core's data directory through its lifecycle.** `account.Install` wraps
  `core.Services.Lifecycle`, an exported field, from replay-tagged code. So `Start` starts the player in
  `<data directory>/replay` before the core's own `Start`, and no untagged code learns of it.
- **A restart does not resume yet.** The account keeps no position. A second process starts the player anew, and its
  phone does not know the companion the first process linked. The link journey runs in one process. The restart
  line of the outcome needs the saved position this Ruling describes.
- **The keypad takes no QR yet.** It answers `number` and takes `code X`. `ScanPairingQR` waits for a journey that
  links by QR.
- **The reporter logs to its own logger,** which writes to `io.Discard`, as the core's logger does in the apps
  (`core.logOutput`). It does not write to the core's logger itself, which nothing outside `core` reaches. A protocol
  break closes the socket, as the Ruling asks.
- **The case's guard is the embed.** The binds test also fails on any file a release bind embeds from a `testdata`
  folder, and it requires the replay bind to embed one. Without that check, a mis-tagged
  `core/networks/whatsapp/replay.go` would ship the recording with no dependency on `core/replay`.

### Where commit 3 departs from the Ruling

Messenger outcome builder, 2026-12-16. As above: these are for the Ruling's reviewers to accept or send back.

- **The port reaches the iOS journeys by the runner's environment.** xcodebuild hands a UI test no arguments of its
  own, so test:ios-journey sets `TEST_RUNNER_JOURNEY_KEYPAD_PORT`, which the runner reads as `JOURNEY_KEYPAD_PORT`.
  Android's journeys take it as an argument (`-e keypadPort`, through `tools/cmd/journey -keypad-port`).
- **The product read sees the recording only through `core/replay`.** It refuses a binary that holds a package of
  `core/replay`, and the embedded case is reached only from replay-tagged code. A recording embedded by a mis-tagged
  file elsewhere would pass the read; the binds test's embed guard is what catches that. On the built products, the
  case's chat number appears once in each replay build and in no release build.
- **The read finds an Android build's binary by AGP's layout.** The APK it reads is the one AGP writes beside the
  variant's BuildConfig.java (`<module>/build/outputs/apk/<variant>/<module>-<variant>.apk`), which is the APK
  `tools/lint/tasks` already requires a task to install.
- **GO_TAGS holds GOFLAGS' build tags,** so a replay bind can add the replay tag: a second `-tags` replaces the first.

