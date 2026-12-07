---
id: linking
kind: feature
owner: ftue-growth-specialist
status: building
---
## Outcome

A person can say: "I tap WhatsApp, type my number, and type the code I'm shown into WhatsApp. My chats start arriving
while I watch. If something goes wrong I'm told what happened, and one tap tries again without making me retype my
number. When I unlink it, nothing of that account is left on this phone, and this phone is gone from WhatsApp's Linked
devices."

It is the same few screens for every network (RFC §5.3, CN-1, CN-3, FR-2). Every wait has a budget, a reason and a way
out.

**Proof.** Everything below uses the test number (D8), never the owner's own account (R2).
- **iOS.** From a fresh install on the Simulator, the test number links by pairing code. The code is typed on the
  `telephone-wa-primary` emulator after the app has sat in the background for 0, 30, 60 and 120 s, and each result is
  recorded.
- **Android.** The test number links on `telephone-wa-primary` itself, with the PiP guide showing. That emulator is the
  phone that runs WhatsApp, which is a real person's case.
- **After linking.** The first chat row appears within a recorded time of Complete. WhatsApp's Linked devices list
  shows the CN-4 name.
- **A stale code.** The Failed screen's one tap shows a new code, with the number already filled in.
- **Unlink.** It is done from Settings (V4-05, which draws it over this feature's `Unlink`). It leaves no sentinel in
  `core.sqlite`, in `networks/whatsapp.sqlite`, or in either WAL. The primary's Linked devices list drops the device.
  Made offline, it answers that only this phone forgot the account, and Settings says to remove it in WhatsApp too.
- **Timings.** Fresh install to Complete, and to the first chat row, are recorded on both platforms.
- **A physical iPhone** with WhatsApp on the same phone is the owner's, as the "Owner:" line below explains.

## Design

As built on main at d8ad8fed9. Slice 2 (V2-173) merged at be17cccef; no other slice has merged since fd2cedc0a, where
the design was read.

**Core API: `schema/core/v1/account.proto` (`AccountService`).**
- Served: `LinkFlows`, `StartLink`, `SubmitLinkStep`, `CancelLink`, `ObserveLink`.
- Not served: `Unlink` and `ObserveSyncStatus`. `core/account` embeds `UnimplementedAccountService`, so both answer
  `ErrUnsupported`.
- Step kinds:
  - `DisplayAndWait`: a code, a QR code, nothing, or emoji.
  - `UserInput`: typed fields, including select options.
  - `Cookies`: bridgev2's `LoginCookiesParams`, carried whole.
  - `Complete`: carries the canonical account key.
  - `Failed`: carries a message.
- Typed values, cookie values, and the code or QR data are declared SECRET.

**Core.**
- `core/account/link.go` keeps link runs in memory only, by key and by flow. Starting a flow again cancels its run.
  `Close` ends every run under the lifecycle's turn.
- `core/account/link_run.go` drives one bridgev2 `LoginProcess` on one goroutine:
  - Any connector error ends the link with a Failed row (`case failed`, line 88). bridgev2's own provisioning does the
    same (`third_party/gen/maunium.net/go/mautrix/bridgev2/matrix/provisioninglogin.go:539`).
  - `linkLife` is 30 min.
  - A WebAuthn step, or an unknown step type, fails with fixed copy.
  - A user-input step is checked by bridgev2's `Validate` first. If the check fails, the row stays and shows the
    error.
  - If the connector links an account after the user canceled, the run calls `ul.Logout` (line 103). That account's
    chats stay in `core.sqlite`.
- `core/bridge/login.go` checks cookies the way bridgev2 asks a client to. This was V2-05's review fix.
- `core/bridge/bridge.go:141` (`SendBridgeStatus`) writes each login's bridgev2 state and name onto its `account` row.
  - Only the outbox reads that row (`core/bridge/outcome.go:34`, `core/bridge/outbox.go:132`).
  - `isSignedOut` (`core/bridge/outcome.go:75`) already sorts every `status.BridgeStateEvent`.
  - No app-facing read exists.
- `core/store/store.go:127` (`DeleteAccount`) cascades an account's chats and messages, then truncates the WAL. Only
  tests call it (`core/bridge/intent_test.go`'s "account" arm).
- `store.OpenNetwork` (`core/store/store.go:62`) returns a bare `*sql.DB` for `networks/<name>.sqlite`, opened by
  `bridge.Open` (`core/bridge/bridge.go:408`), so `shared/database`'s `File.Checkpoint` cannot reach it.
- `bridge.BuildConfig` (`core/bridge/build.go:24`) leaves `cleanup_on_logout` off, so bridgev2 keeps a logged-out
  login's portals.

**Network: `core/networks/whatsapp`.**
- `whatsapp.go#GetLoginFlows` returns two flows, both described in the owner's Link WhatsApp line (V2-173):
  - upstream's "Pairing code";
  - the same again with `-full-sync`, which sets account-wide full sync at pairing through the carried patches
    whatsmeow 0002 and mautrix-whatsapp 0007.
  - Upstream's QR flow is not offered.
- `config/config.go:16` sets `DeviceName = "telephone.computer"` as `OSName`.
- Upstream separately pairs as `PairClientChrome` with the name "Chrome (Linux)"
  (`third_party/gen/go.mau.fi/mautrix-whatsapp/pkg/connector/login.go:232`).
- WhatsApp's own login steps, in that same `login.go`:
  1. A phone-number field.
  2. Submit: up to 30 s to connect, then up to 30 s to request the code.
  3. A code step, which carries no expiry.
  4. A wait, which ends in Complete, or in `ErrLoginTimeout` once WhatsApp drops the pairing socket.

**What is proven.**
- Nine unit tests in `core/account/*_test.go`.
- `core/flows/linking/linking_test.go` links by pairing code through the generic steps against `core/harness/phone`,
  the fake WhatsApp servers.
- `core/networks/whatsapp/testdata/pairing-history` holds a recorded pairing's history.
- No v3 build has linked real WhatsApp through these steps.
- The fake phone takes every `md` IQ as pairing (`core/harness/phone/phone.go:261`), so it cannot answer
  `remove-companion-device`.

**Server.**
- It holds nothing of a link. Sessions and keys stay on the phone (T1).
- `DeviceService.ReportSetup`'s `SETUP_STEP_CHAT_APP_LINKED` (`schema/api/v1/device.proto:184`) is first-run's to send.
  No core code sends it yet.
- Each linked account has a web-push endpoint (`server/store/control/0016_push_linked_accounts.sql`). No call removes
  it on unlink. `notifications`' `KeepLinkedAccounts` (its slice 11) will, at the next registration ensure.

**Apps.**
- Neither app has linking code.
- `ios/App/TelephoneApp.swift` and `android/app/.../MainActivity.kt` open the chats screen and create no core.
- Only the generated clients (`Account.swift`, `Account.kt`) know the service.
- The kept v1 platform code (RFC §6.6) sits in frozen `packages/`:
  - `pairing-widget/PairingCodeLiveActivity.swift`
  - `connector-runtime/ios/PairingCode*.swift`
  - `MetaLoginCookies.swift`
  - Android `connectors/pairing/*.kt`, the PiP guide
  - `MetaLoginCookies.kt`

## What is wrong

**Linking**
- **A person cannot link at all.**
  - No app draws a step, and neither app starts a core. Everything is proven only against a fake.
  - Slices 9 to 12 fix it. They wait on `app-lifecycle` (V3-01 and V2-196 on iOS, V2-197 and V2-212 on Android) and
    on `first-run`'s slice 9, the flow page both features share (V2-279, V2-282).
- **Slice 9 cannot wait on V3-07's screen recipe.** V3-07 `needs: V3-03` and takes this link flow as `add-screen`'s
  multi-step reference, so waiting on it is a cycle. Slice 9 is V3-03, built to RFC §6.3 with Chats as the nearest
  screen. V3-07 then writes the recipe from it. Slice 12 uses the recipe if it has landed by then.
- **WhatsApp lists four flows, two of them QR** (`core/networks/whatsapp/whatsapp.go:44`).
  - CN-1 says "never a QR code". One set of screens that has to choose among four rows is not "the same few screens".
  - Delete the QR flows and put the pairing-code flow first.
  - The app's rule becomes "one row per network, which starts that network's first flow". That needs no schema
    change.
  - V3-03's old Notes ("pairing code first, then QR") are gone; V3-03 is rewritten as slice 9.
  - Built (V2-173, be17cccef): the QR flows are gone, and the pairing-code flow is first. The full-sync twin stays
    until the owner answers the full-history line below.
- **A network's copy has no home.**
  - The flow and step words are upstream's: "…to pair the bridge to your WhatsApp account".
  - The owner's approved Link WhatsApp line ("We only use your number to get your link code from WhatsApp. We never
    message your contacts.") exists only in `docs/product.md`.
  - "Continue in WhatsApp" (CN-2) needs WhatsApp's URL. Research 2026-10-16 found it: `whatsapp://app`.
  - A network branch in an app fails lint.
  - My design: the network package words its flows (`name`, `detail`) in slice 2, with no schema change. The URL
    becomes `LinkFlow.app_url` (slice 8), as ruled below, once it is proven on both platforms.
- **Leaving the app mid-pairing is unmeasured, and may break pairing on iOS.**
  - The person types the code into WhatsApp on the same phone, and pairing needs the link's whatsmeow socket alive
    when WhatsApp answers.
  - The lifecycle leaves link runs alone: `core/lifecycle/lifecycle.go:514` disconnects only accounts. iOS suspends the
    process anyway.
  - v1 never measured this. Its budgets assume an app "suspended in WhatsApp" simply fails
    (`packages/client/messenger/modules/connector-runtime/go/mobile/pairing_limits.go:36`).
  - Slice 10 measures it, with `app-lifecycle`'s adaptor in place, and slice 11 is designed from that number inside
    the chief architect's ruling on `Background` below.
- **CN-1's countdown has nothing to count.**
  - bridgev2's `LoginDisplayAndWaitParams` has no expiry. V2-05 dropped `expires_at` and drafted no upstream change;
    there is none in `third_party/patches`.
  - Until a ruling, the code screen always shows "Get a new code" and no countdown.
- **"Get a new code" makes the person retype their number.**
  - A Failed row ends the run (`core/account/link_run.go:88`), so a restart begins at the number again.
  - Fix in the app: the view model keeps what was typed on this screen, in memory only, and fills in a restarted
    flow's fields that have the same id. The core is unchanged.
- **The wait after the number has no progress and no budget on screen.**
  - `SubmitUserInput` can block for about 60 s without a new row
    (`third_party/gen/go.mau.fi/mautrix-whatsapp/pkg/connector/login.go:217-243`). FR-2 requires a budget.
  - The app shows "Asking {network} for a code" from `Accepted` until the next row. The connector's own 30 s plus
    30 s bounds that wait and ends in Failed with the reason.
- **The linked-device name contradicts a decision already made.**
  - C130 and CN-4 set the name Beeper's bridges use. `core/networks/whatsapp/config/config.go:15` still says "the name
    is the owner's call". It is not an open question.
  - Slice 3 sets it. Its proof is what the primary's Linked devices list reads.
  - Built (V2-174): `os_name` is "Chrome (Linux)". Beeper publishes no browser-style value (bridge-manager's template
    ships "Beeper (self-hosted)", `browser_name: unknown`), so the name is CN-4's example and upstream's own pairing
    name; the digest asks the owner. Slice 10 must also record whether the phone's list reads `os_name` on the
    pairing-code path or the pairing call's own "Chrome (Linux)" (research U3), and whether a Chrome icon
    (`browser_name: chrome`, left unchanged here) is wanted.
- **`SubmitLinkStep`'s doc says something false.**
  - `schema/core/v1/account.proto:86` says `Accepted` means "the connector has the values". On a failed check
    (`core/account/link.go:113`), the connector has nothing.
  - Keep the behaviour, since the row's `error` carries the problem, and fix the comment. It rides in slice 5's schema
    commit (the same file), since slice 8 waits on its proofs.
- **A passkey request is a dead end.**
  - The core fails it with "which this app cannot use yet" (`core/account/link_run.go:26`).
  - Slice 10 records whether the test number ever meets it.
  - The Failed screen names the official app as the fallback, which CN-5 already promises.
- **Kept, with evidence:**
  - The link run itself: one goroutine, in memory only, ending on any connector error. It mirrors bridgev2's
    provisioning.
    - V2-05's review blocked it once, for a cancel racing a cookies submission. The fix is pinned by
      `TestACanceledLinkSubmitsNoAcceptedCookies`.
    - Its two proposals were the cookie check, now in `core/bridge/login.go`, and the unlink path, which slice 4
      takes.
  - Leaving `CanCancel`, user-input attachments and `image_url` out of the schema. No connector the core runs sets
    them, and mautrix-whatsapp implements no `CancelStep`. They come with the first network that needs them
    (more-networks).

**Unlinking**
- **Unlink does not exist, and its erase would be a second path beside bridgev2's.**
  - `Store.DeleteAccount` (`core/store/store.go:127`) has no caller.
  - The cancel-after-link path calls `ul.Logout` and keeps the chats.
  - bridgev2's designed path, `cleanup_on_logout`, deletes portals through the Matrix side's `DeleteRoom`
    (`core/bridge/intent.go:329`). The core leaves it off.
  - Redesign: one unlink function, in this order:
    1. `ul.Delete(StateLoggedOut, {LogoutRemote, BlockingCleanup})`, with cleanup on. Manual logouts delete. Bad
       credentials do nothing, so a ban or checkpoint keeps the chats for a relink (CN-5).
    2. `Store.DeleteAccount`.
    3. The person rows that no remaining account uses.
    4. The network file's scrub.
  - The unlinking branch in `link_run.go` calls the same function.
  - Built by slice 4 (V2-110), with what I found and decided:
    - Late writes came back after the erase. `UserLogin.Delete` queues LOGGED_OUT and returns, and `SendBridgeStatus`
      upserted the account row for every state, so the row (with the account's name) returned on every run; and
      bridgev2 still handles an event already queued for a deleted login, whose `CreateRoom` brought back the account,
      the chat and its text. Fixed outside the slice's file list: `core/bridge` writes nothing for a login bridgev2 no
      longer holds (`readLiveAccount`, checked inside the write so it is ordered with the erase). It relies on
      bridgev2 holding its cache lock only around its own file's reads and a connector's `LoadUserLogin`, so a network
      package's `LoadUserLogin` must never wait for core.sqlite.
    - `shared/canon` has no parser: an account key is a digest. Unlink resolves it through `bridge.FindLogin` (promoted
      from `contact`, rule of two), and through the account row (`Store.FindAccountLogin`) when the logout finished
      but the erase did not, so a retry finishes it. An unknown key unlinks nothing, as `CancelLink` does.
    - The 500-chat bench with 20 messages and a person each took 3.25 s with `DeleteRoom`'s per-chat erase (2.15 s
      even without its WAL truncations; empty chats took 0.3 s and hid it). So, as the slice allowed, `DeleteRoom`
      leaves the rows of a chat whose login bridgev2 deleted to `DeleteAccount`'s one transaction and truncation, and
      deletes only its staged files: 0.74 s. In this core only an unlink deletes a login; bridgev2's other callers of
      `Delete` (provisioning, commands, another Matrix user's login) never run here. The network's own chat delete
      keeps its per-chat erase.
    - **Blocks V2-110 (review 2026-12-06): an unlink erases a shared chat bridgev2 keeps for another account.**
      - Mechanism: a shared portal (a WhatsApp group) has no receiver, so `CreateRoom` files its one chat row under
        `portal.CapState.Source`'s account and keys it `canon.FormatChatKey(network, that login, portal)`. On unlink,
        bridgev2's `getLogoutAction` returns `CleanupActionNull` ("user has another login in portal") while another of
        the user's logins is in the portal, so `DeleteRoom` never runs and the portal and room stay; then
        `DeleteAccount` cascades the row by `account_id`.
      - Breaking input: accounts A and B on WhatsApp are both in group G, whose chat was made for A. `Unlink(A)`
        erases G's chat with its messages, draft, uploads and history rows, while bridgev2 keeps G for B: B loses the
        group's history on this phone (CN-6 allows two accounts on one network).
      - Also: a kept chat left pointing at A reads as an unlinked account's in `DeleteRoom` (`holdsLogin`), so if
        bridgev2 later deletes G, its rows would never get their per-chat erase.
      - The redesign order above (Delete, then `DeleteAccount`) prescribes it; the fix decides which account a shared
        chat belongs to, which is this file's owner's call. Options, each built between `ul.Delete` and
        `DeleteAccount` in `core/account/unlink.go`, for each of A's chats whose portal bridgev2 kept
        (`GetPortalByMXID` on the chat's room), with a two-logins test in `core/account/unlink_test.go`:
        - (a) Re-home and re-key: `account_id` and `key` become B's (`FormatChatKey(network, B, portal)`). Matches
          canon's "a chat as one account sees it"; the server's memories citing A's key keep citing a chat this phone
          no longer has under that key (C10: they are A's view, and A is gone). One query and the test.
        - (b) One chat row per login, as canon's chat keys already assume. Corrected 2026-12-07: I wrote that it
          breaks the one-room-per-chat id (`formatChatRoomID`), and it does not. Under bridgev2's `SplitPortals` the
          connector gives every portal its receiving login (`mautrix-whatsapp/pkg/connector/id.go:24`; bridgev2 refuses a
          key without one, `bridgev2/portal.go:228`). So a group two accounts share is two portals, two rooms and two
          chat rows, and each room still maps to one row. `more-networks` decided (b) this way (its What is wrong 12 and
          slice 14). Its cost is in the Chief architect line "Whose is a group two of the user's accounts share".
        - (c) Re-home only, keeping A's key. No server effect, but a digest of A's account id stays on the phone
          after A's unlink, against this file's Outcome ("nothing of that account is left on this phone").
        - I recommended (a). Since then `more-networks` chose (b) by `SplitPortals`. I disagree with that as written,
          because it unshares every group's canonical id. So the choice goes to the chief architect (the line named
          above), and V2-110 stays blocked until it is ruled.
    - Open: the lifecycle's `Close` does not wait for an `Unlink` in flight, so a close mid-unlink can stop the bridge
      or close the store under it; the retry above finishes the erase, but whether `Close` should wait (as it waits
      for link runs) is `app-lifecycle`'s call.
    - Open: a person whose row went with the account, who later writes in a chat of another account on the same
      network, or to a relink before slice 6 drops the network file, never gets a person row back and shows no name:
      the file's ghost row still holds the name, and `Ghost.UpdateName` (bridgev2/ghost.go:163) writes the Matrix side
      only when the name changes. Options under the erase-scope Owner line: keep person rows while another account
      on the network remains (one condition in `DeleteUnusedPeople`), or have a relink refetch ghosts' info
      (bridgev2's aggressive update).
    - `account-erasure` handed me V2-02's shared group across two logins and V2-72's `person` rows. They are the
      blocking finding above and the Open line just above it, and nothing more is needed here.
- **An offline unlink leaves the session keys behind.**
  - whatsmeow's `Logout` returns before `Store.Delete` when its request fails
    (`third_party/gen/go.mau.fi/whatsmeow/client.go:830-835`).
  - mautrix-whatsapp's `LogoutRemote` only logs that failure
    (`third_party/gen/go.mau.fi/mautrix-whatsapp/pkg/connector/client.go:436`).
  - This is an upstream defect. It gets a test, a fix and a carried patch, and its upstream pull request is the
    owner's to send (O-2).
  - The phone's WhatsApp then still lists the device. The screen says so and tells the person to remove it there.
    That copy is mine to write, for honesty.
- **An unlink does not say whether WhatsApp confirmed it** (`settings-and-devices`' ask). `UnlinkResponse` is empty
  (`schema/core/v1/account.proto:125`), so Settings cannot tell the person to finish in WhatsApp.
  - Decided: `UnlinkResponse.outcome`, a closed `UnlinkOutcome`: `UNLINKED`, or `UNLINKED_HERE_ONLY` when the
    network could not have been told. Slice 5 builds it, in its schema commit.
  - The core knows only whether the account was connected. bridgev2's `LogoutRemote` returns no error, and
    mautrix-whatsapp only logs a failed request. So the core answers `UNLINKED_HERE_ONLY` when the account's last
    bridge state was not `CONNECTED` as Unlink began.
  - Known gap: a request lost while connected reads `UNLINKED`. Closing it needs bridgev2's interface to return the
    error, which is an upstream change (O-2). Slice 5's pull request text names it. Settings' "Remove this phone from
    WhatsApp's Linked devices too" copy is mine, and its words follow the owner's erase-scope answer.
- **Logout cannot empty the network file.**
  - bridgev2 has no delete for `ghost` rows, which hold contacts' names
    (`third_party/gen/maunium.net/go/mautrix/bridgev2/database/upgrades/00-latest.sql:72`).
  - `getLogoutAction` skips a portal with no room.
  - Nothing truncates the file's WAL (`store.OpenNetwork`, `core/store/store.go:62`).
  - SQL against upstream tables is forbidden (RFC §5.3). So while another account on the network remains, the most an
    unlink can do is cleanup plus a WAL truncate (slice 5).
  - When the last account on the network goes, the whole file goes (slice 6).
- **Unlink leaves the server ringing.** The linked account's push endpoint stays until `linkedMax` replaces it.
  Answered by the ruling below: `notifications`' slice 11 drops it at the next ensure. No slice here.
- **For `app-lifecycle`'s owner: `SyncState`'s `PAUSED` and `WAITING_FOR_NETWORK`** (`account.proto:371`, `:377`)
  come from the lifecycle (`connected` and `offline` in `core/lifecycle/lifecycle.go`), not from a bridge state.
  Slice 7 never answers them. I ask for one `core/lifecycle` read of those two facts, passed to `account` as a
  function value (proposal 0030 item 4), which slice 7's status then overlays on each row. Until it exists, a
  backgrounded account reads as its last bridge state.
  Answered: `app-lifecycle` slice 10 (V2-216, which needs V2-177) builds it, with `UNLINKED` winning over both.
- **`first-run`'s flow page is in `needs`.** V3-03 needs V2-279 (iOS), and V2-399 (slice 12) needs V2-282 (Android).
- Owner: May account-wide full history stay a link-time choice? Only RFC §5.3 states it; C155 gives per-chat full
  sync alone.
  - (a) Drop it: delete the `-full-sync` flows, `fullSyncFlowSuffix`, and patches whatsmeow 0002 and mautrix-whatsapp
    0007. Undo by re-applying both patches from git.
  - (b) Keep it as a row under "Other ways to link". Undo by hiding the row.
  - I recommend (a). Meanwhile the app shows each network's first flow only.
- Owner: CN-1's countdown.
  - (a) An upstream `ExpiresAt`, which means publishing a change (O-2), with a carried patch meanwhile.
  - (b) A code life the core stamps per network, measured once.
  - (c) No countdown; "Get a new code" always shows.
  - Each is one slice to undo. (c) runs until you rule; I recommend (a) after it.
- Owner: V2-110's erase scope, asked 2026-11-22.
  - My default, which slices 4 to 6 build: erase the account's chats and messages, its rows and keys in the network
    file, and the person rows no other account uses. Keep `server_state`, which is the user's and goes at sign-out.
  - The alternative is to keep person rows, so a relink shows names at once.
  - Each choice costs one query and one test to undo.
- Owner: A physical-iPhone proof needs WhatsApp on that same iPhone.
  - (a) Your own account at cutover.
  - (b) A second test number on a test iPhone, which is an account and a spend.
  - Meanwhile the Simulator with the emulator primary is the proof. O-8, the guide's look, still gates slice 11's
    guide, but not its bare Live Activity.
  - The same iPhone proves that `whatsapp://app` opens WhatsApp on iOS, which the chief architect's `app_url` ruling
    requires before slice 8 ships. The Simulator cannot install WhatsApp, so slice 10 cannot prove it.
- Chief architect: A link in progress and `Background` (RFC §5.6, app-lifecycle's). If slice 10 shows suspension
  kills pairing, I propose the iOS adaptor holds a background task while `ObserveLink` shows a display-and-wait row.
  Ruled (chief architect, 2026-12-04): rejected as written. The adaptor already holds a background task for every `Background`, which keeps the connections for `backgroundGrace` inside it (`Foreground` sets `connected` even with no account, `core/lifecycle/lifecycle.go:299`) and never ends a link run (`lifecycle.go:514`); so a link already lives as long as that task, up to the grace. A second task started from `ObserveLink` would tie the platform adaptor to one feature's stream. If slice 10 shows pairing dies before the OS's stated deadline, the fix is in the core: a link waiting on the person is one more reason `Background` holds, to the OS's deadline rather than the grace, with no app code. If it dies at the OS's deadline, no task extends it, and slice 11 is designed inside that time (the guide, the Live Activity, honest copy). Any OS mechanism that grants more, such as the `BGContinuedProcessingTask` RFC §5.6 already uses for the long import, is a lifecycle row `app-lifecycle`'s owner proposes with slice 10's numbers.
  Taken: slice 11 holds no task of its own. Slice 10 runs with `app-lifecycle`'s adaptor (its slice 3) and records,
  for each run, when iOS suspended the app against `backgroundGrace` and the OS's stated deadline. Slice 11 is cut
  from whichever of the ruling's two cases holds; its numbers go to `app-lifecycle`'s owner either way.
- Chief architect: `LinkFlow.app_url` (slice 8).
  - `whatsapp.New` sets a new `bridge.Network.AppURL`.
  - `core.New` passes it to `account.New`, which returns it on every flow; it is empty with no network.
  - The `add-network` recipe's step 2 gains the field.
  Ruled (chief architect, 2026-12-04): with `chat-list`'s network icon, accepted with a change. What a network package states that bridgev2's `BridgeName` lacks lives on `bridge.Network`, filled by the package: `AppURL` here, and the embedded logo `chat-list`'s badge needs (`BridgeName.NetworkIcon` names a file on maunium.net's media server, which a phone must never fetch). Each reaches the apps on the rows that need it, as `network_name` does. The `add-network` recipe gains each in the commit that adds it, and this ruling approves that recipe change. Before the field ships, slices 10 and 12 prove that `whatsapp://app` opens WhatsApp on both platforms; if Android needs another form, the field still carries one value per network.
  Taken: slice 8 as ruled. Slice 12 proves Android on `telephone-wa-primary`. iOS needs WhatsApp on an iPhone, so its
  proof joins the physical-iPhone Owner line above. Slice 8 is carded once both are recorded here. Slice 8 and
  `chat-list`'s logo each add their own `bridge.Network` field and its `add-network` step.
- Chief architect: When a network's last account unlinks, the lifecycle stops its bridge, deletes
  `networks/<name>.sqlite` and its WAL, and reopens it empty (slice 6). This is the one way to drop ghost rows without
  SQL on upstream tables.
  Ruled (chief architect, 2026-12-04): accepted. RFC §5.4 already says the file goes with the network's last account, so only the mechanism is new. The method lives in `core/lifecycle` and runs under the turn. It ends that network's link runs first; stops the bridge and every goroutine started on it (the history workers, and the per-chat hand-overs `sending`'s slice 6 adds); removes the file with its `-wal` and `-shm`; and reopens through the same function `Start` uses. `account` takes it as a function value, as it takes `LoadBridge` (proposal 0030 item 4); slice 6's done condition includes a test that no service keeps the old bridge after the swap. It is the same restart `notifications`' two-process line needs after the extension connects, so one method serves both. The Matrix side's `Start` must stay safe to rerun on a live core: today it runs only `sweepStaged`. Risk high; the security engineer reviews the erase.
  Taken: slice 6 (V2-176), rewritten to the ruling. Slice 6 builds the method: `notifications` split its slice 18,
  and the half that restarts the bridge (18b) needs V2-176. Slice 18b calls the method without removing the file.
- Chief architect: An unlink should drop the linked account's push endpoint. `device.proto` has no call for it.
  That is notifications' boundary, and I will not build it here.
  Ruled (chief architect, 2026-12-04): with `notifications`' stale-endpoint line, accepted with a change: not a call in unlink, but proposal 0027's ensure, keeping the server's endpoints for this device equal to the core's logins (`notifications`' `KeepLinkedAccounts`). An unlink made offline, or a call that was lost, is then dropped at the next trigger with no queue. It matters on iOS: an offline unlink leaves the companion listed, WhatsApp may keep pushing, and without the filtering entitlement every doorbell must show something (RFC §5.8). `notifications` builds it; this feature's unlink only deletes the account row.
  Taken: no slice here calls the server. Slice 4's "Must not change" holds it.
- Chief architect: Whose is a group two of the user's accounts share? It blocks V2-110. `more-networks` and I agree
  on per account, but not on doing it by `SplitPortals` alone.
  - Where we agree.
    - A group two of the user's accounts are in is a chat per account. That is what `0002_read_model.sql` says a chat
      is, and what the source apps show (two apps, C150).
    - My objection, that (b) breaks the one-room-per-chat id, was wrong (the corrected (b) above).
  - Why `SplitPortals` alone is not enough.
    - It turns the shared bit off for every group. `CreateRoom` writes `Shared: key.Receiver == ""`
      (`core/bridge/intent.go#CreateRoom`). `chat.shared` is the one source of `canon.FormatCanonicalID`'s `shared`
      (`core/store/0005_chat_shared.sql`). Once every portal has a receiver, every group's canonical id becomes that
      account's own chat key. `shared/canon/canon.go#FormatCanonicalID` says so itself: split portals "would share
      nothing".
    - Space members are different users on different phones. They then stop sharing a group's suggestion targets,
      replyable flags and doorbells. `suggestions`' V2-378 keys targets by `(canonical_id, message_id)` for exactly
      this (SU-4, C104; `suggestions.md`, "The cache cannot be group-common"). `more-networks` slice 14's "Must not
      change" does not name it.
    - The change is one-way. Once a network file is migrated, a start with the setting off fails
      (`bridgev2/bridge.go#MigrateToSplitPortals`, `ErrCannotDisableSplitPortals`). Every file is disposable only
      until V5-01.
    - A small correction to `more-networks`' line: a shared group becomes one portal per account, not one portal.
  - Options.
    1. (b) with a new source for the shared bit. Each network package states which conversations every member shares,
       on `bridge.Network` beside `AppURL`. For WhatsApp, those are the JIDs `makeWAPortalKey` leaves without a
       receiver when the setting is off: groups and newsletters. `CreateRoom` then writes `shared` from that, not
       from `Receiver`.
       - It keeps per-account chats, per-account sends and shared canonical ids.
       - The cost: the network package restates a fact the connector holds, so the two can drift. A unit test per
         package compares the statement with the connector's key when the setting is off.
    2. (a) as the end state, without `SplitPortals`. At unlink, the shared chat is re-homed and re-keyed to a
       remaining login: one query and a test in V2-110. Canonical ids are unchanged.
       - The group shows once, under the account it was made for.
       - bridgev2 picks which login sends into it (`bridgev2/portal.go#FindPreferredLogin`), so the user cannot choose
         which account speaks, as they can in the source app.
       - `more-networks` slice 14 is dropped.
    3. (a) now in V2-110, then option 1 as slice 14. V2-110 starts today, and slice 14 later deletes the re-home.
  - I recommend option 1, in this order:
    - First, `more-networks` slice 14, carrying the shared-bit source. It no longer needs V2-110. Its unlink done
      condition moves to V2-110.
    - Then V2-110, which needs slice 14. It gains a two-logins test: A and B share group G, and `Unlink(A)` leaves
      B's G chat, messages and canonical id whole. It writes no code for shared chats.
    - The finding then cannot occur, and nothing is built twice.
  - What waits on the ruling:
    - V2-110, and through it V2-175 to V2-178;
    - `app-lifecycle`'s V2-216, `whatsapp-fidelity`'s V2-264 and `settings-and-devices`' V2-368, through V2-177;
    - `account-erasure`'s deletion, which runs this unlink.
  - When it is ruled, the line goes to `more-networks`' owner for slice 14 and to me for V2-110's `needs` and Notes.
    `suggestions`' owner should read option 1's done condition.
  Ruled (chief architect, 2026-12-07): option 1, in the order recommended. Checked: `makeWAPortalKey` (mautrix-whatsapp `connector/id.go:16-28`) gives a group or newsletter a receiver only under `SplitPortals`; `CreateRoom` writes `Shared: key.Receiver == ""` (`core/bridge/intent.go:317`); and `FormatChatKey` includes the login while `formatChatRoomID` names a chat row, so two accounts' portals for one group get two chat keys and two rooms with no collision. A chat per account is what `0002_read_model.sql` and C150 say and what bridgev2's own setting builds, so V2-110's finding becomes impossible rather than handled; option 2 would add a re-home path and let bridgev2 choose which account speaks. The shared bit comes from a per-network fact on `bridge.Network` beside `AppURL`, as the `app_url` ruling places such facts; `CreateRoom` writes `shared` from it, its no-receiver branch through `portal.CapState.Source` goes (bridgev2 refuses a key without a receiver once split, `portal.go:228`), and so does `canon.FormatCanonicalID`'s "would share nothing". Slice 14 drops its need on V2-110 and carries the fact, that deletion and a test that one group's canonical id is the same from two of the user's accounts and from another user's (V2-378 keys targets by it); it lands before V5-01, since `ErrCannotDisableSplitPortals` makes the switch one-way. Its drift test compares each package's statement with the connector's key under the setting off, by whatever route the mautrix engineer finds. Then V2-110 needs slice 14, gains the two-logins test, and writes no shared-chat code.
- **Placement:**
  - Settings-and-devices (V4-05, ios-engineer) draws the linked-apps list and its Unlink over `ObserveSyncStatus` and
    `Unlink`. That includes CN-6's wording ("Link a chat app", "3 apps linked") and two accounts on one network told
    apart.
  - CN-7, a replacement phone, is first-run plus slice 13 here. Its "missing history shown honestly" belongs to
    history-ring.
  - V4-01's "Android PiP pairing" moves here (slice 12), as does V3-11's link part, which the lead drops from V3-11
    once slice 12 is carded.
  - `first-run` sends `SETUP_STEP_CHAT_APP_LINKED` from `account` rows (its slice 7) and owns HI-1's import progress at
    link (its slices 2, 4, 6 and 8). No slice here builds either.
  - Other owners waiting on a link slice's ticket can now name it:
    - slice 10 is V2-398 (`history-ring`, `background-catch-up`);
    - slice 12 is V2-399 (`first-run` slice 11, `settings-and-devices` slice 6, `background-catch-up`);
    - slice 15 is V2-400 on iOS and V2-401 on Android (`more-networks` slice 10).
  - A deleted account's cached media files go with the media cache's own erase (`media-and-chat-info`'s `FetchMedia`
    ruling: "a deleted message, chat or account removes its cached files"). Slice 4 adds no file erase.

## Slices

Each slice opens this file first.

What no slice changes:
- Frozen `packages/`. Kept v1 code is copied, never edited.
- The in-memory-only rule for link steps and values (RFC §5.3, V2-31).
- Any file outside the slice's list, unless it says so here.

A schema change is its own first commit, through `mise run gen`.

Carded in build order: V2-173 (done), V2-174, V2-110, V2-175, V2-176, V2-177, V2-178, then (2026-12-07) V2-398,
V2-399, V2-400, V2-401. V3-03 (slice 9) keeps its earlier rank, since it waits on V3-01 and leads the iOS path.
V2-110 is blocked on the Chief architect line "Whose is a group two of the user's accounts share", and V2-175 to
V2-178 wait behind it. Not carded yet, and why:
- Slice 8, until `whatsapp://app` is proven on both platforms (V2-399 on Android; the physical-iPhone Owner line on
  iOS).
- Slice 11, which is recut at my next return from slice 10's numbers (V2-398).
- Slice 14, which waits on the owner.

1. **V2-05 Expose generic login steps** (done, e126a2f22).
2. **WhatsApp offers the pairing-code flow alone, in the owner's words** (V2-173, done, be17cccef). mautrix-engineer,
   Sonnet.
   - Recipes: `add-network`, then `add-test`.
   - Files:
     - `core/networks/whatsapp/whatsapp.go`. `GetLoginFlows` drops `connector.LoginFlowIDQR` and its full-sync twin,
       and lists "Pairing code" first. The flow's `detail` is the owner's Link WhatsApp line from `docs/product.md`
       NF-2, word for word.
     - `core/networks/whatsapp/whatsapp_test.go`. Its QR cases (`:109`, `:325`, `:326`) go with the flow.
     - `core/harness/app/link.go`, only if a flow name changes.
   - Done when:
     - `LinkFlows` returns no QR flow, with the pairing-code flow first.
     - `core/flows/linking` still links.
     - `mise run check` passes.
   - Must not change:
     - the schema;
     - `CreateLogin`'s suffix handling;
     - the full-sync patches, which wait on the owner.
3. **The linked device carries the CN-4 name** (V2-174). mautrix-engineer, Sonnet.
   - Recipe: `add-network`, step 3 (the config golden).
   - Files: `core/networks/whatsapp/config/config.go`, its `testdata/upstream.diff`, and `config_test.go`.
   - First read how Beeper ships mautrix-whatsapp's `os_name` and `browser_name`, and cite the source in the commit
     body.
   - Delete the comment that says the name is the owner's call.
   - Done when:
     - the golden shows the new value;
     - slice 10's run screenshots the primary's Linked devices list reading it.
   - Must not change: upstream's `PairClientChrome` pairing name.
4. **Unlink erases the account from `core.sqlite` through bridgev2's logout** (V2-110, rewritten). core-engineer,
   Opus (an erase; `risk: high`). It builds the default under the erase-scope Owner line. Blocked 2026-12-07 on its
   review's shared-chat finding, now the Chief architect line "Whose is a group two of the user's accounts share". The
   ruling sets its `needs` and whether it gains the two-logins test or the re-home.
   - Recipes: `add-core-service` (step 2: account gains a `loadStore` read), then `add-test`, failing test first.
   - Files:
     - `core/account/unlink.go`, new:
       - Parse the key with `shared/canon` and find the `UserLogin`.
       - Call `ul.Delete(ctx, status.BridgeState{StateEvent: status.StateLoggedOut}, bridgev2.DeleteOpts{LogoutRemote:
         true, BlockingCleanup: true})`.
       - Then call `Store.DeleteAccount`.
       - Then delete the `person` rows no remaining account's chat names. The query is new, in
         `core/store/queries.sql`.
     - `core/account/account.go`.
     - `core/core.go`, which passes `life.LoadStore` to `account.New` beside `life.LoadBridge` (`core/core.go:50`).
     - `core/bridge/build.go`: `CleanupOnLogout{Enabled: true}`, Manual set to delete for every class, BadCredentials
       set to nothing.
     - `core/networks/whatsapp/config/testdata/upstream.diff`.
     - `core/account/link_run.go`: its unlinking branch calls the new function.
     - `core/harness/phone/phone.go`: the fake answers `remove-companion-device` and drops the device from its list.
     - `core/flows/linking/unlink_test.go`, new. V2-69's "account" arm moves here from `core/bridge/intent_test.go:817`,
       onto the path the product takes.
     - `core/account/unlink_bench_test.go`.
   - Done when:
     - The flow test links through the fake phone, receives messages and a contact name that hold
       `sink.Sentinel` (`shared/harness/sink`), and calls `Unlink`.
     - After that, `core.sqlite` and its WAL hold no sentinel, and the fake phone no longer lists the companion.
     - The bench unlinks 500 chats in under 2 s on the Mac. If it is slower, the Matrix side's `DeleteRoom` skips its
       per-chat erase while its account is being unlinked, and `DeleteAccount`'s single truncation covers it.
   - Must not change:
     - `Store.Erase`'s contract;
     - `DeleteRoom`'s per-chat erase when the network deletes a chat;
     - the server: unlink calls nothing there, and `server_state` stays (it goes at sign-out);
     - `UnlinkResponse`, which slice 5 changes.
5. **Unlink scrubs the network's file, offline too, and says whether the network confirmed it** (V2-175).
   core-engineer with the mautrix-engineer's patch, Opus (an erase and an upstream patch; `risk: high`). Needs V2-110.
   - Recipe: `add-test`, failing test first. The upstream fix follows RFC §5.3's four steps.
   - Files:
     - First commit, through `mise run gen`: `schema/core/v1/account.proto`. `UnlinkResponse.outcome`, a new enum
       `UnlinkOutcome` (NONE): `UNLINK_OUTCOME_UNLINKED`, "the network was told and dropped this device";
       `UNLINK_OUTCOME_UNLINKED_HERE_ONLY`, "the network could not be told, so its own list may still show this
       device". Its message comment replaces "UnlinkResponse is empty". The same commit fixes `SubmitLinkStep`'s
       `Accepted` comment (`account.proto:86`): the values were taken, and the row's `error` carries any problem.
     - `third_party/patches/go.mau.fi/mautrix-whatsapp/NNNN-delete-the-device-store-when-remote-logout-fails.patch`.
       NNNN is the next free number in that folder when the slice commits (`whatsapp-fidelity`'s rule).
       Its header holds the upstream pull request's text.
     - `shared/database`: the `wal_checkpoint(TRUNCATE)` that `File.Checkpoint` runs is promoted to a function on a
       `*sql.DB` (rule of two), which `File.Checkpoint` then calls. The network file is a bare `*sql.DB`.
     - `core/store/store.go`: a `TruncateNetworkWAL` that calls it.
     - `core/account/unlink.go`: reads the account row's last bridge state before the logout and answers the
       outcome; calls `TruncateNetworkWAL` last.
     - `core/flows/linking/unlink_test.go`.
   - Done when:
     - with the fake phone offline during `Unlink`, `networks/whatsapp.sqlite` and its WAL no longer hold the device's
       identity key, its history-sync rows, or its portal and message rows;
     - that unlink answers `UNLINKED_HERE_ONLY`, and slice 4's online unlink answers `UNLINKED`;
     - the patch applies through the carried-patch tooling, and its header holds the pull request's text, which names
       the gap: `LogoutRemote` returns no error, so a request lost while connected reads as `UNLINKED`.
   - Ghost names may remain. Slice 6 takes them.
   - Must not change: another login's rows in the same file; whatsmeow (the fix is mautrix-whatsapp's).
6. **A network's file goes with its last account** (V2-176). core-engineer, Opus (an erase on a live core;
   `risk: high`), the security engineer reviewing the erase. Needs V2-175.
   - Recipe: `add-test`, failing test first.
   - Files:
     - `core/lifecycle/`: one verb-named method (`RestartBridge`, or a better verb) that, under the turn:
       1. ends that network's link runs, through a function `account` passes, as `Close(closeLinks)` takes one
          (`core/lifecycle/lifecycle.go:165`);
       2. stops the bridge and every goroutine started on it: the history workers, and `sending`'s per-chat hand-overs
          once its slice 6 adds them;
       3. only when asked, removes `networks/<name>.sqlite` with its `-wal` and `-shm`;
       4. opens the bridge again through the same function `Start` uses.
     - `core/account/unlink.go`: after the last account on a network goes, calls the method, which `account` takes as
       a function value, as it takes `LoadBridge` (proposal 0030 item 4).
     - `core/core.go`.
     - The flow test, and a lifecycle test.
   - The Matrix side's `Start` must stay safe to run again on a live core. Today it runs only `sweepStaged`; keep it
     so, and say so in its doc.
   - Done when:
     - unlinking the only account leaves no ghost name in `networks/whatsapp.sqlite` or its WAL;
     - a test shows no service holds the old bridge after the swap: every read goes through `LoadBridge`;
     - a link started after the swap links;
     - a unit test shows unlink never calls the method while another account on the network remains;
     - the security engineer's verdict passes.
   - Must not change: `Start`'s effect on a fresh start; `Close`; `notifications`' slice 18 reuses the method without
     the removal, so the removal stays an argument, never a second method.
7. **ObserveSyncStatus lists the linked accounts** (V2-177). core-engineer, Sonnet. Needs V2-110.
   - Recipes: `add-core-service`, then `add-test`. The reference is the inbox's observed query with `store.Diff`.
   - A preparatory commit, by the rule of two: turn `isSignedOut`'s switch (`core/bridge/outcome.go:75`) into one
     exported `core/bridge` function. It maps every `status.BridgeStateEvent` to `corev1.SyncState`, and
     `isSignedOut` uses it.
     - `StateConnecting` maps to `CONNECTING`.
     - `StateBackfilling` maps to `SYNCING`.
     - `StateConnected` maps to `CONNECTED`.
     - `StateTransientDisconnect` and `StateUnknownError` map to `RECONNECTING`.
     - `StateBadCredentials`, `StateLoggedOut` and `StateUnconfigured` map to `UNLINKED`.
     - The rest map to `CONNECTING`.
   - Files:
     - `core/account/status.go`, new.
     - `core/store/queries.sql` (`ListAccounts`).
     - `core/store/account.go`, new.
     - their tests.
   - Done when an L1 test shows, in link order, that a link inserts a row, a state change updates it, and `Unlink`
     removes it.
   - `PAUSED` and `WAITING_FOR_NETWORK` are never answered here; they wait on the line for `app-lifecycle`'s owner
     under What is wrong.
   - Must not change: `SendBridgeStatus`'s outbox wake; `isSignedOut`'s answers; the exhaustive switch over every
     state mautrix declares.
8. **`LinkFlow.app_url`.** mautrix-engineer, Sonnet.
   - Ruled (accepted with a change). Not carded until `whatsapp://app` is proven on Android (slice 12) and on an
     iPhone (the Owner line).
   - Recipes: `add-recipe`, to change `add-network`, then `add-test`.
   - Files:
     - First commit: `schema/core/v1/account.proto`. It adds `app_url` (NONE): "the network's own app, which the
       guide's Continue button opens; empty for none".
     - `core/bridge/bridge.go` (`Network.AppURL`).
     - `core/networks/whatsapp/whatsapp.go` (`whatsapp://app`).
     - `core/core.go`.
     - `core/account/account.go` and `core/account/link.go`.
     - `.claude/skills/add-network/SKILL.md`.
   - Done when `LinkFlows` carries the URL, and a test with no network shows it empty.
9. **iOS link screens** (V3-03, rewritten). ios-engineer, Sonnet. Needs V3-01 (`app-lifecycle` slice 1) and
   `first-run` slice 9's flow page.
   - No screen recipe exists, and V3-07 waits on this slice (What is wrong). RFC §6.3 and
     `ios/Packages/Features/Chats/` stand in; this package becomes `add-screen`'s multi-step reference, so keep it plain.
   - Files: a new `ios/Packages/Features/Linking/` package, with one `@Observable` view model per screen and snapshot
     tests (`add-snapshot-test`), wired from the app's routes. Each screen is `first-run`'s `FlowPage`.
   - Screens:
     - One row per network from `LinkFlows`, showing its first flow's `detail`.
     - `UserInput`, with a keyboard for each field type. A phone field has a country picker that defaults to +60.
     - "Asking {network} for a code", from `Accepted` until the next row.
     - The code as XXXX-XXXX, with Copy and "Get a new code". "Continue in {network}" appears once slice 8 lands.
     - Failed, with its message and "Start again", which fills in same-id fields from memory.
     - Complete, which goes to the chats.
     - Back, which calls `CancelLink`.
   - Done when snapshots of every state pass in light and dark, and the art director passes them.
   - Must not change: the core API. A missing field gets a line here, never a workaround.
10. **iOS links the test number, and the trip to WhatsApp is measured** (V2-398). This is V3-03's old done condition.
    ios-engineer, Sonnet.
    - Needs slices 2 (done), 3 (V2-174) and 9 (V3-03), and `app-lifecycle`'s adaptor (V2-196), without which
      `Background` is never called and the numbers mean nothing.
    - It writes its results in a bullet "Measured: iOS linking" under What is wrong, and edits no other part of this
      file.
    - Run it from a fresh install on the Simulator, with the code typed on `telephone-wa-primary`. For each background
      run, record when iOS suspended the app, against `backgroundGrace` and the OS's stated deadline.
    - Done when:
      - the chats appear, with the time from Complete to the first row recorded;
      - the link has been repeated after 0, 30, 60 and 120 s in the background, and the four results are written under
        What is wrong here;
      - slice 3's Linked devices screenshot is taken;
      - whether a passkey step appeared is noted.
    - Must not change: any product code. A fix becomes a new slice.
11. **iOS: pairing survives the trip to WhatsApp.**
    - Blocked: it waits on slice 10's numbers and, for the guide's look, on O-8. Recut at my next return.
    - Files:
      - The Live Activity: copy `packages/client/messenger/plugins/pairing-widget/PairingCodeLiveActivity.swift` and
        `packages/client/messenger/modules/connector-runtime/ios/PairingCodeAttributes.swift` into `ios/`. Move them;
        do not rewrite them.
      - No background task in the adaptor (ruled). If pairing died before the OS's deadline, the core fix instead: in
        `core/lifecycle`, a link waiting on the person makes `Background` hold to the OS's deadline rather than
        `backgroundGrace`, with no app code. If it died at the deadline, nothing extends it.
    - Done when slice 10's 60 s and 120 s runs link. Where they cannot, the code screen tells the person how long they
      have before they leave.
12. **Android link screens and the PiP guide** (V2-399). This takes in V3-11's link part and V4-01's PiP.
    android-engineer, Sonnet.
    - Needs `app-lifecycle` slices 4 (V2-197) and 6 (V2-212), `first-run` slice 9's Android flow page (V2-282), and
      slices 2 (done), 3 (V2-174) and 9 (V3-03, whose screens it matches). It uses V3-07's `add-screen` if that has landed.
    - The guide's step pictures stay v1's kept art until O-8 decides them. CN-2 already decides the slideshow itself.
    - It writes its results in a bullet "Measured: Android linking" under What is wrong.
    - Files:
      - `android/feature/linking/`: slice 9's screens in Compose, Material 3 Expressive.
      - The guide, copied from
        `packages/client/messenger/modules/connector-runtime/android/src/main/java/computer/telephone/connectors/pairing/*.kt`.
    - Done when:
      - the Roborazzi snapshots pass and the art director passes them;
      - the test number links on `telephone-wa-primary` itself, with the guide showing over WhatsApp;
      - `adb -s <primary> shell am start -a android.intent.action.VIEW -d whatsapp://app` opens WhatsApp, recorded
        here for slice 8;
      - the timings are recorded.
13. **Relink an unlinked account in place** (V2-178). core-engineer, Opus (it replaces a login's keys;
    `risk: high`). Needs V2-110.
    - Recipes: a schema commit first, then `add-test`, failing test first.
    - Files:
      - `schema/core/v1/account.proto`: `StartLinkRequest.relink_account_key` (IDENTIFIER).
      - `core/account/link.go`: when the flow's process implements `bridgev2.LoginProcessWithOverride`, starts it
        with `StartWithOverride(ctx, ul)`, so mautrix-whatsapp submits the number itself
        (`third_party/gen/go.mau.fi/mautrix-whatsapp/pkg/connector/login.go:156`, `:179`). A process without it
        fails the link with fixed copy.
      - `core/harness/phone`, if the fake cannot yet move a login to bad credentials.
      - The flow test.
    - Done when:
      - an account whose bridge state is `BAD_CREDENTIALS` (`UNLINKED` to the apps), whose chats slice 4 kept,
        relinks under the same key with its chats kept, and the person types only WhatsApp's code;
      - the old device's identity key is gone from `networks/whatsapp.sqlite` and its WAL after the relink;
      - a key that names no account, or a connected one, fails the link with fixed copy.
    - Must not change: CN-5. A relink is never automatic.
14. **CN-1's countdown.**
    - Blocked: it waits on the owner's ruling, and on the chief architect's if the ruling is (a) or (b).
    - Files follow the option chosen.
    - Done when the code screen and the Live Activity count down to the code's real end, and "Get a new code" shows at
      zero.
15. **The cookies step on both apps** (V2-400 iOS, needs V3-03; V2-401 Android, needs V2-399 and V2-400). ios-engineer and
    android-engineer, `risk: high`: session cookies are the account's keys, and link values live in memory only.
    - Lands before the first cookies network's apps slice (`more-networks` slice 10, CN-3). Its first cookies network
      in the core is V2-395. The UI tests need no account.
    - Files:
      - A web view screen per app, drawing `LinkStepKind.Cookies` whole: `initial_cookies`, `url` with `user_agent`,
        each field's `sources`, `extract_js`, `wait_for_url_pattern` and `hidden`. Each sits in that app's linking
        package.
      - Cookie matching and reading are copied from the kept `MetaLoginCookies.swift` and `MetaLoginCookies.kt`, v1's
        cookie sources for the Go runtime. They are not web views, and they cover cookie sources only.
      - Meta uses only cookie sources and `wait_for_url_pattern`. A request-header or `extract_js` source that a
        platform cannot read gets a line here, and its field fails with fixed copy.
    - No cookie outlives the step.
      - iOS builds the web view on `WKWebsiteDataStore.nonPersistent()`. v1 used the default store and cleared it
        afterwards, so a crash in between left the session on disk.
      - Android's `CookieManager` is one persistent store for the whole process. It is cleared before the step and
        again whenever the step ends, and the WebView keeps no cache.
    - Done when:
      - a UI test on each app, over a fake `AccountService`, drives `TestACookiesStepReachesTheAppWhole`'s step to a
        submitted answer from a bundled page;
      - after submit and after Back, no store on the device holds the page's cookie;
      - the security engineer's verdict passes.
