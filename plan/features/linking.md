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

Read whole at d8ad8fed9. Checked again at 6074fd7eb: slice 3 (V2-174) merged at ed50c5b34 (slice 2, V2-173, at
be17cccef) and no other slice has; the cited anchors were spot-checked and two line numbers moved; and the fake phone
now links a second account by pairing code (6ad3027ed), which the two-account tests below use.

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
  `bridge.Open` (`core/bridge/bridge.go:400`), so `shared/database`'s `File.Checkpoint` cannot reach it.
- `bridge.BuildConfig` (`core/bridge/build.go:24`) leaves `cleanup_on_logout` off, so bridgev2 keeps a logged-out
  login's portals.

**Network: `core/networks/whatsapp`.**
- `whatsapp.go#GetLoginFlows` returns two flows, both described in the owner's Link WhatsApp line (V2-173):
  - upstream's "Pairing code";
  - the same again with `-full-sync`, which sets account-wide full sync at pairing through the carried patches
    whatsmeow 0002 and mautrix-whatsapp 0007. Ruled out (owner L19, chief architect 2026-12-08); slice 16 deletes it.
  - Upstream's QR flow is not offered.
- `config/config.go` sets `DeviceName = "Chrome (Linux)"` as `OSName` (V2-174). The owner's L70 reverses it to the
  product's own name (slice 17).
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
- The fake phone takes every `md` IQ as pairing (`core/harness/phone/phone.go:264`), so it cannot answer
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
- The kept v1 platform code (RFC §6.6) sits on the archive branch, under `packages/`:
  - `pairing-widget/PairingCodeLiveActivity.swift`
  - `connector-runtime/ios/PairingCode*.swift`
  - `MetaLoginCookies.swift`
  - Android `connectors/pairing/*.kt`, the PiP guide
  - `MetaLoginCookies.kt`

## What is wrong

- **V2-177: the account read model has no link order.** `ReadAccount` assigns `account.id` on the first
  Matrix-side write. A complete link only publishes its `ObserveLink` row, and bridgev2 drains each login's
  status queue independently. An L1 probe completed two links before either report reached the Matrix side:
  `core.sqlite` held zero accounts. Delivering the second login's first status before the first produced row
  IDs `[2, 1]` in link order. `ListAccounts` over those rows cannot fulfill the order specified by
  `AccountService.ObserveSyncStatus`. Decide where to persist link completion order and how to order existing
  accounts, or explicitly define the API's order as the read model's first observation.
  Ruled (chief architect, 2026-12-14): the contract stays "in the order the accounts were linked", and `account.id`
  is that order. No column and no schema change: a `linked_at` would be a second ordering source beside the id.
  - A link records its account when its connector completes it. `linkRun.run`'s `completed` branch writes the row
    first, through the Matrix side's live-account rule: `readLiveAccount`, exported from `core/bridge` by the rule of
    two. A login bridgev2 has deleted meanwhile, as an unlink just after Complete deletes it, writes nothing, so no
    erased account comes back. The `unlinking` branch writes nothing.
  - `ReadAccount` answers an existing row's id, so a network write that came first keeps its row. Links that do not
    overlap number in link order, whatever order bridgev2's status queues drain in. Two links that complete together
    number in the order the core recorded them, the only order there is. `ListAccounts` orders by `id`.
  - A row with no bridge state yet reads `CONNECTING` (the mapping's "the rest"), as a row the network wrote first
    always could. A relink in place keeps its row and its place; a new link of an account once unlinked comes last.
  - Legacy: none. No v3 `core.sqlite` holds a real account: test data is disposable, and the owner re-pairs at
    cutover (D14). Existing rows keep their id order, with no backfill.
  - The failing probe is kept beside the hand-off (`docs/scratch/dispatch/handoff/V2-177.probe_test.go`). It becomes
    the L1 test: two links complete, their reports arrive reversed, and the rows read in link order.
  - `app-lifecycle`'s V2-507 edits the same `completed` branch (its report to the lifecycle). Whichever lands second
    converts the other.

**Linking**
- **A person cannot link at all.**
  - No app draws a step, and neither app starts a core. Everything is proven only against a fake.
  - Slices 9 to 12 fix it. They wait on `app-lifecycle` (V3-01 and V2-196 on iOS, V2-197 and V2-212 on Android) and
    on `first-run`'s slice 9, the flow page both features share (V2-279, V2-282).
- **A replay account links, but serves only the link and its history** (messenger outcome; RFC §9.2 step 6).
  - Proposal 0045 is built. The journey tasks build the apps over the replay build's core, and LinkJourney on both
    apps links its replay account through the phone's keypad and reaches Chats holding pairing-history's chats.
  - A restart does not resume yet: until the saved position lands, a relaunched player answers the companion it never
    linked as logged out (401), as the Ruling now says.
  - No committed case holds a live message from another person, a read receipt, or a send in a chat that
    pairing-history's history holds. The send journeys need one test-number recording with all of them. That needs
    `core/cmd/devclient` (V2-107) and the owner's recording session (O-9), then 0045's send pairing in the account.
- **Slice 9 cannot wait on V3-07's screen recipe.** V3-07 `needs: V3-03` and takes this link flow as `add-screen`'s
  multi-step reference, so waiting on it is a cycle. Slice 9 is V3-03, built to RFC §6.3 with Chats as the nearest
  screen. V3-07 then writes the recipe from it. Slice 12 uses the recipe if it has landed by then.
- **Slice 9 (V3-03) is built on both apps, and the journeys reach its first step** (ftue-growth-specialist,
  2026-12-13 and 14).
  - Built: `ios/Packages/Features/Linking/` and `android/feature/linking/`, each with Networks and the link flow on
    `first-run`'s flow page, and the routes `Route.Link` (`/link`) and `Route.LinkFlow` (`/link/{flow_key}`), wired in
    both apps' `RouteStack`. The model and its nine tests run over the generated fake on each app.
  - The entry, built as the default until the owner rules: Chats with no chat at all, once the core's first update
    says so, shows "No chats yet" with "Link a chat app", which pushes `Route.Link`. A Chats with rows never shows
    it. `LinkJourney` on each app goes there on a fresh install signed out, opens WhatsApp's first step from the real
    core (it asks for the phone number), and comes back to the empty Chats with Back twice: the step, which cancels
    the link, then Networks. `test:ios-journey` and `test:android-journey` run it on its own fresh install before
    the seeded journeys.
  - Decision (owner, open): (a) Chats' empty state offers "Link a chat app" (built, above); or (b) the journeys reach
    linking only through first run's root (V2-483) or Settings (V2-366, V2-368), and Chats' empty state loses its
    action. Mine: (a), since it is the first thing a person without an account sees. Overturning it is one action on
    each app, and `LinkJourney` then starts from the new entry. The empty state shows for an account linked with no
    chat yet too, which slice 10's import row may change.
  - **The phone field has no country picker.** The slice asks for one that starts at +60, but neither app has a
    list of countries and their dial codes (no libphonenumber, no generated list), and the core API must not change.
    Built: an editable dial code before the number, starting at +60 (CN-1), sent as the code followed by the
    number's digits. Chief architect: where a picker's list comes from (the platform's regions with a generated
    code table, or a library), so both apps show the same list.
  - Mine, recorded for review: "Get a new code" starts a new link and sends the number already typed, so the person
    sees the next code without typing again; "Start again", after a failure, fills in the same fields and waits for
    Continue, since the failure may be the number itself. A QR or cookies step, which WhatsApp no longer lists,
    shows "This version can't show {network}'s next step yet." with Back alone.
  - Networks shows no spinner while LinkFlows answers, which the core does from memory at once; the rows appear
    under the words. The waits that do take time (Starting, Asking) wait in the primary button.
  - Every wait's way out is Back: the navigation bar's on iOS, and the system's on Android, where no screen in the
    app draws a back arrow yet. Leaving calls CancelLink.
  - **iOS L3 flaked on the link screens' glass primary; fixed in the screen snapshots' capture** (2026-12-14).
    - Cause, measured on the Simulator (`docs/scratch/evidence/outcome-link-screens/glass-probe/`): a Liquid Glass
      control draws a first image, its rim a step off, for about a third of a second after the first capture, then its
      settled one. It held on every glass screen probed and on a bare `.glassProminent` button (run 4, transcribed),
      so it is the glass, not the page. `ScreenSnapshotTests` took an image as settled after four equal captures, and
      fast turns caught the first image that often. Its own rule, run as a probe (run 7, 480 mounts), returned the
      first image in 20 to 100% of mounts with no gap between turns, 0 to 13% at 40 ms, and never at 150 ms or 1.5 s.
      LinkFlowScreen.Complete in light was committed as that first image (783 pixels, at most 2 a channel).
    - The glass also draws a rare third image, one capture at a time, off by one a channel at the capsule's left end.
      Neither rule returned it, across 850 mounts (runs 7 and 8).
    - Fix: a screen counts as settled once its drawing holds for three turns and for a second, within a 30-second
      limit, so neither a fast host nor a slow one takes the first image. In run 8 (370 mounts at five turn gaps, 0 to
      1,500 ms), every capture of the failing screens returned the same bytes as its reference. No precision was
      lowered, no image excluded and no retry added. Complete in light was re-recorded to its settled image. So was
      ConversationScreen.ShortChat in light, which moved by 27 pixels on one row at the composer, at most 1 a
      channel. The composer's glass was not probed, so that image is not shown to have been the first image.
    - `test:ios-l3` then got past its snapshots and failed at its accessibility judge (`tools/cmd/accessibility`), the
      same 28 findings on every run; earlier runs never reached the judge. A probe ran the judge's audit passes on one
      page at a time with one change at a time (`docs/scratch/evidence/outcome-link-screens/audit-probe/`). Sixteen
      are fixed in the components:
      - "Continue" waiting (Starting, Asking, FlowPage's board): its words sat at opacity 0, still in the accessibility
        tree, so the audit measured ink that was not drawn. They are now hidden, which keeps the button's size and
        leaves the tree; the button still reads "Continue, Waiting".
      - Text clipped on the phone number (Number, NumberRefused, Asking): a single-line field, which the audit expects
        to cut at a larger text size. It is now vertical and wraps; the phone pad has no return key to break a line.
      - "Link a chat app" in light (InboxList.Empty): EmptyState's action now has a screen action's type and size, as
        ActionButton's and Android's empty state's do. The EmptyState board fails the same way, but lint.yml keeps it.
    - Five are a capture artefact, fixed in the audit. At the largest text the link screens scroll, and the audit
      judged a screen in one screenful, where page text lay under the bottom bar's glass. That covered "Phone number"
      and put text behind "Start again" and "Try again". Each passed once scrolled clear (`audit-probe/`, SCROLL=1).
      - A screen now pages like a board. Its room ends at its scroll bar's foot, the bottom bar's top.
      - Text cut there counts where a screenful shows it whole. The bar's own controls count on the last screenful,
        once no page text scrolls under them, as the navigation bar's count on the first.
      - A screen's scroll view goes back to its top as the audit tries other text sizes
        (`audit-probe/scroll-probe-log.txt`). A screen opened alone has a board's strip, which sets its page to an
        exact stop for each screenful. Dragged stops landed a point or two apart from run to run, and Xcode's contrast
        audit hangs at one: NetworksScreen.WhatsApp at the largest text, its subtitle starting at y 5.7, 13 of 13
        visits against 0 of 47 at 2 pt either side (`audit-probe/whatsapp-screenful8-rate-*.txt`).
      - A board opened alone runs to the screen's foot, as the audit measures it. Its page was clipped above the home
        indicator, so at the largest text FlowPage's board had "Get a Nudge" cut there, which the audit took as whole
        (`audit-probe/nudge-probe-log.txt`). Ending a board's room at that clip instead moved every board's stops, and
        ChatListRow's and Callout's contrast pass then ran out of time (`audit-probe/judge11/`).
      - Every screen on main audits as before (`audit-probe/judge3/`).
    - Five are kept in lint.yml, for contrast under `*glass`:
      - They are the audit misreading the clear-glass secondary: "Not now" (FlowPage's board, all three variants) and
        "Get a new code" (Code, light and dark). Their labels measure 16.1:1 to 19.6:1 in the audit's own screenshots
        (`audit-probe/contrast-measured.txt`). The clear glass stays (R-4).
      - The owner granted the keep on 2026-12-14 ("agents may make that edit"), for FlowPageBoard and
        LinkFlowScreenCode. A keep holds a whole view for its rule, so any later contrast finding in either is held
        too.
    - Two more, "Create a Space" and "Continue" on FlowPage's board at the largest text, are fixed in the board. Each
      sample was a fixed 640 pt page, so its own text scrolled under its bar, which the board cannot scroll. On the
      custodian's ruling (no whole-view keep) the samples now grow with the text size, as a heading does, and show
      their words clear of the actions.
  - The code's Copy is local to the phone on iOS (`localOnly`, never Handoff) and marked sensitive on Android 13 and
    later, so no clipboard preview or keyboard suggestion shows it.
  - Copy, mine under NF-6 until the owner words it: Networks "Link a Chat App" and "Pick an app you chat on. Its
    chats then show up in one list."; its failure "Couldn't list the apps to link." with Try again; the step page
    "Link {network}" with the flow's detail, Continue, and the field "Country code"; while asking, "Asking {network}
    for a code. This takes up to a minute."; the code page "Enter This Code", "In {network} on your phone, link a
    device with a phone number, and type this code.", "Waiting for {network}. This moves on as soon as the link goes
    through.", "Copy code" and "Get a new code"; Complete "{network} Linked", "Your chats start arriving in a
    moment." and "Open my chats"; Failed "Couldn't Link {network}" with the connector's message, "You can keep using
    the {network} app on your phone as before." and "Start again"; a canceled link "This link was stopped."; a core
    that stops answering "Something on this phone stopped answering. Try again."
- **WhatsApp lists four flows, two of them QR** (`core/networks/whatsapp/whatsapp.go:44`).
  - CN-1 says "never a QR code". One set of screens that has to choose among four rows is not "the same few screens".
  - Delete the QR flows and put the pairing-code flow first.
  - The app's rule becomes "one row per network, which starts that network's first flow". That needs no schema
    change.
  - V3-03's old Notes ("pairing code first, then QR") are gone; V3-03 is rewritten as slice 9.
  - Built (V2-173, be17cccef): the QR flows are gone, and the pairing-code flow is first. The full-sync twin goes in
    slice 16 (V2-436), as the full-history line below rules.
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
  - The owner chose an upstream `ExpiresAt` (L18). How it is carried waits on the Chief architect line "CN-1's
    countdown by a carried `ExpiresAt`" below. Until then, the code screen always shows "Get a new code" and no
    countdown.
- **"Get a new code" makes the person retype their number.**
  - A Failed row ends the run (`core/account/link_run.go:88`), so a restart begins at the number again.
  - Fix in the app: the view model keeps what was typed on this screen, in memory only, and fills in a restarted
    flow's fields that have the same id. The core is unchanged.
- **The wait after the number has no progress and no budget on screen.**
  - `SubmitUserInput` can block for about 60 s without a new row
    (`third_party/gen/go.mau.fi/mautrix-whatsapp/pkg/connector/login.go:217-243`). FR-2 requires a budget.
  - The app shows "Asking {network} for a code" from `Accepted` until the next row. The connector's own 30 s plus
    30 s bounds that wait and ends in Failed with the reason.
- **The linked-device name.**
  - Built (V2-174): `os_name` is "Chrome (Linux)". Beeper publishes no browser-style value (bridge-manager's template
    ships "Beeper (self-hosted)", `browser_name: unknown`), so the name was CN-4's example and upstream's own pairing
    name, and the digest asked the owner.
  - Ruled (owner, 2026-12-07, L70): the product's own name. C130 and CN-4 now say so. Slice 17 (V2-437) sets
    `os_name` back to "telephone.computer".
  - Still unknown (research U3): whether the phone's list reads `os_name` on the pairing-code path, or the name the
    pairing call passes ("Chrome (Linux)", which whatsmeow says WhatsApp's server checks against `Browser (OS)`).
    Slice 10 records which. If the list reads the pairing call's name, the product's name cannot reach it on this path,
    and that becomes an Owner line here; no slice patches the pairing call meanwhile. `browser_name` (the icon) stays
    unchanged.
- **`SubmitLinkStep`'s doc says something false.**
  - `schema/core/v1/account.proto:86` says `Accepted` means "the connector has the values". On a failed check
    (`core/account/link.go:113`), the connector has nothing.
  - Keep the behaviour, since the row's `error` carries the problem, and fix the comment. It rides in slice 5's schema
    commit (the same file), since slice 8 waits on its proofs.
- **A passkey request is a dead end.**
  - The core fails it with "which this app cannot use yet" (`core/account/link_run.go:26`).
  - Slice 10 records whether the test number ever meets it.
  - The Failed screen names the official app as the fallback, which CN-5 already promises.
  - Ruled (owner, 2026-12-07, L75c): keep failing it in v1; the messages stand as written. No slice.
- **No link screen shows a network's real logo** (art director, 2026-12-14; NF-5).
  - The network picker's row (`NetworksScreen`) is text only, and ImportRow's boards draw a neutral stand-in. No app
    bundles a logo.
  - Once V2-416 lands (after V2-300), the network picker's row and the import row both draw the logo reference the
    core serves from the network's package, the same one `chat-list`'s badge draws. Neither app adds an asset
    meanwhile.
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
    - **Blocked V2-110 (review 2026-12-06): an unlink erases a shared chat bridgev2 keeps for another account.**
      Resolved by the chief architect's option 1 (the line "Whose is a group two of the user's accounts share"):
      `more-networks` slice 14 (V2-430) turns on `SplitPortals` with a per-network shared bit, so every portal has a
      receiver and the case below cannot occur. V2-110 needs V2-430 and adds a two-logins test; it writes no
      shared-chat code. What follows is the record of the finding and the options.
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
        - I recommended (a). `more-networks` chose (b) by `SplitPortals`, and I objected that it unshares every
          group's canonical id. The chief architect ruled (b) with a per-network shared bit (option 1), which answers
          the objection.
    - V2-110 replayed onto V2-430 and added a two-account WhatsApp flow. Unlinking A leaves B's group chat
      and timeline intact. The account test verifies B keeps the group's canonical ID. Three 500-chat runs
      after the full check took 715–725 ms on the M4 Pro.
    - Review fix: when logout removed the login before portal cleanup, retry deletes its remaining portals
      through bridgev2 before erasing the account row. The retry test verifies the old portal is gone and the
      other account's room survives.
    - Chief architect decision requested in the conformance verdict: accept `core/harness/launch` as the
      app-launch stand-in or name the package for it. Moving its helper into `core/harness/app` creates an import
      cycle from core's in-package tests.
    - If the account erase commits but WAL truncation fails, `Store.Erase` returns `ErrNotScrubbed` after the
      account row is gone. A retry by account key cannot find the row in that case. The WAL is still subject
      to the store's next erase or last close. Review this failure path with the security engineer.
    - Open, `app-lifecycle`'s: the lifecycle's `Close` does not wait for an `Unlink` in flight, so a close mid-unlink
      can stop the bridge or close the store under it; the retry above finishes the erase, but whether `Close` should
      wait (as it waits for link runs) is that owner's call. Handed over in architect-rulings-3's hand-offs; no return
      is queued, and no slice here waits on it.
    - A person whose row went with the account, who later writes in a chat of another account on the same network, or
      to a relink before slice 6 drops the network file, never gets a person row back and shows no name: the file's
      ghost row still holds the name, and `Ghost.UpdateName` (bridgev2/ghost.go:163) writes the Matrix side only when
      the name changes. Ruled (owner, L20): (ii), the names are refetched rather than kept. Slice 18 (V2-438) builds
      it for both cases, a relink and a first message in another account's chat, since the candidate bridgev2 path
      would refetch a ghost's name wherever this phone lacks it (`Ghost.reconcileProfile`, fed by the core's
      `GetMembers`, which answers nothing today); read, not yet run. If no designed path reaches the second case, it
      comes back here as an Owner line, and if only an upstream change can, the slice stops and says so here.
      - Stopped (V2-438, 2026-12-12, read at 6a074f407): no designed bridgev2 path reaches either case for WhatsApp,
        so the slice is parked and needs a ruling between the two options below.
        - `reconcileProfile` never runs for a WhatsApp ghost. Its caller (bridgev2/portal.go:5128) needs
          `member.UserInfo != nil`, and no member list from mautrix-whatsapp carries one (`chatinfo.go:183`, `:209`,
          `:331`, `:353`, `:412`); only `startchat.go:187` does, for a chat the user starts. It also could not reach
          the relink or the new chat: the core's `AutoJoinInvites` (`core/bridge/bridge.go:144`) makes room creation
          skip `syncParticipants` (portal.go:5750), and `getInitialMemberList` (`:4864`) does not reconcile. Its
          5-minute guard (ghost.go:429) also outlives the unlink, since the bridge restarts only with the last account
          and the ghost cache keeps `lastSync`. And `core.sqlite` keeps no ghost membership to answer `GetMembers`
          from (`core/bridge/state.go:51` keeps only the user's own).
        - `AggressiveUpdateInfo` is already on (mautrix-whatsapp `capabilities.go:19`), so every sender lookup
          (portal.go:2892, live and backfill) calls `UpdateInfoIfNecessary`. But WhatsApp's `GetUserInfo`
          (`userinfo.go:196`) answers nil for a ghost with a name and `NameSet`, and queues a resync whose
          `UpdateInfo` stops at `prepareName` (ghost.go:154) for an unchanged name. Nothing is pushed.
        - The one lever is `NameSet`, which only bridgev2's own reconcile clears. Once it is false, the existing
          sender path refetches from the whatsmeow store (`GetUserInfo` → `getUserInfo`) and pushes through
          `intent.SetProfile`. That covers both cases: P's backfilled messages after a relink, and P's first message
          to B.
        - Option (a), upstream. Carry a bridgev2 patch adding an optional `MatrixConnector` interface, such as
          `GhostProfileMissing(ctx, id.UserID) bool`. `UpdateInfoIfNecessary` would ask it while `NameSet` is true
          and, on yes, clear `NameSet`, `AvatarSet` and `ContactInfoSet` before its early return. The core answers
          from `person` (no row means missing). Its cost is one `core.sqlite` point read per remote event's sender,
          backfill included. It is a local patch under O-2.
        - Option (b), no patch. Have `DeleteUnusedPeople` return the ids it deletes (`RETURNING id`). Then, in
          `core/account/unlink.go`, for each id bridgev2 has as a ghost (`GetExistingGhostByID`), clear its three
          `*Set` flags and save it with `br.DB.Ghost.Update`. This keeps bridgev2's record true, since the Matrix side
          no longer has the profile. It costs nothing per message and needs no patch. But it writes the network file at
          unlink, which this slice's Must-not-change line rules out, and it sets bridgev2's fields from outside
          `ghost.go`.
        - I recommend (b), once the network-file line is relaxed for these three flags: it is about 30 lines plus the
          flow test, adds no hot-path read, and carries no patch. Either option keeps V2-110's erase as it is.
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
  - V2-175 review found that the last `CONNECTED` row gives the wrong answer in both directions.
    `BACKFILLING` and WhatsApp's `wa-phone-offline` can still reach the network. Background parks a login without
    changing its row. Unlink uses the bridge's live-state predicate and lifecycle hold, as the outbox does.
  - Known gap: a request lost while connected reads `UNLINKED`. Closing it needs bridgev2's interface to return the
    error, which is an upstream change (O-2). Slice 5's pull request text names it.
  - Settings' words for `UNLINKED_HERE_ONLY`, final now that the erase scope is ruled (everything of the account
    leaves this phone): "Unlinked from this phone. {network} couldn't be reached, so it may still list this phone.
    Remove it there too." `{network}` is the account's `network_name`, so no network branch is needed in an app.
    `settings-and-devices` draws it (its slice 5 and 6); the art director and the steward may tighten the words, not
    the claim.
  - V2-175 built the two outcomes from the last recorded bridge state and erases the local device store after a
    failed remote logout. Its two-account fake-phone flow lost the removed account's key and history bytes from
    the network file and WAL while keeping the other account's group. A repeated unlink can finish a failed
    network checkpoint even after the core account row is gone. The connected-state confirmation gap above
    still needs an upstream result from LogoutRemote.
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
  - Ruled (owner, 2026-12-07): (a), drop it; delete the `-full-sync` flows and patches whatsmeow 0002 and
    mautrix-whatsapp 0007.
  - Chief architect: the locked RFC still offers it: §5.3's History (`docs/architecture/rfc-v3.md` line 434) says "An
    account-wide full sync is a link-time option, because WhatsApp fixes it at pairing." Rule its removal before the
    slice that deletes the flows and patches.
  - Ruled (chief architect, 2026-12-08): removed. RFC §5.3's History loses that sentence; full sync is per chat only,
    from the history ring and Study mode (C155). Checked: `core/networks/whatsapp/whatsapp.go` still offers the
    `-full-sync` twin of the pairing-code flow (`fullSyncFlowSuffix`, which sets `WALogin.RequireFullSync`), and
    whatsmeow 0002 (`Device.DeviceProps`) exists only for mautrix-whatsapp 0007; no other patch or code uses either.
    One slice deletes them together: the twin flow, `fullSyncFlowSuffix` and `CreateLogin`'s suffix handling, their
    cases in `whatsapp_test.go`, both patches and their regenerated copies in `third_party/gen` (`mise run gen`).
    `whatsapp-fidelity`'s patch count drops by two. The linked device's name (L70) needs no per-device props, since
    it is the package-wide `DeviceProps` that the connector's config sets, so nothing else waits on 0002. Yours to
    card (mautrix-engineer, a small model).
  - Taken: slice 16 (V2-436), carded first, with `core/harness/phone`'s `ReadPairingRequest` (only the full-sync
    tests call it) and `third_party/LICENSING.md`'s two rows.
- Owner: CN-1's countdown.
  - (a) An upstream `ExpiresAt`, which means publishing a change (O-2), with a carried patch meanwhile.
  - (b) A code life the core stamps per network, measured once.
  - (c) No countdown; "Get a new code" always shows.
  - Each is one slice to undo. (c) runs until you rule; I recommend (a) after it.
  - Ruled (owner, 2026-12-07): (a), an upstream `ExpiresAt`, carried as a local patch; it is not sent upstream, since
    the owner's O-2 ruling keeps patches local until the owner verifies them.
  - Taken: slice 14 is designed to it, and waits on the Chief architect line "CN-1's countdown by a carried
    `ExpiresAt`" below, since it adds two patches where RFC §5.3 says the count only shrinks.
- Owner: V2-110's erase scope, asked 2026-11-22.
  - My default, which slices 4 to 6 build: erase the account's chats and messages, its rows and keys in the network
    file, and the person rows no other account uses. Keep `server_state`, which is the user's and goes at sign-out.
  - The alternative is to keep person rows, so a relink shows names at once.
  - Each choice costs one query and one test to undo.
  - Ruled (owner, 2026-12-07): the default as built (chats, messages, rows, keys, and person rows no other account
    uses; `server_state` kept). The gap V2-110's builder found (a person whose row went shows no name later) is closed
    by (ii): a relink refetches the names it cannot show.
  - Taken: slices 4 to 6 stand as built and designed. Slice 18 (V2-438) refetches the names.
- Owner: A physical-iPhone proof needs WhatsApp on that same iPhone.
  - (a) Your own account at cutover.
  - (b) A second test number on a test iPhone, which is an account and a spend.
  - Ruled (owner, 2026-12-07): (a), the owner's own account at cutover (V5-01).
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
  - What waited on the ruling (released 2026-12-08: V2-110 now needs V2-430, and the rest wait on V2-110 as before):
    - V2-110, and through it V2-175 to V2-178;
    - `app-lifecycle`'s V2-216, `whatsapp-fidelity`'s V2-264 and `settings-and-devices`' V2-368, through V2-177;
    - `account-erasure`'s deletion, which runs this unlink.
  - When it is ruled, the line goes to `more-networks`' owner for slice 14 and to me for V2-110's `needs` and Notes.
    `suggestions`' owner should read option 1's done condition.
  Ruled (chief architect, 2026-12-07): option 1, in the order recommended. Checked: `makeWAPortalKey` (mautrix-whatsapp `connector/id.go:16-28`) gives a group or newsletter a receiver only under `SplitPortals`; `CreateRoom` writes `Shared: key.Receiver == ""` (`core/bridge/intent.go:317`); and `FormatChatKey` includes the login while `formatChatRoomID` names a chat row, so two accounts' portals for one group get two chat keys and two rooms with no collision. A chat per account is what `0002_read_model.sql` and C150 say and what bridgev2's own setting builds, so V2-110's finding becomes impossible rather than handled; option 2 would add a re-home path and let bridgev2 choose which account speaks. The shared bit comes from a per-network fact on `bridge.Network` beside `AppURL`, as the `app_url` ruling places such facts; `CreateRoom` writes `shared` from it, its no-receiver branch through `portal.CapState.Source` goes (bridgev2 refuses a key without a receiver once split, `portal.go:228`), and so does `canon.FormatCanonicalID`'s "would share nothing". Slice 14 drops its need on V2-110 and carries the fact, that deletion and a test that one group's canonical id is the same from two of the user's accounts and from another user's (V2-378 keys targets by it); it lands before V5-01, since `ErrCannotDisableSplitPortals` makes the switch one-way. Its drift test compares each package's statement with the connector's key under the setting off, by whatever route the mautrix engineer finds. Then V2-110 needs slice 14, gains the two-logins test, and writes no shared-chat code.
  Taken: `more-networks` carded slice 14 as V2-430 and set V2-110 to need it (todo, 2026-12-08). V2-110's Notes and
  Done when carry the two-logins test and drop any shared-chat code; slice 4 below says the same. V2-175 to V2-178
  gained a sentence each: V2-175's offline test keeps B's portal for a shared group, V2-176 counts the logins
  bridgev2 still holds, V2-177 lists two accounts as two rows, and V2-178 re-homes nothing.
- Chief architect: CN-1's countdown by a carried `ExpiresAt`. The owner chose it (L18, above). It needs a ruling,
  because RFC §5.3 carries patches for upstream defects and says their count only shrinks, and this adds two for a
  missing feature.
  - What upstream knows. bridgev2's `LoginDisplayAndWaitParams` has no expiry
    (`third_party/gen/maunium.net/go/mautrix/bridgev2/login.go:235`). whatsmeow says a pairing code's own expiry is
    unknown, but the login socket closes once its QR codes run out, so a code is usable for 160 s from connect
    (`third_party/gen/go.mau.fi/whatsmeow/pair-code.go:83`). mautrix-whatsapp holds that schedule (`qrIntervals`, one
    minute then five of 20 s, from `WALogin.StartTime`) and ends the wait in `ErrLoginTimeout` when the socket goes.
  - My design, one slice, risk high (two carried patches), mautrix-engineer with the contracts engineer for the
    schema:
    1. Schema commit: `LinkStepKind.DisplayAndWait` gains `expires_at` (a timestamp, NONE): "when the network stops
       accepting this code or QR; unset for none".
    2. A mautrix-go patch: `LoginDisplayAndWaitParams.ExpiresAt` (`time.Time`, `json:"expires_at,omitzero"`), a field
       only, set by connectors that know it.
    3. A mautrix-whatsapp patch: the pairing-code step sets it to `StartTime` plus the sum of `qrIntervals`, the
       socket's real end. Each patch's header holds its pull request's text, unsent (L10).
    4. `core/account/link_run.go` copies it onto the row; a test over the fake phone shows a code row carries it and
       that the link fails at that time.
    5. The apps count down to it, then show "Get a new code" at zero: V3-03 and V2-399 gain the countdown, and slice
       11's Live Activity counts to the same time.
  - Alternatives: (b) the core stamps 160 s for WhatsApp itself, with no patch, which restates a fact the connector
    holds (as the shared-bit ruling allows, with a drift test); (c) no countdown, as built.
  - I recommend the design above: the connector is the only part that knows when its socket closes.
  - Until it is ruled, slice 14 is not carded and the code screen shows no countdown. (The queued return
    `linking-owner-1207` asked for it to be carded; this line comes first because of the RFC's patch rule.)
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
- From the maintenance break (V2-429, 2026-12-08):
  - V2-173: a network's link words live only in upstream's flow `Name` and `Description`, and
    `core/networks/whatsapp/whatsapp.go` `GetLoginFlows` rebuilds upstream's list by hand to overwrite them; a
    `bridge.Network` field for the flow words the package fills would leave upstream's list alone.
  - V2-174: CN-4 says "the same name Beeper uses", but Beeper publishes none (bridge-manager's `whatsapp.tpl.yaml`
    says "Beeper (self-hosted)"); CN-4 should say "or CN-4's example" so a builder need not stop at the conflict.
  - Chief architect: `core/store/store.go` `Store.DeleteAccount` (erase an unlinked account's row, chats and
    messages) has no product caller, only tests; check what unlink runs in its place, then call it from there or
    remove it.
- From slice 6 (V2-176, 2026-12-12), built as ruled: `lifecycle.RestartBridge(ctx, closeLinks, drop)`. The security
  review's fixes are in.
  - The upstream start/stop race is fixed by carried patch `third_party/patches/maunium.net/go/mautrix/0006`.
    - The race: bridgev2's `RunBackfillQueue` and `DisappearLoop.Start` armed their stop inside the goroutine, so a
      `Stop` that came first was lost.
    - Each loop now checks `IsStopping` once armed. Sending its PR is the owner's (O-2).
  - When a drop runs:
    - `Unlink` drops whenever the bridge holds no login, so a retry drops again.
    - `Start` removes the file before Open when core.sqlite holds no account on the network. This closes a kill
      between the erase and the drop, a failed drop, and a late link a cancel unlinked.
    - Its cost: a login whose first state had not reached core.sqlite when the app died goes with the file, and is
      linked again.
  - What a restart touches:
    - `RestartBridge` unloads both pointers before `closeLinks`.
    - `StartLink` registers a run only while its bridge is still the loaded one, checked under `runs.mu`.
    - Unlinks run one at a time on a channel lock.
    - The staged-file sweep runs once per core, in `Start`; `Connector.Start` does nothing.
  - Under `-race`, the linking flows report races on process-wide globals that every bridge's open and first connect
    write: `store.DeviceProps` in mautrix-whatsapp's `Init`, libsignal's logger and `store.SetWAVersion`.
    - Parallel tests open bridges at once, and `main` shows the same class.
    - A restart opens one more bridge, which raises the count. No race is on one connector instance's own fields.
  - Connector reuse. The restart builds the new bridge over the same `bridge.Network.Connector` instance.
    - mautrix-whatsapp's `Init` resets every per-bridge field. Its `firstClientConnectOnce` stays spent, though.
    - So after a restart, the media-edit cache's expiry loop never starts again, which costs memory only.
    - The WA version is not written into the new file either, until the next process.
    - Ending it needs `bridge.Network` to build its connector per `Open`. That touches every network package and
      test that builds a `Network`.
  - For slice 18b, which restarts without the drop: `ObserveChat` binds the old Matrix side's `ReadTyping` for the
    stream's life (`core/chat/chat.go`).
    - An open conversation then reads typing from the stopped side until it reopens.
    - The restart must wake streams once the new side is stored.
  - Erase residue. `os.Remove` unlinks the file, and secure_delete does not reach it. The ghost names stay in the
    freed blocks until the flash reuses them:
    - Android's file-based encryption keys per user, so nothing discards them earlier.
    - iOS keys each file, so removing it discards them.
  - The fake phone links every companion of an account as one device. To let the same handset relink,
    `core/harness/phone/companion.go` forgets the old identity.
    - The review asked for a fresh device number per link instead.
    - Not done: the phone reads `p.lid` both under `p.mu` (`makePairSuccess`) and outside it (`FindCompanion`), so
      numbering each link anew needs the phone's LID guarded first. A first link would keep device 1, so no recorded
      case moves.

**Relink (slice 13, V2-178), as built and decided**
- The gate is bridgev2's own signal, not the state name. A relink starts only on a login whose last state carries
  `UserAction: RELOGIN`. bridgev2 fills that in for every `BAD_CREDENTIALS` that names no other action
  (`status/bridgestate.go:171`). A WhatsApp temporary ban is also `BAD_CREDENTIALS`, but it asks for `RESTART` and
  keeps its device row (`handlewhatsapp.go:266`). Overriding it would leave the old device's keys as a live row, so it
  is refused with its own copy: the network has paused the account, which comes back on its own. The check reads
  bridgev2's own record, `BridgeStateQueue.GetPrev` (review: no second record in `core/bridge`). If `-race` ever flags
  its unlocked `prevSent`, that is upstream's, carried by RFC §5.3's steps; the flow and L1 tests show no such race.
  - The record is memory only. After a restart the signed-out login reports `BAD_CREDENTIALS` again on its first
    connect (`client.go:252`, `WANotLoggedIn`), so a relink before the lifecycle's first connect is refused as "still
    linked". The flow test relinks after `Foreground`. Apps should offer the relink only on an `UNLINKED` row, which is
    the same report.
- Start order is bridgev2's provisioning order (`provisioninglogin.go:500`): `StartWithParams{Override}` when the
  process has it, else `StartWithOverride`. A process without `LoginProcessWithOverride` is refused, even one with
  `StartWithParams`: only the former declares the process can log an account in again.
  mautrix-whatsapp's `StartWithOverride` is `StartWithParams{Override}`, so the ticket's path is the same call.
- A relink the user canceled as the connector completed it keeps the account (not `unlinkAccount`), when it completed
  as the login it relinks. The account and its chats were the user's before the relink, and unlinking would erase what
  the relink exists to keep. One that completed as another login is unlinked like any late link. Tested at L1.
- A relink that completes (uncanceled) as a different login than the one it overrides links that account as new and
  leaves the old one signed out. bridgev2's provisioning would delete the old login with `LogoutRemote`; here that
  would erase its chats, which CN-5 keeps until the user unlinks. WhatsApp cannot reach this case, since the number is
  the old login's.
- Old keys: whatsmeow deletes the device row on `device_removed` (`connectionevents.go:40`), and secure_delete zeroes
  it. The bytes stay in the file's old page and the WAL's frames until a truncating checkpoint, so a completed relink
  runs `store.CheckpointNetworkWAL`. The flow test fails without it. Between the sign-out and the relink (or the next
  erase or close) the old key is on disk. It is a key WhatsApp has already revoked. Checkpointing on the sign-out
  itself would close that window; it is not built.
  - The scrub is best effort. It runs as the new client starts writing, and a busy checkpoint
    (`ErrCheckpointBusy`) is logged, not retried and not shown. Unlink returns the same failure to its caller. The
    next erase, or the file's last close, truncates the WAL. For the security engineer's verdict: retry, surface, or
    accept.
- Product: the temporary ban narrows the ticket's "a ban or checkpoint" and its Done when ("an account whose bridge
  state is `BAD_CREDENTIALS` relinks"): only one that asks for RELOGIN does. The apps show the banned account as
  `UNLINKED`, like a signed-out one, and its relink answers "The network has paused this account for now. It comes
  back on its own." The apps cannot yet tell the two apart before the tap. Owner question in the digest.
- The fake phone signs a companion out with `SignOutCompanion` (the stream error whatsmeow takes for a removed device).
- **An unlinked account's staged sends keep their files until the next start (chief architect's steward pass,
  2026-12-14).** `Store.DeleteAccount`'s cascade drops the account's outbox rows, and since V2-188 its failed and
  unknown sends too, but their staged files wait for the next start's sweep, holding what the user tried to send.
  Read the account's staged names inside the erase and delete them after its commit, as `intent.go#DeleteRoom` does
  for a chat, through V2-295's one owner of the core's files; `account-erasure`'s phone erase calls the same path
  (V2-180's verdict, PROPOSE `core/store/store.go:127`; `sending`'s slice 8 records it open).

## Slices

Each slice opens this file first.

What no slice changes:
- Kept v1 code is copied from the archive branch, never restored as v1.
- The in-memory-only rule for link steps and values (RFC §5.3, V2-31).
- Any file outside the slice's list, unless it says so here.

A schema change is its own first commit, through `mise run gen`.

Carded in build order: V2-173 (done), V2-174 (done), V2-110, V2-175, V2-176, V2-177, V2-178, then (2026-12-07)
V2-398, V2-399, V2-400, V2-401, then (2026-12-08) V2-436 and V2-437 ranked ahead of V2-110 (both are ready, and
V2-398 and V2-399 need V2-437), and V2-438 after V2-178. V3-03 (slice 9) keeps its earlier rank, since it waits on
V3-01 and leads the iOS path. V2-110 needs `more-networks`' V2-430 (the shared-group ruling), and V2-175 to V2-178 and
V2-438 wait behind it. Not carded yet, and why:
- Slice 8, until `whatsapp://app` is proven on both platforms (V2-399 on Android; the physical-iPhone Owner line on
  iOS).
- Slice 11, which is recut at my next return from slice 10's numbers (V2-398).
- Slice 14, which waits on the Chief architect line "CN-1's countdown by a carried `ExpiresAt`".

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
     - the full-sync patches, which waited on the owner (now slice 16).
3. **The linked device carries the CN-4 name** (V2-174, done, ed50c5b34). mautrix-engineer, Sonnet. Its value,
   "Chrome (Linux)", is reversed by slice 17 (owner L70).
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
   Opus (an erase; `risk: high`). It builds the default under the erase-scope Owner line, as the owner ruled it. Its
   review's shared-chat finding was ruled (option 1, under "Whose is a group two of the user's accounts share"): it
   needs `more-networks`' V2-430, which turns on split portals, rebases on it, gains the two-logins test, and writes
   no shared-chat code (no re-home, no re-key).
   - Recipes: `add-core-service` (step 2: account gains a `loadStore` read), then `add-test`, failing test first.
   - Files:
     - `core/account/unlink.go`, new:
       - Find the `UserLogin` through `bridge.FindLogin`, and through the account row (`Store.FindAccountLogin`) when
         the logout finished but the erase did not. An account key is a digest, so `shared/canon` cannot parse it.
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
     - Two logins: A and B share group G, and `Unlink(A)` leaves B's G chat, its messages and its canonical id whole.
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
   - Must not change: another login's rows in the same file; whatsmeow (the fix is mautrix-whatsapp's). With split
     portals (option 1), that includes B's portal for a group A and B share; the offline test has one.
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
     iPhone. The owner ruled the iPhone proof is their own account at cutover (L7), so its iOS half waits for V5-01.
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
9. **The link screens, on both apps** (V3-03, rewritten; slice 12's Android screens merged into it 2026-12-09: one
   session builds both apps). ftue-growth-specialist, Sonnet. Needs V3-01 (`app-lifecycle` slice 1), `first-run`
   slice 9's flow page on both apps (V2-279), and `app-lifecycle` slices 4 (V2-197) and 6 (V2-212) for Android.
   - No screen recipe exists, and V3-07 waits on this slice (What is wrong). RFC §6.3 and each app's Chats feature
     (`ios/Packages/Features/Chats/`, `android/feature/chats/`) stand in; this becomes `add-screen`'s multi-step
     reference, so keep it plain.
   - Files: a new `ios/Packages/Features/Linking/` package, with one `@Observable` view model per screen and snapshot
     tests (`add-snapshot-test`), wired from the app's routes. Each screen is `first-run`'s `FlowPage`.
   - Android: `android/feature/linking/`, a new module wired from the app's routes, one view model per screen, the
     same screens in Compose, Material 3 Expressive, with Roborazzi snapshots for every state.
   - Screens, the same on both apps:
     - One row per network from `LinkFlows`, showing its first flow's `detail`.
     - `UserInput`, with a keyboard for each field type. A phone field has a country picker that defaults to +60.
     - "Asking {network} for a code", from `Accepted` until the next row.
     - The code as XXXX-XXXX, with Copy and "Get a new code". "Continue in {network}" appears once slice 8 lands.
     - Failed, with its message and "Start again", which fills in same-id fields from memory.
     - Complete, which goes to the chats.
     - Back, which calls `CancelLink`.
   - Done when snapshots of every state pass on both apps in light and dark, and the art director passes them.
   - Must not change: the core API. A missing field gets a line here, never a workaround.
10. **iOS links the test number, and the trip to WhatsApp is measured** (V2-398). This is V3-03's old done condition.
    ios-engineer, Sonnet.
    - Needs slices 9 (V3-03) and 17 (V2-437), and `app-lifecycle`'s adaptor (V2-196), without which
      `Background` is never called and the numbers mean nothing.
    - It writes its results in a bullet "Measured: iOS linking" under What is wrong, and edits no other part of this
      file.
    - Run it from a fresh install on the Simulator, with the code typed on `telephone-wa-primary`. For each background
      run, record when iOS suspended the app, against `backgroundGrace` and the OS's stated deadline.
    - Done when:
      - the chats appear, with the time from Complete to the first row recorded;
      - the link has been repeated after 0, 30, 60 and 120 s in the background, and the four results are written under
        What is wrong here;
      - slice 17's Linked devices screenshot is taken, with which name the list shows (`os_name` or the pairing
        call's "Chrome (Linux)");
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
12. **Android: the PiP guide, and the test number linked on the device** (V2-399). Android-only machinery, kept per
    platform by the owner's 2026-12-09 ruling; its screens moved into slice 9. This takes in V3-11's link part and
    V4-01's PiP. android-engineer, Sonnet.
    - Needs `app-lifecycle` slices 4 (V2-197) and 6 (V2-212), and slices 9 (V3-03, whose Android module it adds the
      guide to) and 17 (V2-437).
    - The guide's step pictures stay v1's kept art until O-8 decides them. CN-2 already decides the slideshow itself.
    - It writes its results in a bullet "Measured: Android linking" under What is wrong.
    - Files:
      - The guide, in slice 9's `android/feature/linking/`, copied from
        `packages/client/messenger/modules/connector-runtime/android/src/main/java/computer/telephone/connectors/pairing/*.kt`.
    - Done when:
      - the guide's Roborazzi snapshots pass and the art director passes them;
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
14. **CN-1's countdown.** mautrix-engineer with the contracts engineer, Opus (two carried patches; `risk: high`).
    - The owner chose (a), an upstream `ExpiresAt` carried locally (L18). Blocked on the Chief architect line "CN-1's
      countdown by a carried `ExpiresAt`", whose five steps are this slice's files if accepted as written.
    - Done when a WhatsApp code row carries `expires_at` 160 s from connect, the link fails at that time against the
      fake phone, and the code screens (V3-03, on both apps) and slice 11's Live Activity count down to it, with "Get a new
      code" at zero.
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
16. **WhatsApp drops the account-wide full-history link and its two patches** (V2-436). mautrix-engineer, Sonnet. No
    needs. Ruled by the owner (L19) and the chief architect (2026-12-08) under the full-history Owner line.
    - Recipes: `add-network`, then `add-test`.
    - Files:
      - `core/networks/whatsapp/whatsapp.go`: the `-full-sync` twin, `fullSyncFlowSuffix` and `CreateLogin`'s suffix
        handling go.
      - `core/networks/whatsapp/whatsapp_test.go`: the full-sync cases go.
      - `core/harness/phone/pairing.go#ReadPairingRequest`, if no caller remains.
      - `third_party/patches/go.mau.fi/whatsmeow/0002-…` and `third_party/patches/go.mau.fi/mautrix-whatsapp/0007-…`,
        deleted, and `third_party/gen` regenerated (`mise run gen`); a later patch that no longer applies gets fresh
        context lines only.
      - `third_party/LICENSING.md`: the two patches' rows.
    - Done when `LinkFlows` offers one WhatsApp flow, `core/flows/linking` links through it, and `mise run check`
      passes with `check:gen`.
    - Must not change: the pairing-code flow's id and words; per-chat full sync; any other patch's behaviour; the
      schema.
17. **The linked device carries the product's own name** (V2-437). mautrix-engineer, Sonnet. No needs. Owner L70.
    - Recipe: `add-network`, step 3 (the config golden).
    - Files: `core/networks/whatsapp/config/config.go` (`DeviceName` becomes "telephone.computer", its comment says
      why), `testdata/upstream.diff`, `config_test.go`.
    - Done when the golden shows it and `mise run check` passes. Slice 10 (V2-398, which needs it, as V2-399 does)
      records which name the phone's list shows.
    - Must not change: upstream's pairing call and its "Chrome (Linux)"; `browser_name`.
18. **A contact whose name went with an unlinked account shows it again** (V2-438). core-engineer, Opus (it writes
    contact names back after an erase, and touches bridgev2's member sync; `risk: high`). Needs V2-110.
    - The erase-scope Owner line's (ii), for both cases in the person-row bullet under Unlinking.
    - Recipe: `add-test`, a failing flow test first, with two accounts on the fake phone.
    - Files: `core/bridge/bridge.go` (`GetMembers`, `GetMemberInfo`) and whatever core file bridgev2's designed path
      needs; `core/flows/linking/unlink_test.go`. First try bridgev2's `Ghost.reconcileProfile`, fed by `GetMembers`
      answering from `chat` membership and `person` rows; then the connector's `AggressiveUpdateInfo` capability. No
      SQL on upstream tables, no wrapper, no `person` write outside the Matrix side's intent. If only an upstream change
      can do it, stop and write it here.
    - Done when, with B still linked: A unlinked and linked again shows P's name in A's chats; P writing to B for the
      first time shows P's name; membership is unchanged by the member sync; the security engineer's verdict passes.
    - Must not change: V2-110's erase; the network file; the server.
