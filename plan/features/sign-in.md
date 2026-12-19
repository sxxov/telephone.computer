---
id: sign-in
kind: feature
owner: ftue-growth-specialist
status: building
---
## Outcome

"I open the app, tap Continue with Google (or Apple), pick my account, and I'm in. If I back out, nothing happens and
I can tap again. If it fails, it says why and I tap again. I'm never asked for an email or a password (ID-1). If I
delete the app and install it again, it asks me again."

**Proof.** Each line below runs on a fresh install, against staging-v3, with a real Google account. Tap counts and
times are recorded in the closing commit's body.
- **iOS.** On a Simulator of ours (the Owner line on the lab account on iOS), Continue with Google reaches the next
  first-run screen. The count runs from the first tap to the signed-in screen, the system's "wants to use google.com"
  alert included. After O-6, Continue with Apple does the same on the owner's iPhone (V1-23's build) in one tap plus
  Face ID; the feature stays open until it does (the owner's ruling on "one tap").
- **Android.** On a dedicated Google Play AVD of ours, Continue with Google signs in from the Credential Manager sheet
  in one tap.
- **Back out.** A cancel at the alert, the sheet or the web page puts the app back on the same screen. Nothing shows,
  and no device row is added on the server.
- **Fail.** Run the app with the network off. It says it cannot reach us, and a tap after the network returns signs
  in.
- **Reinstall.** Delete the app and install it again, on both platforms. It asks to sign in.
  - On iOS, where the old token survives, `DeviceService.List` from the new session shows one device for that phone,
    once the leftover sign-out reached the server.
  - On Android, the same holds if Block Store keeps the token across a reinstall (slice 16). If it does not, the old
    row stays listed until it is revoked by hand, as the owner ruled (What is wrong).
- **Revoke.** Revoke the device from another phone's session. Within one sync pass, the revoked phone shows sign-in.
- **Sign out, then in.** With WhatsApp linked, sign out and sign in with the same account: the chats are there. Sign
  out and sign in with another account: no chat and no linked WhatsApp, and WhatsApp's Linked Devices on the primary
  phone no longer lists this one.
- **The art director passed** the sign-in screen on both platforms, light and dark.

The real Google account is the lab account the owner made (`telephone-lab-google` in the macOS Keychain), signed in
only on a dedicated Play AVD of ours, never the owner's devices or AVDs (the owner's ruling); whether an iOS Simulator
of ours may sign in with it is an Owner line under What is wrong. Until O-18 lands, the evidence runs against `mise
run dev:server` with the dev provider (slice 6). That counts toward each slice, never toward this Outcome.

## Design

As built today, by layer.

**Server (built, kept).** This is V2-12, `75f4755a9`, with T10's controls since.
- `schema/api/v1/auth.proto`: `AuthService.SignIn`, `SignOut` and `DeleteAccount`. The `Provider` values are APPLE,
  GOOGLE and DEV.
- `SignIn` takes:
  - the ID token (SECRET, 4 KiB at most);
  - the nonce (SECRET, 22 to 128 characters);
  - a `DeviceDescription` (platform and model, NONE).
- `server/identity/sign_in.go` checks the token (`server/identity/oidc`). The check covers the published JWKS, issuer,
  audience, expiry, issue time within `oidc.MaxAge` (5 min), and the nonce claim equal to
  `digest.Sum(digest.SignInNonce, nonce)`.
- Then, in one control.db write, it:
  1. takes the nonce once (`sign_in_nonces`);
  2. creates the user at their first sign-in, keyed by the digest of the provider's subject (`users`);
  3. keeps the digest of a verified email for invites (SP-5). This goes with `spaces-and-billing`'s invite-email
     removal (chief architect, 2026-12-08: invites are by link only), so no sign-in asks a provider for an email. A
     token with no email keeps none (`keepEmail`), so dropping the scope waits on nothing;
  4. adds a new `devices` row holding the digest of a fresh 256-bit session token.
- A session belongs to its device. `SignOut` and `Revoke` delete the row and answer once the bucket holds that (T9).
- The session gate digests the bearer token before any handler runs.
- Offered providers come from `server/config`:
  - `APPLE_CLIENT_IDS` and `GOOGLE_CLIENT_IDS` (audiences);
  - `DEV_SIGN_IN_KEY` (HS256), which production refuses.
- `server/flows/signin/signin_test.go` drives a dev sign-in through the composed server. `server/identity/*_test.go`
  and `oidc_test.go` cover the checks.
- I keep all of this. It is small, every refusal is typed, and T10's residuals are written down. One field changes:
  `SignInResponse` answers the user id (slice 17), so the core knows at sign-in whose data the phone may show.

**Staging-v3 (`server/fly.toml`).** Offers only the dev provider: `DEV_SIGN_IN_KEY` is a Fly secret, and no Google or
Apple ids are set. `PAYMENT_BYPASS = "true"`. `config.Load` refuses the bypass beside Apple or Google
(`server/config/config.go:349-357`). `server/spaces/spaces.go:120` pays for every Space whenever the bypass is on, and
checks no account id.

**Core (the native door built; web, dev and the apps to come).** Slices 15, 3, 4 and 5 (V2-217, V2-218, V2-221,
V2-222) built it.
- `schema/core/v1/session.proto`: `SessionService` with `ObserveSession`, `BeginSignIn`, `FinishSignIn` and
  `SignOut` (RFC §5.5's Session row). `StartRequest` carries `device`, `identity` and `dev_sign_in_key`; the host's
  keychain holds `SECRET_SESSION_PROVIDER` beside the token.
- `core/session/` (`core/core.go` builds it over `LoadSync`): `BeginSignIn` makes the nonce for a NATIVE sign-in and
  refuses WEB, DEV and `CONFIRM_DELETION` with `errors.ErrUnsupported` until slices 8 and 6 and `account-erasure`'s
  slice 6; `FinishSignIn` sends `SignIn` and calls `StartSession`; `SignOut` sends once, then `CloseSession`;
  `ObserveSession` reads the keychain at subscribe and at each `WatchSession` change.
- `core/sync/session.go`: `StartSession` and `CloseSession` forget every window, every plan and the held server
  state through `store.Erase`, then write the provider and the token, or delete the token and then the provider.
- `core/sync/client.go`: `Client` holds `AuthService`. `authorizeSession` reads the token on every call; missing
  fails the call with `ErrSignedOut`. A call refused with the `SignedOut` detail hands the end to Run, which ends the
  session if the refused token is still current (counted by `tokenChanges`).
- `core/lifecycle/lifecycle.go`: a `Start` that creates core.sqlite ends a leftover token by `endLeftoverSession`
  inside `Start`, which slice 19 (V2-405) replaces.
- Sync exists only when `StartRequest.server_url` is set.

**Apps (nothing).**
- `ios/App/TelephoneApp.swift` and Android's `MainActivity` show `ChatsScreen()`.
- `app-lifecycle`'s slices 1 and 4 add the core, the host (keychain, Keystore) and a root view gated on `Start`.
- No provider SDK, URL scheme, entitlement or sign-in screen exists on either platform.
- v1's screen (`packages/client/messenger/src/ui/patterns/SignInProviders.tsx`, archived) has the approved words:
  - "By continuing you agree to the Terms of Service and Privacy Policy." (both pages as links);
  - "Signing in…", drawn in the terms line's place so the buttons never move (C146).

**The design this file commits to.**
- **The core runs the sign-in, and the apps draw it and hand over what the platform returns.**
  - The nonce's digest is `digest.Sum` (domain-separated SHA-256 over canonical JSON). `tools/lint/reimpl` keeps that
    in Go. So the core makes the nonce and gives the app only the value the provider must embed.
  - Then the core takes the provider's answer, calls `SignIn` and starts the session. No app code knows the nonce, the
    session token or the server.
  - No flow asks a provider for an email: nothing reads one once invites are by link only (Server, step 3).
- **A new core service, `SessionService`** (`schema/core/v1/session.proto`, package `core/session`):
  - `ObserveSession` streams one state: `NO_SERVER` (no `server_url`), `SIGNED_OUT` or `SIGNED_IN`. `SIGNED_IN` names
    the provider signed in with, which `settings-and-devices` shows ("Signed in with Google") and `account-erasure`
    re-confirms with, and, from slice 20, the person's name from the held `GetState` ("" until a state names one). The core keeps it beside the token in the host's keychain (`SECRET_SESSION_PROVIDER`), written
    before the token and deleted after it, so it survives a restart and no token stands without one.
  - `BeginSignIn(provider, via)` makes the nonce and keeps it in memory for this attempt. A new Begin replaces it.
    - `via` NATIVE (Credential Manager, `ASAuthorization`) answers the nonce digest the provider must embed.
    - `via` WEB answers an authorization URL and its callback scheme for the platform's web-auth session. It uses the
      OAuth code flow with PKCE, the nonce digest in the request.
  - `FinishSignIn` takes one of two things. Neither is ever logged.
    - The provider's ID token (SECRET), for NATIVE, with the given name the platform's credential carries
      (Credential Manager's `givenName`, Apple's `fullName.givenName`). So the core never decodes a token the app
      handed it.
    - The callback URL (SECRET), for WEB. For Google the core exchanges its code at the token endpoint, through
      `core/session/oidc`, the boundary the chief architect's ruling adds (RFC §8.3's "Identity providers → core"
      row), and reads `given_name` from the answer's `id_token`. For Apple the callback's fragment carries the ID token
      and the core calls no Apple endpoint, if slice 13's check of Apple's docs confirms it.
    - Or the app's report that the person backed out.
  - Then `FinishSignIn`:
    1. sends `SignIn` with the held nonce and the device description, which answers the session token and the user
       id (slice 17);
    2. if the phone holds another account's data, erases it first (below, "Whose data the phone holds");
    3. calls `StartSession`;
    4. answers the given name the provider returned, for first-run's About You (ID-4) to prefill.
  - Its typed failures:
    - CANCELED: the app's own report that the user backed out. The screen shows nothing.
    - REFUSED: the provider's or our server's refusal.
    - UNREACHABLE.
  - `SignOut` sends `AuthService.SignOut` once, then calls `CloseSession` whatever the answer. A sign-out the server
    never saw leaves a device row that the device list shows and can revoke. A person who taps Sign out is never kept
    signed in. It keeps the phone's chats, messages and network logins (the owner's ruling): `CloseSession` forgets
    only the account's upload queue (windows and plans) and held server state, so the same account signing back in
    finds its chats. Once slice 18 lands, it also keeps the deletes owed to the server's memories (`memories`'
    `forget` rows), which the same account's next session sends and a different account's sign-in erases (What is
    wrong, "A sign-out drops the deletes owed to the server").
  - `SetName(name)` sets the person's name on our server (`AuthService.SetName`, `spaces-and-billing`'s slice 5) and
    reads the state again, so `SIGNED_IN` carries the name `GetState` holds. `first-run`'s About You and the Settings
    header read and set the name through this one service (slice 20). The name is IDENTIFIER, as `users.name` is: a
    name the person chose for others to see, unlike the provider's given name, which is CONTENT and only a prefill.
  - `account-erasure` reuses Begin and Finish for `DeleteAccount`'s re-confirmation (C126), with the
    `CONFIRM_DELETION` purpose. Its Finish sends `DeleteAccount` itself and answers DELETED, OWNS_SPACE or NOT_YOU,
    never the token (the chief architect's ruling of 2026-12-07, `account-erasure`'s slice 6). So the provider dance
    is written once, and the token stays in the core.
- **Whose data the phone holds** (the owner's ruling of 2026-12-07).
  - core.sqlite keeps one row, `data_owner`: the user id of the account whose chats, messages and network logins the
    phone holds. It outlives a sign-out, as the data does. A new core.sqlite has none. The erase deletes it last,
    after every table and file it erases, so a kill mid-erase still names the old account and no one claims what is
    left. RFC §5.4 lists core.sqlite's tables, so the table waits on the chief architect (What is wrong).
  - `FinishSignIn`, once `SignIn` answers a user id:
    - no row: that account owns the phone's data, and the row is written. Sign-in comes before linking in first run,
      so only a dev phone linked under `NO_SERVER` has data with no row, and the first account claims it;
    - the same id: nothing is erased;
    - another id: the core erases the phone's data through `account-erasure`'s erase, writes the new id, then calls
      `StartSession`. The erase runs before the token is written, so `ObserveSession` never reads `SIGNED_IN` and Run
      never plans over the last account's chats. A kill or a failed erase leaves no token and the old row, so the
      next sign-in erases again; on a failed erase the core sends the new session's `SignOut` once, with the token
      it holds in memory (slice 19's call), ignoring the answer, and answers the failure.
  - A deletion made on another phone ends this phone's session by the refusal path (slice 4), which erases nothing:
    the chats stay, behind Sign In, until the next sign-in, which is always another account (an owner id is never
    reused), so it erases them. `account-erasure` writes it as T12's residual (its slice 13).
  - An account is our server's user. The same person signing in with Apple after Google is another account, so their
    chats are erased, as a deletion and a new sign-up would.
  - The erase is `account-erasure`'s to build: `account.ErasePhoneData` (its slice 9, V2-407, over slice 8's
    `Store.ErasePhoneData`, V2-406), one function that unlinks every network login, so each network's file goes with
    its last account, then empties core.sqlite's phone tables and their media, `data_owner` last; it neither starts
    nor ends a session. `core/core.go` hands it to `core/session` as a function value. A deletion calls it and then
    `CloseSession`; this sign-in calls it and then `StartSession`. Slice 18 is the call.
- **What Start gains** (one schema commit):
  - `device`: the platform, and the model as the platform names it. On iOS that is `utsname.machine`, or
    `SIMULATOR_MODEL_IDENTIFIER` on the Simulator. On Android it is `Build.MODEL`. It is never the name the person gave
    the device.
  - `identity`: this build's provider client ids and the Google redirect scheme. mise's env sets them, as it sets
    `server_url`, so no id is copied into Swift or Kotlin.
- **Which provider, how, on each platform:**

  | | iOS | Android |
  | --- | --- | --- |
  | Google | WEB: `ASWebAuthenticationSession`, a system framework, with no Google SDK | NATIVE: Credential Manager's `GetGoogleIdOption` with the nonce digest and the web client id |
  | Apple (after O-6) | NATIVE: `ASAuthorizationAppleIDProvider`, a system framework | WEB: Apple's web flow, Custom Tabs (ID-1), no scopes, the ID token from the redirect's fragment |

  - I chose the core's web flow over GoogleSignIn-iOS for three reasons:
    - That SDK is itself `ASWebAuthenticationSession` plus AppAuth, so the person sees the same screens.
    - It would add four packages (GoogleSignIn, AppAuth, GTMAppAuth, GTMSessionFetcher) to vet and pin.
    - The web flow is needed again for Apple on Android and for deletion's re-confirmation.
  - On Android, Credential Manager is the one real one-tap there is. Its `androidx.credentials` and `googleid`
    libraries come in through the verification metadata.
- **The root.** After `Start` answers, `ObserveSession` decides the root.
  - `SIGNED_OUT` shows Sign In.
  - `SIGNED_IN` and `NO_SERVER` go on to first-run's next step, or to Chats once first-run is done.
- **The session ends in exactly four ways.** Each one deletes the token, then its provider, so `ObserveSession` reads
  `SIGNED_OUT` and the root shows Sign In. The first three do it through `CloseSession`; the fourth finds a new
  core.sqlite, with nothing to forget. None erases the phone's data but a deletion's:
  1. `SignOut`;
  2. account deletion, which erases the phone's data first (`account-erasure`'s slices 6 and 9);
  3. our server refusing a call with the `SignedOut` detail (a revoked or deleted device), which `RefuseSignedOut`
     sets (slice 15). The core goes by that detail alone, never by the code: `SignIn` and `DeleteAccount` also answer
     `Unauthenticated` for a provider token that fails while the session lives, and a failed deletion re-confirm must
     not sign the person out. The session ends only if the one refused is still current;
  4. a `Start` that found a token left from an earlier install. `Start` checks whether core.sqlite existed before
     `store.Open`, since `Open` does not say whether it created the file. iOS keeps keychain items across uninstall,
     so the core deletes that token before `store.Open`, then sends its `SignOut` once from the copy in memory, after
     `Start` answers (slice 19). Android's Keystore-backed store goes with the app, so there is no token to sign out
     with, unless slice 16 finds that Block Store can keep one.
- **The dev provider** is for `mise run dev:server` alone.
  - `StartRequest.dev_sign_in_key` (SECRET) is set only by `dev:*` tasks, from `server/.dev/dev-sign-in-key`.
    `tools/lint/tasks` holds that, as it holds the server URL to loopback there.
  - With it, `BeginSignIn(DEV)` signs a dev token in the core. `oidc.SignDevWith` moves to `shared/` by the rule of two
    (tools/cmd/seed and the core).
  - The app shows "Sign in as dev" only in a Debug build that has the key. Staging's key never enters a build.

## What is wrong

- **Sign-in has no door in the core** (a Chief architect line, ruled).
  - RFC §5.5's families have no session calls, `StartSession` and `CloseSession` have no caller, and the core's server
    client has no `AuthService`.
  - Proposed: `SessionService` as in Design; `StartRequest.device`, `.identity` and `.dev_sign_in_key`; `AuthService`
    in `core/sync`'s client; outbound calls to the providers' token endpoints, carrying an authorization code and the
    PKCE verifier, never content or our session. It deletes V3-02's "Google and the dev provider now" in the app, any
    third-party sign-in SDK on iOS, and any digest or nonce code in Swift or Kotlin.
  Ruled (chief architect, 2026-12-04): accepted with a change. The core holding the nonce and the session fits RFC §5.7 and §8.4, and `core/session` follows proposal 0030. Changes: (1) the provider's token answer is a new boundary, so its RFC §8.3 row and `scope.Boundaries` entry land first, in their own commit, before the code that decodes it; (2) if Apple's docs confirm (slice 13 verifies first) that its token endpoint needs a client secret signed with the developer's key, which never ships in an app, and that a request with no scopes can return the ID token in the redirect's fragment (`response_type` "code id_token"), then Apple's web flow takes the ID token from that fragment and the core calls no Apple endpoint (the `form_post` line); if not, the owner of this feature brings the Apple exchange back as a proposal; (3) RFC §5.5 gains the Session family in slice 3's schema commit, and §5.7 the providers' hosts in the slice that adds the exchange, with the security engineer's T1 line.
  - Answered (owner, 2026-12-05):
    - (1) The boundary is `core/session/oidc`. Its §8.3 row ("Identity providers → core") and its `lint.yml`
      `boundaries` entry are slice 8's first commit (V2-224). Slice 5 decodes no provider data at all: a native flow's
      given name comes from the platform's credential, passed in beside the token, so the core never reads a token
      the app handed it (Design).
    - (2) Slice 13 checks Apple's docs before any code. On a no, it stops, and I bring the Apple exchange back as a
      proposal.
    - (3) §5.5's Session row lands in slice 3's schema commit (V2-218); §5.7's hosts and T1's line in slice 8.
  - Built (2026-12-08): the native half (V2-218, V2-222; Design, "Core"). The web half is slice 8 (V2-224).
  - V2-224 evidence (2026-12-09): Google's installed-app redirect appendix describes custom-scheme
    deprecation broadly. Its iOS redirect parameters and iOS integration guide still specify the reversed
    client ID, and Google's published iOS SDK uses it with `/oauth2callback` in the code flow.
    The core tests use a stub token endpoint. Slice 11 remains the first proof with the staging iOS client ID.
- **The dev provider must not ship in a staging build** (V3-02's Notes asked for it). A build that holds staging's
  `DEV_SIGN_IN_KEY` can sign in as any dev account there. That includes a build on the owner's iPhone, which is how
  far V1-23's build travels. Redesign: local dev only (Design, slice 6, V2-223). Staging is reached from the app with
  Google once O-18 lands. Deletes: staging's key in any binary.
  - Built (2026-12-09, V2-223): the core half and the build inputs. Decisions, for the security review:
    - The key sits in `core/lifecycle` (`LoadDevKey`), not on `core/sync`'s `Client`: `tools/lint/content` taints every
      value a secret field reaches through a local, so a client built with the key taints every answer and error of
      our server's. `core/session` signs (`signDevToken`), as the slice says.
    - A dev attempt is `BeginSignIn(DEV, NATIVE, SIGN_IN)`, which answers a nonce digest the app ignores, then
      `FinishSignIn(Native{})`: the core signs for the held nonce and ignores any token the app hands over. No key:
      REFUSED, nothing sent.
    - The dev account is `dev.Subject` ("dev"), the user `mise run dev:seed` gives the Space Dev, so a dev build finds it.
    - `shared/identity/dev` (proposal 0029's name: the dev identity provider) holds `Sign` and `Check`; `Check` serves
      only stand-ins today (the core flow test), and the server keeps checking with `oidc.Check`.
    - The key reaches a build through the build command's environment, `TELEPHONE_DEV_SIGN_IN_KEY=$(cat<server/.dev/
      dev-sign-in-key)` before `go run ./tools/cmd/heavy` (one word, so `tools/lint/tasks` reads it), never as an
      argument: heavy shows a slot holder's arguments to every waiting job. xcodebuild takes the variable as a build
      setting (proved: dev:ios's Info.plist `TelephoneDevSignInKey` equals the file, build:ios's is empty); Gradle reads
      it in a debug build only (`BuildConfig.DEV_SIGN_IN_KEY`; defaultConfig's "" covers release and benchmark).
      [env] sets it empty.
  - Open: neither app hands that value to `Start` yet. Android's slice 7 and the iOS sign-in slice wire it, beside
    `device` and `identity`, and show "Sign in as dev" only when it is non-empty.
- **Staging cannot offer Google today.**
  - The cause: `config.Load` refuses `PAYMENT_BYPASS` beside `GOOGLE_CLIENT_IDS`, and `fly.toml:37` has the bypass on.
    V2-29 is done, but BI-8's id check, which was to lift that refusal, was not built (`server/spaces/spaces.go:120`
    pays every Space).
  - The trade-off:
    - With Google set, staging must turn the bypass off. Then no Space is paid for and no suggestion runs (C153). That
      blocks G4.
    - Leaving Google off blocks this Outcome.
  - Slice 10 (V2-219) builds the id check. It is `spaces-and-billing`'s mechanism, which I also own. Once it lands,
    O-18's note that whoever sets the Google ids turns the bypass off is stale; slice 11 rewrites it.
  - Blocks V2-219 (2026-12-07): the composed server mounts `unserved.RegisterChats`, which returns Unimplemented
    (`server/services/services.go:42,57`). The existing handler in `server/chats/register.go:18` has no production
    caller. Slice 10 needs an accepted registration and preserves the RPC answer. Make it depend on V2-343,
    which owns mounting the handler and can use the existing bypass for its memory-upload flow.
    - Taken: V2-219 needs V2-343 and is back to todo, so the dispatcher starts it once V2-343 lands; its branch stays.
  - Blocks V2-219 (2026-12-10): V2-343 now serves `RegisterChats`. The session gate identifies a server user and
    device, while `RegisterChatsRequest.account_id` is a client assertion with no proof of linked-account ownership.
    Marking eligibility from it would let a signed-in caller who knows a listed number get their Spaces paid.
    The feature owner and security engineer need to rule on a trusted eligibility signal before lifting the
    provider restriction. The composed-server test reached both registrations and showed the unlisted user's
    Space paid under today's global bypass.
  - Ruled (chief architect, 2026-12-14, with the security engineer's lens, standing in for this file's owner): the
    signal is the sign-in the server verified, never a linked account's id. Proposal 0051 holds the RFC words.
    - No form of `account_id` can be trusted. The server never sees a linked account (C21: sessions and keys stay on
      the phone), so any phone number the app sends is a claim it cannot check, listed or not.
    - The bypass pays only when the caller is a dev sign-in or a listed sign-in. A dev sign-in is made only with
      staging's key, which agents' dev clients hold and no build does. A listed sign-in is an Apple or Google one
      whose `users` row's `(provider, subject)` is on staging's list. The list names each by the digest that row
      already keeps, so it is a new configuration variable beside `PAYMENT_BYPASS`, held as a Fly secret, never in
      the repo.
    - `config.Load` refuses the list without the bypass, an entry that is not a provider and a digest, and either in
      production. It names the variable, never a value. The bypass with no list pays dev sign-ins alone, as today in
      effect.
    - No migration and no mark: the check reads the caller's `users` row where the bypass grants (`Create` today,
      V2-446's upgrade later). Then `config.Load`'s refusal beside Apple and Google goes, since the bypass pays no
      other sign-in of theirs.
    - `RegisterChatsRequest.account_id` is deleted, its number and name reserved, in its own schema commit first.
      Nothing sends or reads it, and `memories`' V2-344 no longer sends it. One identifier stops crossing to the
      server.
    - BI-8's "for listed phone numbers" and D8's "the one with staging's Space payment bypass" are the person's
      words. Their rewording waits on the Owner line below. The check is built meanwhile, and until the list is set it
      pays no one that today's bypass does not.
    - Setting staging's list is the owner's: staging's secrets, after the lab account's first sign-in in slice 11.
      No real subject, digest or number goes in the repo or a test. The tests make their own subjects.
    - The kept test patch (`docs/scratch/dispatch/handoff/V2-219.test.patch`) gives the flow test's shape: one server,
      two users. The listed user is now a listed subject, not a registered number.
- **Owner: staging's payment bypass keys on the sign-in, not the phone number** (the chief architect's ruling above,
  2026-12-14). BI-8 says the bypass is "for listed phone numbers", and D8 calls the test number "the one with
  staging's Space payment bypass". The server can never check a number the app sends, so a number list would pay
  anyone who signs in on staging once it offers Google.
  - (a) The bypass pays for a dev sign-in, or for an Apple or Google sign-in you list. You set the list in staging's
    secrets, for example the lab account after its first sign-in in slice 11. BI-8 and D8 are reworded as proposal
    0051 says. This is the default, built meanwhile.
  - (b) Keep "listed phone numbers". Then the bypass can never sit beside Google, so staging keeps refusing Google
    while the bypass is on, and slice 11 waits.
  - Cost to undo (a): restore the refusal beside Google and the old text.
- **Owner: O-18 asks for two Google client ids, and it most likely needs three.**
  - Credential Manager's `setServerClientId` takes the **Web** client id
    ([Android's guide](https://developer.android.com/identity/sign-in/credential-manager-siwg-implementation)).
  - The token's `aud` is then most likely that Web id. Slice 7 confirms it on the first token before staging's ids
    are set.
  - The Android client id (package plus signing SHA-1) must also exist.
  - So create an iOS client id, an Android client id (debug and release SHA-1) and a Web client id.
  - `GOOGLE_CLIENT_IDS` gets the iOS id and whichever id Android's tokens name.
  - Meanwhile the dev provider on `dev:server` carries every slice.
- **A revoked device stays signed in for good.**
  - `Unauthenticated` is treated as a transient failure (`core/sync/upload.go:95`).
  - So the token stays, the app never learns of it, and the pass retries every `uploadBackoffMin` against a server
    that will never take it.
  - Redesign: our server's refusal with the `SignedOut` detail ends the session (slice 4, V2-221).
  - That slice touches `core/sync`'s run loop, which `memories` owns, and `core/lifecycle`'s `Start`, which
    `app-lifecycle` designs. Both owners review it (the ticket names them).
  - Built (V2-221).
- **The gate's refusal should say "signed out" in a typed detail** (a Chief architect line, ruled).
  - RFC §7.9 gives errors a typed detail, but `RefuseSignedOut` carries only a code and fixed text, so the core cannot
    tell "your session is gone" from "this provider token failed" (`SignIn` and `DeleteAccount` answer
    `Unauthenticated` for the second).
  - Proposed: a `SignedOut` detail message in `schema/api`, set by `RefuseSignedOut`; the core ends the session on
    that detail alone, with no per-call exception.
  Ruled (chief architect, 2026-12-04): accepted. RFC §7.9 already gives every error a typed detail. The contracts engineer adds the `SignedOut` message in its own schema commit, the server engineer sets it in `RefuseSignedOut`, and the core ends the session on that detail alone, deleting its per-call exception. Slice 4 may go by the call until then.
  - Answered (owner, 2026-12-05): slice 15 (V2-217) lands the schema message and the server's detail, and slice 4
    waits on it, so the per-call exception is never written.
  - Built (V2-217, V2-221).
- **iOS keeps the keychain across uninstall.**
  - So a reinstalled app finds a live token. V3-02's "a fresh install signs in" then passes only on a Simulator that
    never had the app.
  - The old device row lingers on the server, ringing nobody.
  - Redesign: a new core.sqlite ends a leftover session (Design, slice 4, V2-221).
  - Kept the other way, a reinstall would skip one tap. It would also show a signed-in phone with no chats, and it
    would differ from Android. I chose consistency.
  - Built (V2-221); slice 19 (V2-405) makes it kill-safe and moves the sign-out out of `Start`.
- **An Android reinstall leaves a ghost device row** (a Chief architect line, ruled).
  - The Keystore-backed store goes with the app, so the new install has no token to sign the old one out with.
    `SignIn` always adds a device (`server/identity/sign_in.go`), so the device list shows that phone twice until the
    person revokes one.
  - Proposed: `DeviceDescription` gains a digested `ANDROID_ID`, so `SignIn` replaces the same user's row with that
    key.
  Ruled (chief architect, 2026-12-04): rejected as written. A device id the server keeps past an install, to tidy a list, is more custody than the problem needs: the ghost row rings nobody, since its push token reaches no install and FCM says so at the first send (RFC §8.3's FCM row), and Revoke removes it. Instead, with the security engineer, test whether Google's Block Store, kept on the device with no cloud backup, survives a reinstall; if it does, it holds the session token so the new install signs the old one out, as iOS's leftover-session path does, with no server change. If it does not, or is refused, the row stays revocable by hand, and whether the device list may show it is the owner's call (digest).
  - Answered (owner, 2026-12-05): slice 16 (V2-220) measures Block Store with the security engineer, with a
    throwaway app and no product code. If the value survives, I cut one slice: Android's host keeps the session token
    in Block Store too, and slice 4's leftover path signs the old install out on Android as on iOS. If it does not,
    the line below opens.
  - Partial measurement (2026-12-07): on the headless `telephone-capture-36` Google Play image (Android 16,
    API 36, `BE2A.250530.026.D1`), Play services `26.44.32 (260400-1015688330)`, the probe used
    `setShouldBackupToCloud(false)` and app backup disabled. Android Backup was off and no Google account was
    present. In each trial, the store and immediate read gave matching SHA-256 digests of a new random 32-byte
    value. A full uninstall followed by the same signer returned an empty result. A fresh write followed by a
    full uninstall and a different signer also returned empty. With same-signer retention absent, the latter
    result cannot establish signer isolation on its own.
  - [Google's guide](https://developer.android.com/identity/block-store#same_device_uninstall_and_reinstall)
    documents same-device retention with Android Backup enabled. The per-value cloud flag controls cloud sync,
    and the guide also describes device-to-device transfer. Google says that Play services keeps the value in
    its private directory and checks the package and signing certificate for API reads. The Backup-enabled
    run, physical Pixel measurements and the security engineer's T1 ruling on session-token custody are pending.
  - Decided (feature owner, 2026-12-08): the Backup-enabled run on the dedicated Play AVD with the lab account is the
    measurement, and the Pixel only confirms it if free, with no Google account of ours. V2-220 is back to todo.
    If the value survives, the Android slice that keeps the token there waits on T1's answer, not on the Pixel.
  - Result (2026-12-08): **it survives, but only while the phone's Android Backup is on.** Headless
    `telephone-capture-36` (`emulator-5556`), Google Play image, Android 16, API 36, fingerprint
    `google/sdk_gphone64_arm64/emu64a:16/BE2A.250530.026.D1/13818094:user/release-keys`, Play services
    `26.46.33 (260400-1025939565)`. Same probe as before: Block Store client 16.4.0, one 32-byte random value under
    one key, `setShouldBackupToCloud(false)`, manifest `allowBackup="false"`; signers' certificate SHA-256s start
    `61ab1761` (original) and `212ec4a1` (alternate). No Google account was on the AVD in any run: the lab account's
    sign-in stopped at a reCAPTCHA, which an agent does not solve. Backup was switched with `bmgr enable`; the
    active transport was Play services' `BackupTransportService`.
    1. Backup on, store `b6b0b945…` (the read-back matched), uninstall, reinstall the original: read `b6b0b945…`.
    2. Uninstall, install the alternate signer: absent. Uninstall, reinstall the original: `b6b0b945…` again, so a
       foreign signer neither reads the value nor wipes it.
    3. Backup off, uninstall, reinstall the original: absent. Backup back on, uninstall, reinstall: still absent, so
       an uninstall while Backup is off deletes the value; it is not hidden.
    4. Backup on, store `37f64467…`, uninstall, reinstall the original: read `37f64467…` (repeats run 1).
    5. Cleanup: the value deleted through the API, the probe uninstalled, Backup set back off as found, no account.
  - What it means: no Google account is needed; Play services keeps the value across an uninstall exactly when the
    system's Backup is on at uninstall time, even with the app's own `allowBackup` off. Our reinstall sign-out would
    work only for people with Backup on, so the hand revoke stays as the fallback either way.
    Not run: the Settings > Google > Backup toggle (it needs the account), and the Pixel (not attached).
  - Documented, for T1: Play services keeps the value in its own private data directory and answers
    `retrieveBytes` only to the same package and signing certificate (matched by run 2). With the cloud flag off the
    value still travels in a device-to-device restore to a new phone; with it on, it is also in the cloud backup,
    end-to-end encrypted only when the phone has a screen lock. Google's guide now says new sign-in restoration should
    use Credential Manager's Restore Credentials instead of Block Store. The security engineer's answer (where the
    value lives, who can read it, whether a session token may live there) is pending: this session could not reach
    one. The Android slice that would keep the token there waits on it.
- **Owner, only if slice 16 finds Block Store does not survive a reinstall: may the device list show a reinstalled
  Android phone twice until one row is revoked by hand?** It is the same question as `settings-and-devices`'s Owner
  line on the device list, and one answer serves both. Meanwhile the hand revoke stands, and nothing is built for it.
  Ruled (owner, 2026-12-07): (a), list it, revocable, as built (`settings-and-devices`' line).
- **Owner: "one tap" is true only for Google on Android, and for Apple on iOS once O-6 lands.**
  - Google on iOS through `ASWebAuthenticationSession` shows the system's "wants to use google.com to sign in" alert,
    then the account page: three taps at best.
  - The alert goes away only with an ephemeral session, which shares no Safari cookie. Then the person types their
    Google email and password, which is worse. (Community-documented, e.g.
    [Auth0's FAQ](https://github.com/auth0/Auth0.swift/blob/master/FAQ.md); slice 9 records both on the Simulator.)
  - Options:
    - (a) Close this feature on Google with the tap counts measured, and move Apple's slices (12, 13) to O-6's time.
      This is my default meanwhile, so slices 12 and 13 are not carded until O-6 lands. Undo: none, since the slices
      still run.
    - (b) Keep the feature open until Apple ships on iOS.
  - Ruled (owner, 2026-12-07): (b), the feature stays open until Sign in with Apple ships on iOS (O-6). Not the
    default (a).
- **Owner: who proves it with a real Google account?**
  - (a) The owner's own account, on the owner's iPhone during G4.
  - (b) A test Google account. It is free, but it is an account, so it is the owner's to create.
  - Meanwhile every slice proves itself on `dev:server`.
  - Ruled (owner, 2026-12-07): (b), the throwaway Google account the owner made for V2-220 (H15) serves both. It is
    in the macOS Keychain as generic password item `telephone-lab-google` (its account field is the email). Only a
    dedicated Play AVD of ours signs in with it, never the owner's devices or AVDs.
  - Taken: the Proof's Android line runs on a dedicated Play AVD, not the Pixel or `telephone-wa-primary`. iOS has no
    device the ruling allows, so it is the line below.
- **Owner: may an iOS Simulator of ours sign in with the lab Google account?** Not blocking: slice 11 waits on O-18
  anyway. The ruling names only a dedicated Play AVD, so the Proof's iOS Google line has no device.
  - (a) Yes, on a Simulator device made for it and erased after the run, never one the owner uses. Default, and my
    recommendation: the same throwaway account, on a disposable device of ours, as on Android. Undo: erase it.
  - (b) No: the iOS Google line runs on the owner's iPhone with the owner's own account during G4, by the owner.
  - Meanwhile the dev provider carries every iOS slice on the Simulator.
- **Owner: what stays on the phone when the person signs out, or another person signs in on it?**
  - Today `StartSession` and `CloseSession` forget only windows, plans and the server state. Chats, messages and the
    linked network logins stay.
  - So a second person signing in on that phone sees the first person's chats. With Select All on in one of their
    Spaces, they would memorise those chats under their own account (C12, C21).
  - Options:
    - (a) Sign-out also unlinks every account and erases the phone's chats (Beeper's behaviour). It costs a relink
      after any sign-out. It builds on `linking`'s unlink slices.
    - (b) Keep the phone's data and refuse a sign-in as a different person until the phone is erased. The core learns
      the user id only from `GetState`, so it would hold the session unused until that check.
    - (c) Keep it as built.
  - I recommend (a). Meanwhile no sign-out button ships (`settings-and-devices` draws it), so nothing defaults.
    Slice 5's `SignOut` forgets only what `CloseSession` forgets today, and adds nothing until this is answered.
  - None of the options changes a boundary (the chief architect, for the digest); (a) reuses `linking`'s unlink.
  - This is apart from V4-06's question on account deletion, though one answer may serve both.
  - Ruled (owner, 2026-12-07): "erase on delete, & on sign-in of a different account". Erase the phone's chats,
    messages, network logins and core.sqlite when the account is deleted, and when a different account signs in on
    the phone. A sign-out by itself keeps the data (the same person signing back in finds it). Not one of the options
    above; `account-erasure`'s and `settings-and-devices`' Owner lines carry the same ruling.
  - Taken:
    - Sign-out: slice 5's `SignOut` (V2-222, done) already keeps the data, so nothing is built for it but slice 18's
      keeping of `forget` (the line on deletes owed, below), and `settings-and-devices` may draw Sign out over it.
    - A different account: the core must know, at sign-in and before the session starts, whose data the phone holds.
      Today nothing tells it: `SignIn` answers only the token, and the user id in the held server state goes at every
      sign-out. So `SignIn` answers the user id (slice 17, one `schema/api` field the same caller already reads from
      `GetState`, so no new boundary and nothing new leaves the server), core.sqlite keeps `data_owner` past
      sign-out (a Chief architect line below), and `FinishSignIn` erases before `StartSession` on another id
      (Design, slice 18).
    - The erase is one function, built by `account-erasure` (its slices 8 and 9, V2-406 and V2-407, whose owner
      holds the table lists and the custody review) and called by both: a deletion, then `CloseSession`; a different
      account's sign-in, then `StartSession`. `account-erasure`'s file says the same, and its owner agreed there.
    - The second account then gets first run from its start (`first-run`, which I also own).
    - `SignIn`'s new answer is inside this feature (proposal 0031 item 7): `AuthService.SignIn` is its call, RFC
      §7.7 names none of its answer's fields, and the id is one the same caller reads from `GetState`. So slice 17
      (V2-404) is carded. `data_owner` changes RFC §5.4, so it is the line below, and slice 18 waits on it too.
  - Ruled (owner, 2026-12-08), on the product steward's SP-4 question (a Space's shared memories on the phone at
    sign-out): their lifecycle follows the chats: kept at sign-out, removed when a different account signs in. The
    owner's words: "lifecycle follows chats, removed if different account signs in". SP-4 no longer lists signing out
    among what takes them off the phone, and ID-7 and C126 name them; so whatever the phone holds of them goes in the
    erase a different account's sign-in runs, and nothing at a sign-out.
- **Chief architect: core.sqlite gains `data_owner`, the user id whose data the phone holds** (RFC §5.4).
  - Why: the owner's ruling erases the phone's data when a different account signs in, and a sign-out keeps it, so
    the phone must know past a sign-out whose data it holds. `server_state` holds the id only while signed in, since
    `forgetSession` erases it at every session end.
  - Proposed: one STRICT table, one row, the user id (IDENTIFIER, as `server_state`'s), kept at a session's end and
    deleted last by `account-erasure`'s erase; never sent or logged. Written by `FinishSignIn` only (slice 18), and
    classified by `account-erasure`'s slice 8. RFC §5.4 gains the line in slice 18's migration commit.
  - Instead considered: keeping only `server_state`'s user id past sign-out. It is part of the held state, which
    lists the user's Spaces by name, so keeping it keeps their words; the one id is less.
  - Deletes: nothing. Slice 18 is not carded until this is ruled.
- **Owner: should a sign-in that will erase the phone say so first?** Not blocking: slice 18 builds the ruling as
  given, with no warning.
  - An account is our server's user, so the same person signing back in with Apple after Google, or with another
    Google account, erases the chats. The core knows it only after `SignIn` answers.
  - Options: (a) no warning, as ruled (default); (b) when the answer names another account and the phone holds linked
    logins, the screen asks "This phone has another account's chats. Signing in erases them." before the erase, and a
    cancel signs the new session out. (b) costs one screen state and a pending sign-in in the core. Undo: one slice.
- **A sign-out drops the deletes owed to the server** (`memories`' line for me, 2026-12-07: "if a sign-out now keeps
  the sync queue, it keeps `forget` with it").
  - As built, the premise is false: `forgetSession` (`core/sync/session.go`) deletes every window, every plan and the
    held state at every session end, `StartSession`'s included. `memories`' V2-345 adds `forget` to that list and
    sends the queue, bounded to 5 s, before a sign-out's forget. A delete still queued after that never reaches the
    server's memories, even when the same person signs back in (C10).
  - Ruled (feature owner, 2026-12-08): a session's end keeps `forget`, as the owner's ruling keeps the phone's data,
    and the same account's next session sends it on its first pass. It lands in slice 18, never before: until
    `data_owner` exists the core cannot tell that the next account is the same one, and a kept row would be sent under
    another account's token. Slice 18 moves `forget` from `account-erasure`'s V2-406 session list to its phone list,
    so a different account's sign-in erases it with the chats (V2-407), and a deletion does the same. V2-345's
    bounded send stays, for the different account, as `memories`' line says. Plans, windows and the held state still
    go at every session end; the `edit` queue (`memories`' slice 5) goes too, since the next session's re-plan uploads
    an edited message at its revision.
  - For `memories`' owner: a delete made while signed out still queues nothing, since the chat's `plan` row went at
    the sign-out and V2-345 writes `forget` only for a chat with one. Once slice 18 lands, keeping `plan` past a
    sign-out is as safe as keeping `forget` (a different account erases both), and would also spare the same account
    a re-plan of its whole history. Whether to keep it is yours (the plan is your design); if you want it, say so
    under your line and slice 18 keeps `plan` with `forget`.
  - For `account-erasure`'s owner (security-engineer): slice 18 moves `forget` from V2-406's session list to its
    phone list, so `ErasePhoneData` gains one delete. You hold the lists and the custody review, so slice 18's ticket
    names you as its reviewer; if V2-406 lands after V2-345, list `forget` in the phone group from the start.
  - No RFC section says what a session end forgets, so nothing changes there; the `data_owner` line above already
    holds slice 18.
- **The person's name has no core reader** (`settings-and-devices`' line, "The profile has nowhere to live", for me
  and `spaces-and-billing`'s owner, who is me).
  - `spaces-and-billing`'s slice 5 builds `users.name`, `AuthService.SetName` and `GetStateResponse.name` on the
    server alone, and its file says the core exposes it as this feature's `SessionService.SetName`
    (`spaces-and-billing.md`, Design, "A name is the person's profile", and Boundaries).
  - Taken: it is this feature's slice 20. `SessionService.SetName`, and `SIGNED_IN` carrying the name read from the
    held `GetState` (`store.ReadHeldState`, which `chat-list`'s reader of the Spaces reads too), so `first-run`'s
    About You and the Settings header read one call. `settings-and-devices` cards the header after slice 20.
  - `ObserveSession` wakes today only on a session change (`WatchSession`), so slice 20 makes it wake on a held-state
    write as well. The name reads "" while signed in until the first `GetState` answers, and again from each session
    end until the next, since `forgetSession` erases the held state. What the header draws then is
    `settings-and-devices`'.
- **ID-4's name is lost for Apple users unless sign-in catches it.**
  - Apple returns the person's name only on the first authorization, in the credential, never in the token.
  - Nothing on the server or the core holds a profile name.
  - Redesign: `FinishSignIn` answers the provider's given name. On a native flow the app passes it from the
    platform's credential (Credential Manager's `givenName`, Apple's `fullName`); on Google's web flow the core reads
    `given_name` from the token endpoint's `id_token`. Apple's web flow on Android asks for no scope (the ruling below),
    so it returns no name, and About You asks for it (`first-run`'s, handed over by the rulings).
  - First-run prefills About You with it and owns where it is kept; its file holds both behind its Owner line on the
    order of first run.
- **Placement.**
  - V4-10's "Sign in with Apple on iOS, and on Android through Apple's web flow" moved here (slices 12, 13); V4-10's
    Notes now say so, and it keeps notifications.
  - V3-11's sign-in part moved here (slice 7, V2-225); V3-11's Notes point to it. With `app-lifecycle` and `linking`
    holding their parts, the lead can drop V3-11 once `conversation` cards the rest.
  - V3-02 is slice 9, rewritten; it keeps gate G4. Its old Done when (staging) is slice 11.
  - `settings-and-devices` asked that `ObserveSession`'s signed-in state name its provider: it does (Design, slice 3).
  - The sign-out button and the device list's Revoke go to `settings-and-devices` (V4-05), over this feature's
    `SignOut`, which is the owner's ruling as built: the button no longer waits on the sign-out Owner line.
  - `DeleteAccount`'s re-confirm goes to `account-erasure`'s slices 6 (the core), 10 and 11 (the screens), over
    `BeginSignIn` and `FinishSignIn` with the deletion purpose; V4-06 is now only its lost-host test.
  - The phone's erase goes to `account-erasure`'s slices 8 and 9 (V2-406, V2-407); this feature's slice 18 calls it.
  - About You, the profile's storage and the setup summary's sign-in step go to `first-run`.
  - `app-lifecycle`'s root ("Start, then Chats", its slices 1 and 4) gains the session decision in my slices 7 and 9.
    Its owner should know that the root view takes `ObserveSession` after `Start`.
- **Kept, with the reason.**
  - A session never expires and is bound to no key on the phone (T10's residual). Binding it needs App Attest or
    Android Key Attestation, and App Attest waits for O-6.
  - I would raise it with the security engineer once O-6 lands, not before. A stolen token is already undone by Revoke.
- **Apple's web flow on Android needs a server endpoint for the name** (a Chief architect line, ruled).
  - When the request asks for the name or email scope, Apple answers only by `form_post` to an https URL, which needs
    a plain-HTTP route on our server and a hand-off back to the app. Without those scopes it works over a redirect,
    and About You asks for the name. Proposed for slice 13: no scopes, no endpoint.
  Ruled (chief architect, 2026-12-04): accepted: no scopes and no endpoint, so no plain-HTTP route joins RFC §7.9's table. If Apple's docs confirm (slice 13 verifies first) that with no scopes Apple answers by redirect and the fragment carries the ID token, the core needs no Apple token endpoint either (the ruling on the core's door); if they do not, this line comes back to the chief architect before any route is added. Whether About You asks an Apple user for their name is `first-run`'s, as ID-4's redesign already has it.
  - Answered (owner, 2026-12-05): slice 13 opens on the check of Apple's docs and records it; on a no, it stops and
    the line returns to the chief architect before any route. Slice 13 is not carded until O-6 (the "one tap" line).
- **The Terms and Privacy links have no v3 target.** v1's screen links pages that v3 does not serve or name. First-run
  holds the legal pages. Slices 7 and 9 take their URLs from the build's env, and they stay empty, hiding the line,
  until first-run names them.
  - Ruled (owner, 2026-12-07, `first-run`'s line): `first-run`'s owner drafts both from NF-1 and NF-2, the server
    serves them at `/terms` and `/privacy`, and the owner reviews and publishes. The slice that serves them sets the
    env's two URLs; nothing here changes meanwhile.
- **Slices not carded yet, and what releases each.** A slice waiting on an owner step (O-18, O-6) is not carded
  either: it could not start, and its brief depends on what the step gives.
  - 11 (staging): O-18's ids. Android's run uses the lab account (ruled); iOS's waits on the Owner line on the lab
    account on iOS, and Android's half may run alone if that line is still open.
  - 12 and 13 (Apple): O-6. The owner ruled the feature stays open until Apple ships on iOS.
  - 14 (the Outcome's evidence): slices 11, 12, 13 and 18, and `settings-and-devices`' Sign out row (the Proof's "Sign
    out, then in" line).
  - 18 (a different account's sign-in erases, and a sign-out keeps the deletes owed): the chief architect's
    `data_owner` line. Its needs are carded (V2-404, V2-405, V2-407, and `memories`' V2-345).
  - 20 (the person's name in the core): `spaces-and-billing`'s slice 5, which builds `AuthService.SetName` and is
    not carded yet. Its line was ruled (chief architect, 2026-12-07), so nothing but the card holds it; I own that
    feature too and card it in its next session, then this one after it.
  - Block Store's Android slice: slice 16's result.

- **Account erasure needs its own confirmation outcome** (V2-218 review follow-up, for the feature owner).
  `FinishSignInResponse.SignedIn` starts a session and carries a name for first-run. `CONFIRM_DELETION` reuses the
  provider flow to confirm the caller's identity. Decide whether to add a `Confirmed` outcome or rename the success
  arm before the account-erasure slice serves this purpose.
  - Answered by the chief architect's ruling on `account-erasure`'s token line (2026-12-07): neither. A deletion's
    Finish answers DELETED, OWNS_SPACE or NOT_YOU, which join the outcomes in `account-erasure`'s slice 6's schema
    commit; `SignedIn` stays the sign-in's alone.
- **The app bindings could generate the existing server identity types** (V2-218 review follow-up, for the chief
  architect). `buf.gen.core.yaml` already carries `api.v1.Plan` into Swift and Kotlin. Consider extending that input
  to `api.v1.Provider`, `api.v1.Platform` and `api.v1.DeviceDescription` so the core can retire its parallel
  types and the mapping code.
- **The leftover-session path is not kill-safe** (V2-221, for the feature owner and the `app-lifecycle` owner).
  `Start` notes a fresh install by `os.Stat` before `store.Open`, as Design says, but `Open` creates core.sqlite before
  the sign-out runs. A kill during the `SignOut` call (up to the client's 20 s `callOverhead`), or a `CloseSession`
  that fails (a keychain that takes no delete), leaves an existing core.sqlite, so every later `Start` keeps the
  leftover token for good. Options: (a) read and delete the token before `store.Open`, then sign it out with the copy
  held in memory (a fresh core.sqlite has nothing to forget); (b) a durable "leftover pending" row written by the
  first migration and cleared after `CloseSession`; (c) accept it. I built Design as written; (a) is the smallest.
  - Decided (feature owner, 2026-12-07): (a), slice 19. A kill before the copy's `SignOut` leaves the old device row,
    revocable by hand, as an Android reinstall does. The token never outlives a `Start` that answers: a keychain
    that refuses the read or the delete fails `Start` before core.sqlite exists, so the next `Start` tries again.
- **A fresh install with a leftover token and no network holds `Start` for up to 20 s** (V2-221, for the
  `app-lifecycle` owner). The `SignOut` runs inside `Start`'s turn, bounded by the call's deadline, so the root's
  first draw waits on it. If that is too long, the sign-out can move after `Start` answers, with the token deleted
  first (option (a) above makes that safe).
  - Decided (feature owner, 2026-12-07): it moves. Slice 19 hands the copy to Run, which sends it once, bounded, so
    `Start` waits on no call; the `app-lifecycle` owner reviews the `Start` change.
- **Built (V2-405): a leftover sign-out cut off by Run's end is sent again** (for the `memories` owner, who reviews
  Run). The ticket says Run sends the copy once and drops it. The audit's catchall rule forbids dropping the call's
  error, and `core/sync` has no logger, so Run gives the error one meaning: a send cut off by Run's own context
  (`Background`) got no answer, so Run keeps the copy and the next `Foreground`'s Run sends it. An answer of any kind,
  or a timeout at `callOverhead`, drops it. A resend is harmless: it carries the explicit old token, and a refusal
  ends nothing on the device. To reverse it, drop the put-back in `core/sync/run.go` and log the error from a logger
  the windows are given.
- **After V2-405, a `Start` that fails after the leftover delete loses the copy** (V2-405, for the feature owner).
  Three paths lose it, each leaving the old device row revocable by hand, as an Android reinstall does:
  - A missing data directory also stats core.sqlite as absent, so `Start` deletes the token before `store.Open`
    fails. Such a directory has lost the data anyway.
  - A `store.Open` or bridge failure after the delete.
  - A keychain that deletes the token but refuses the provider's delete fails `Start` and leaves a stray provider,
    which reads as `SIGNED_OUT` because the token decides. The tests' keychain cannot refuse the provider alone
    (`Keep` sees the token only), so this path is untested.
  - Design's file list (the `core/lifecycle/lifecycle.go` line) still names `endLeftoverSession`, which is gone:
    `Start` calls `coresync.TakeLeftoverToken`, and Run sends `Client.SignOutToken`.
- **A refusal outside Run waits for Run** (V2-221). The interceptor hands any refused call's end to Run, which runs only
  in the foreground: a `Wake` pass refused in the background ends the session at the next `Foreground`, and a process
  that dies first forgets the refusal until the next refused call. A refusal that lands in the instant between a token
  change and its count is ignored, so it never ends a newer sign-in; the next refused call ends it.
- **Decided (V2-221): "still current" is a count of token changes, not `s.session`.** The ticket named `s.session`'s
  count, but `endSession` moves it before the forget and changes the token after it, so a call that reads the keychain
  in between carries the last session's token with the new count, and its refusal would end the new sign-in.
  `Sync.tokenChanges` moves once the keychain has taken the change; the interceptor reads it before it reads the token,
  and Run compares it inside the turn. `TestARefusalOfATokenReadMidChangeLeavesTheNewOne` fails with `s.session`.

- **`CONFIRM_DELETION` does not fit the schema V2-218 landed** (V2-222, for the feature owner and `account-erasure`).
  `FinishSignInResponse` has no arm to answer a provider token: `SignedIn` carries only the given name. So slice 5's
  `BeginSignIn` refuses `CONFIRM_DELETION` with `errors.ErrUnsupported`, as it refuses WEB and DEV, and nothing signs
  in for it. `account-erasure`'s slice adds the arm in its own schema commit: the token answered, or, under the
  "a deletion's provider token stays in the core" line once ruled, DELETED, OWNS_SPACE and NOT_YOU.
  - Ruled (chief architect, 2026-12-07, on `account-erasure`'s line): the token stays in the core. DELETED,
    OWNS_SPACE and NOT_YOU join the outcomes in `account-erasure`'s slice 6, which lifts the refusal; nothing here is
    reworked.
- **Decided (V2-222): which failures are REFUSED.** `FinishSignIn` answers REFUSED for our server's `Unauthenticated`,
  `InvalidArgument`, `PermissionDenied` and `FailedPrecondition` (its refusals of the token, nonce or request), and
  UNREACHABLE for anything else: no answer within `callOverhead`, `Unavailable` (also the server's JWKS fetch failing),
  `Internal`, `ResourceExhausted` and a dropped connection, since the person can only tap again. A Finish with no
  attempt in progress sends nothing and answers REFUSED. Every Finish ends the attempt, so a retry begins again.
  Finish logs no failure, not even its reason: the `content` analyzer traces the request's ID token into anything
  read from the call's error, and the typed answer already tells the app why.
- **The provider and device mapping hides from the `mappers` audit** (V2-222, for the chief architect). The schema
  says "the core maps it to api.v1.Provider" (and Platform); a `describeDevice(*corev1.DeviceDescription)
  *apiv1.DeviceDescription` helper failed the audit, so the mapping sits in `core/sync/client.go#Client.SignIn`'s
  body, where the audit, which reads only signatures, does not see it. V2-218's follow-up above (generate
  `api.v1.Provider`, `Platform` and `DeviceDescription` into the core's bindings) retires it.
- **`ObserveSession` ends with the host's error on a keychain it cannot read** (V2-222, for the `app-lifecycle`
  owner). Before the first unlock the stream fails at subscribe; the root must subscribe again once the device
  unlocks, or the core should hold the state until it can read. A keychain an earlier build wrote holds a token with
  no provider, which reads SIGNED_IN with `SIGN_IN_PROVIDER_UNSPECIFIED`.
- **Decided (V2-222): every end of a session deletes the provider after the token**, the refusal path's included,
  through `core/sync`'s one `deleteToken`; its forget-then-token order and its "still current" check are unchanged.
- From the maintenance break (V2-429, 2026-12-08):
  - V2-221: the session's identity is split between `session` (moved before the forget) and `tokenChanges` (moved after
    the token) in `core/sync/sync.go`, because `endSession`'s order means no one count says which token a call
    carried; one `sessionEpoch` holding both, with a doc table of who reads which, would keep the next caller from
    picking the wrong one.
  - V2-219: before carding a server flow's slice, check the composed mux for each RPC it needs:
    `server/services/services.go` still mounted `unserved.RegisterChats` while V2-219 needed a real registration.
  - V2-222's log check: ruled in `whatsapp-fidelity`'s "What is wrong" (2026-12-08): a flow's core logs to a sink the
    harness hands it, so a C21 log check stays in the flow.
  - V2-221, V2-222: `core/harness/app`'s `Host` answers a fixed `Token` after a write or delete unless a test opts into
    its `Keychain`, and `Keep` takes the session token alone, so a test of another secret's order reads the Keychain
    from inside `Keep`. A keychain that behaves as one by default (a pointer `Host` whose calls change what it holds),
    recording every write keyed by `corev1.Secret` in order, would let sign-in's tests watch the session end as the
    apps' keychain sees it. The owner's to slice with sign-in's next harness need.
- **V3-02 (slice 9) built, with these decisions** (ios-engineer, 2026-12-09; branch
  `t3/v3-02-on-ios-continue-with-google-signs-in-and`):
  - Evidence, iPhone 17 Simulator, local dev server (port 8791, since another worktree held 8787): a fresh install
    opens on Sign In; "Sign in as dev" reaches the empty Chats in one tap; a relaunch opens on Chats with no Sign In
    flash. For the Owner line on "one tap", with a placeholder Google client id: a **shared** session shows the system's
    "wants to use accounts.google.com to sign in" alert, then Continue opens Google's page; an **ephemeral** session
    shows no alert and opens Google's page at once. Cancel at the alert and the sheet's close each return to the same
    screen with no line. Google's page answered "Error 401: invalid_client" for the placeholder, as expected before O-18.
  - No URL type is registered for the reversed client id (the ticket named one): `ASWebAuthenticationSession` takes its
    callback scheme itself, and an empty scheme before O-18 would be an invalid plist entry. Slice 11 confirms with a
    real client id; if Google's redirect needs registration, `ios/project.yml` gains `CFBundleURLTypes` then.
  - Env names, from `mise.toml`'s `[env]`, all empty today: `GOOGLE_IOS_CLIENT_ID`, `GOOGLE_IOS_REDIRECT_SCHEME`,
    `TERMS_URL`, `PRIVACY_URL` (the last two as `first-run` names them; V2-476 sets them, so its `mise.toml` hunk may
    conflict with the empty lines here). The app shows no Google button when the id or scheme is empty ("Google is not
    available in this build.", v1's line) and no terms line without both pages.
  - Failure mapping: a web session that failed other than by cancel hands the core an empty callback, which it refuses
    (REFUSED); a `BeginSignIn` the core refuses (no identity) and any thrown `FinishSignIn` show REFUSED; only the
    core's UNREACHABLE shows the network line. Android's slice 7 should map the same way.
  - "Signing in…" is text only: an indeterminate spinner never settles, so the snapshot cannot hold it. The terms,
    wait and failure lines share one slot (`View.show(when:)`), so the buttons never move.
  - "Sign in as dev" is a plain text button, not `ActionButton`'s secondary: the Features lint bans `.secondary` as a
    semantic colour even for a Prominence value. Google's button (`ProviderButton`) is v1's flat inset capsule with the
    provider's mark, not Liquid Glass: a glass capsule's edge refracted the line above it (a faint ghost of its words)
    and drew differently from run to run at the largest text, which failed the snapshot suite on identical code. It
    never dims while a sign-in runs (v1's rule); the model ignores a second tap.
  - Words nobody approved, for the art director and the owner: the title "telephone", "We couldn't sign you in. Please
    try again.", "We can't reach telephone. Check your connection and try again.", "telephone could not read your
    session" and "Try again". v1's three (terms, "Signing in…", "Google is not available in this build.") are as v1.
  - Until O-18, `mise run build:ios` (staging, no dev key, no Google client) opens on Sign In with only "Google is not
    available in this build." and nothing to tap; `dev:ios` shows the dev button beside that line.
  - The art director's pass is pending: the screen's images (six states, light, dark, largest text) and
    `ProviderButton`'s board.
  - A failed `ObserveSession` shows "telephone could not read your session" with Try again (the keychain before the
    first unlock, per the `ObserveSession` line above); it follows the stream again.
  - `lint.yml`'s `verb_name` spares `presentationAnchor(for:)`, which AuthenticationServices names.
- **V2-225 (Android slice 7), for the feature owner.**
  - Built: `android/feature/signin`, `SessionRoot` over `ObserveSession`, Start's `device`, `identity.google_web_client_id`
    and `dev_sign_in_key` from the build (`makeStartRequest`), and `TELEPHONE_GOOGLE_WEB_CLIENT_ID`, `_TERMS_URL` and
    `_PRIVACY_URL` in mise's `[env]`, empty. Proved on `telephone-capture-36` against `dev:server`: a fresh install
    shows the dev button, a tap signs in, the root moves to Chats, and a relaunch stays there. No real Google token was
    taken (O-18), so no `aud`. With no Web client id the screen draws "Google is not available in this build."
    (v1's words) instead of the button.
  - The manifest had no `INTERNET` permission, so every socket the core opened failed and a sign-in answered
    UNREACHABLE (the server never saw it). It is added; nothing before this slice made a network call from the app.
  - The given name `FinishSignIn` answers is dropped: first-run's About You does not exist yet, so nothing reads it.
    Whoever builds About You takes it from `FinishSignInResponse.SignedIn` in `SignInViewModel.settle`.
  - The screen has no title or art: v1 had no approved words for one, so the buttons sit at the foot over an empty
    page. The art director may want a mark or the product's name above them; that is a design call, not built.
  - A phone with no Google account takes `GetSignInWithGoogleOption` after `GetGoogleIdOption` finds none
    (Android Lint's CredentialManagerMisuse asks for the case). Untested on a device: the AVD has no account.
  - Android's Credential Manager libraries bring `play-services-auth-blockstore` onto the classpath
    (`credentials-play-services-auth`); slice 16's token-in-Block-Store work finds it already verified.
  - `SessionRoot` collects `ObserveSession` inside `produceState` with no catch, so a stream that ends with the host's
    error (the line "ends with the host's error on a keychain it cannot read" above) ends the process. I did not
    check whether Android's `DeviceHost` can fail that read before first unlock; whoever owns that line decides.
  - Designsystem gained `ProviderButton` (the secondary action button with a provider's mark) because `ActionButton`
    was at detekt's parameter limit; iOS's sign-in slice will want the same component on its side.
- **Polish the reviews left (chief architect's steward pass, 2026-12-14).** For the next slice that touches each file:
  - `core/flows/signin/signin_test.go:40`: the comment names `signedInByGoogle`, which no longer sits in the const
    block under it; put `signedOut`, `noServer` and `signedInByGoogle` in one var block there (V2-222's verdict).
  - `core/sync/client.go:250`: the doc leaves a short line before "(procedure.IsSessionFree)"; reflow it at 120
    (V2-222's verdict).
  - `core/harness/app/keychain.go:23`: "\"\" for none of token holds neither" is garbled; say "a token of \"\" makes
    an empty keychain" (V2-405's verdict).
  - `server/harness/firebase/firebase.go:24`: the const block lost its doc; "Project and SendURL are the stubbed
    service account's Firebase project and its sends' URL" (V2-224's verdict).
  - `server/identity/sign_in.go:51`: `found` only copies into `user`; assign `user` directly. And
    `server/flows/signin/signin_test.go:221`'s `res.GetUserId() != ""` cannot fail, since an erring call answers a
    nil message; drop it and say a refusal carries no message (V2-404's verdict).
- **Ruled (chief architect, 2026-12-14): the core API reuses `api.v1`'s `Provider`, `Platform` and
  `DeviceDescription`.** The apps' generation already carries `api.v1` types (`Plan`, `PushGateway`), so V2-218's "not
  carried" condition no longer holds. The core's three copies and their maps go, and with them the numbering trap
  V2-218's verdict found (`SignInProvider` once numbered GOOGLE=1 where `api.v1.Provider` numbers APPLE=1). A
  contracts-engineer change, its schema commit first; card it as a slice when this feature next changes
  `session.proto` (V2-218's verdict, PROPOSE `buf.gen.core.yaml:71`).

## Slices

No recipe covers a sign-in screen or a provider flow yet (V3-07). Where a slice names none, the RFC section it cites
is the recipe, as AGENTS.md says. Core services follow `add-core-service`, and tests follow `add-test`, with the
failing test first. UI slices follow `add-snapshot-test` and end on the art director's pass. Every slice reads this
file's Design first. Each carded slice names its ticket; the ticket holds the full brief.

Slices 1 (the server signs a device in and out, V2-12, `75f4755a9`) and 2 (the phone forgets a session's queue before
its token changes, V4-06 (d), `c44cded2b`) shipped, and so did 15 (V2-217), 3 (V2-218), 4 (V2-221) and 5 (V2-222).
The numbers stay, since other features cite them. Build order of what is left: 10, 16, 6, 8, 7, 9, with 17 and 19
beside them (neither waits on nor holds up those); then 18, 20, 11, 12, 13 and 14 as they are released.

6. **The dev provider for local dev builds** (V2-223). core-engineer with the security engineer's review, Opus, risk
   high (a key in a build). Needs slice 5.
   - Preparatory commit: `oidc.SignDevWith` and its claims move from `server/identity/oidc` to a `shared/` package. Its
     name follows proposal 0029. tools/cmd/seed and the server use it from there.
   - Then:
     - `BeginSignIn(DEV)` signs a dev token in `core/session` when `Start` held `dev_sign_in_key`, and answers REFUSED
       otherwise;
     - `mise.toml`'s `dev:ios` and `dev:android` tasks pass `server/.dev/dev-sign-in-key`;
     - `tools/lint/tasks` refuses the key on any task but `dev:*`, and refuses any value but that file.
   - Done:
     - a `tools/lint/tasks` test refuses the key on a staging task;
     - the core's `core/flows/signin` test signs in as dev against the strict stub, whose check verifies the token
       with the shared package. `core/go.mod` cannot import `server/`, so `server/harness/host` stays out of it;
     - `server/identity/oidc`'s tests verify a token the shared signer made, so the two sides cannot drift;
     - `mise run check`.
   - Must not change: the server's refusal of a dev key in production, or staging's secret.
7. **Android: Sign In with Google, and the root that follows the session** (V2-225, V3-11's sign-in part).
   android-engineer, Sonnet. It needs `app-lifecycle` slice 4 (V2-197) and slices 5 and 6 here.
   - Read: Design's table; Credential Manager's "Sign in with Google" guide (`GetGoogleIdOption`, `setNonce`,
     `setServerClientId` = the Web client id, `setFilterByAuthorizedAccounts(false)` on the first run).
   - Files:
     - `android/feature/signin` (new module, Compose): the screen with the v1 words above, Google's button, the terms
       line and the "Signing in…" slot, CANCELED silent, REFUSED and UNREACHABLE as one line each. "Sign in as dev"
       shows only in a Debug build given the key;
     - `android/app` (`StartRequest.device` from `Build.MODEL`, `.identity` from `BuildConfig`; the root from
       `ObserveSession`);
     - `FinishSignIn` with the credential's ID token and its `givenName`;
     - `android/gradle/libs.versions.toml` and `android/gradle/verification-metadata.xml` for `androidx.credentials`,
       `credentials-play-services-auth` and `googleid`. The security engineer reads the regenerated metadata, as
       V3-11's notes ask (the ticket names them); the licence check also runs;
     - `mise.toml` for the client id variables, and the Terms and Privacy URLs (empty, which hides the line, until
       first-run names them).
   - Done:
     - if a real Google token is taken (only after O-18), its `aud` is recorded in the commit body (the O-18 line),
       read from the token's claims only, never logged;
     - Roborazzi boards of each state;
     - a Robolectric test that a CANCELED answer leaves the screen unchanged;
     - on the emulator, against `dev:server` with the dev button, a fresh install reaches the next screen;
     - `mise run check`, and the art director's pass.
   - Must not change: the manifest's backup rules, or `app-lifecycle`'s adaptor ordering.
8. **The core: the web sign-in flow** (V2-224). core-engineer, Opus, risk high. It adds an outbound host and a
   boundary and touches custody, and gets the security engineer's review. It needs slice 5.
   - First commit, alone (the ruling): RFC §8.3's "Identity providers → core" row and `core/session/oidc` in
     `lint.yml`'s `boundaries`. Then the flow; RFC §5.7's provider hosts and T1's line land with it.
   - Read first, and record in the commit body what each says:
     - Google's OpenID Connect guide for installed apps: an iOS client exchanges the code with PKCE and no secret, and
       the `id_token` carries the `nonce` sent in the authorization request.
     - If either is false, stop and write it under What is wrong.
   - Files:
     - `core/session/web.go`: the authorization URL (`response_type=code`, scopes `openid profile`, PKCE S256,
       `nonce` = the digest, `state`);
     - `FinishSignIn(callback_url)` checks `state`; `core/session/oidc` posts the code and verifier to Google's token
       endpoint and reads `id_token` and its `given_name`. The answer is bounded, with no redirect followed and its
       deadline set as `core/sync/client.go` sets them.
   - Done:
     - tests with a stub token endpoint: a passed exchange signs in; a wrong `state` is REFUSED, and so is an answer
       over its bound;
     - no log line holds the code, the verifier or the token (`shared/harness/sink`);
     - `mise run check`.
   - Must not change: `core/sync`'s client rules (no redirect, bounded answers), or the native path.
9. **iOS: Sign In with Google, and the root that follows the session** (V3-02, rewritten). ios-engineer, Sonnet. It
   needs `app-lifecycle` slice 1 (V3-01) and slices 6 and 8 here.
   - Files:
     - `ios/Packages/Features/SignIn` (the screen, as slice 7's, with the dev button);
     - `ios/Packages/Platform` (`WebSignIn`: `ASWebAuthenticationSession`, `prefersEphemeralWebBrowserSession =
       false`, so Safari's Google session leaves one account tap after the system alert);
     - `ios/project.yml` (the reversed client id URL scheme from mise's env);
     - `ios/App/TelephoneApp.swift` (the root from `ObserveSession`; `StartRequest.device` from `utsname`, or
       `SIMULATOR_MODEL_IDENTIFIER` on the Simulator).
   - Done:
     - snapshot boards of each state;
     - Swift Testing that the session's cancel maps to CANCELED;
     - on the Simulator against `dev:server`, a fresh install reaches the next screen with the dev button;
     - what a shared session and an ephemeral one each show up to Google's page, recorded for the Owner line (the
       full count needs O-18's ids, so it is slice 11's);
     - `mise run check`, and the art director's pass.
   - Must not change: no Google SDK, no `URLSession` in app code, and no server URL in Swift.
10. **Staging may offer Google beside the payment bypass** (V2-219). server-engineer with the security engineer, Opus,
    risk high (billing is a custody folder).
    - Read: proposal 0051, RFC §7.7's bypass line, BI-8, and `server/spaces/spaces.go:120`.
    - First, a schema commit deletes `RegisterChatsRequest.account_id`, reserving its number and name.
    - Failing test first: the bypass pays only for the Spaces of a dev sign-in or of a sign-in whose
      `(provider, subject)` digest is on staging's list (the ruling under "Staging cannot offer Google today").
    - Then lift `config.Load`'s refusal beside Apple and Google. Rewrite `fly.toml`'s comment, and apply proposal
      0051's words to RFC §7.7 and T10 with the security engineer. BI-8 and D8 wait on the Owner line.
    - Done: `server/flows` tests on one server with the bypass and a list show a listed Google user's Space paid, an
      unlisted Google user's Space unpaid, and a dev user's Space paid. `server/config` tests show the list loads beside
      Google ids, and is refused without the bypass, when malformed, or in production. `mise run check` passes.
    - Must not change: production's refusal of the bypass.
11. **Staging: Google from a fresh install** (V3-02's old Done when; not carded: O-18). ios-engineer, Sonnet. It needs
    O-18 and slices 7, 9 and 10.
    - Set `GOOGLE_CLIENT_IDS` in `server/fly.toml` and the ids in `mise.toml`, rewrite O-18's stale bypass note, then
      deploy by `mise run deploy:staging`.
    - Sign in with the lab account (`telephone-lab-google`) on a dedicated Play AVD of ours, `adb -s` always, and on
      iOS as the Owner line on the lab account on iOS rules.
    - Done: both reach the next screen against staging-v3. `DeviceService.List` shows each device once. The tap
      counts and times are in the commit body.
12. **iOS: Sign In with Apple** (from V4-10; not carded until O-6). ios-engineer, Sonnet. It needs O-6 and slice 9.
    - Files:
      - the entitlement in `ios/project.yml`;
      - `Platform`'s `AppleSignIn` over `ASAuthorizationAppleIDProvider`, with `nonce` = the digest and the
        `fullName` scope alone (nothing reads an email);
      - the credential's name passed into `FinishSignIn`;
      - the Apple button on the screen, per Apple's guidelines;
      - `APPLE_CLIENT_IDS` on staging.
    - Done: the owner's iPhone signs in with an Apple ID in one tap plus Face ID, and a first sign-in returns the given
      name. The art director passes it.
13. **Android: Sign In with Apple through Apple's web flow** (ID-1, from V4-10; not carded until O-6).
    core-engineer and android-engineer, Opus, risk high. It needs O-6, a Services ID, slices 7 and 8.
    - First, before any code, confirm in Apple's "Sign in with Apple JS" and REST docs and record in the commit body:
      the token endpoint needs a client secret signed with the developer's key; with no scopes Apple answers by
      redirect, not `form_post`; and `response_type` "code id_token" returns the ID token, with the nonce, in the
      redirect's fragment. If any is false, stop: the exchange comes back as a proposal and the `form_post` line to
      the chief architect, before any route.
    - Then (the ruling): no scopes and no endpoint. The core builds Apple's authorization URL and takes the ID token
      from the callback's fragment, calling no Apple endpoint; the fragment's decode goes through slice 8's boundary.
      Custom Tabs bring the redirect back to the app. About You asks for the name.
    - Done: the emulator signs in with an Apple ID against staging.
14. **The Outcome's evidence.** ftue-growth-specialist, with the device-lab engineer. It runs after slices 11, 12, 13
    and 18 (the owner ruled the feature stays open until Apple ships on iOS). Run each Outcome line on both
    platforms, record the numbers, get the art director's pass, and close the feature on it.
16. **Android: whether Block Store survives a reinstall** (V2-220). android-engineer with the security engineer,
    Sonnet. Needs nothing.
    - A throwaway one-activity app outside the repo stores a random value with `setShouldBackupToCloud(false)`; it
      is uninstalled, reinstalled with the same signer (then another), and reads it back. With Android Backup on and
      the lab account signed in, on a dedicated Google Play image AVD of ours; the Pixel confirms only if free, with
      no account of ours. `adb -s` always.
    - With the security engineer: where Block Store keeps it, who can read it, and whether a session token may live
      there (T1).
    - Done: the result written under the Block Store line of What is wrong, as the commit, with its Evidence.
    - Must not change: anything in the repo but that line.
17. **Our server's `SignIn` answers the user id** (V2-404). server-engineer with the contracts engineer, risk high
    (an identifier in the sign-in's answer). Needs nothing.
    - Commit 1: `SignInResponse.user_id` (IDENTIFIER, as `GetState`'s), `mise run gen`. Commit 2:
      `server/identity/sign_in.go` answers the id its one write found or created, encoded as `GetState` answers it.
    - Done: in `server/flows/signin`, two sign-ins by one subject answer one id, equal to `GetState`'s; another
      subject answers another. `mise run check`.
    - Must not change: `SignIn`'s checks, refusals and one write, the gate, or any core code.
18. **A different account's sign-in erases the phone first** (not carded: it waits on the chief architect's
    `data_owner` line). core-engineer, Opus, risk high (an erase). Needs slices 17 (V2-404) and 19 (V2-405, whose
    explicit-token `SignOut` it uses), `account-erasure`'s V2-407 (`account.ErasePhoneData`, which `core/core.go`
    hands to `core/session` as a function value), and `memories`' V2-345 (the `forget` queue this slice keeps). The
    `memories` owner reviews the change to `forgetSession`.
    - Recipe: `add-test`, failing flow test first, in `core/flows/signin/`.
    - Files: a `core/store` migration adding `data_owner` (one row, the user id, STRICT) with RFC §5.4's line in the
      same commit; its queries; and
      `core/session/finish.go` as Design's "Whose data the phone holds" says: no row, write it; the same id, nothing;
      another id, the erase, then the row, then `StartSession`; a failed erase sends the new session's `SignOut` once
      and answers the failure, with no token written.
    - `account-erasure`'s slice 8 (V2-406) lists `data_owner` in the phone's group, deleted in the erase's last
      transaction; whichever of V2-406 and this slice lands second adds it there. After a deletion the next account
      to sign in claims an empty phone.
    - A session's end keeps `forget` (What is wrong, "A sign-out drops the deletes owed to the server"):
      `core/sync/session.go`'s `forgetSession` no longer deletes it, and V2-406's lists move it from the session's
      to the phone's, so `ErasePhoneData` deletes it. V2-345's bounded send before a sign-out stays.
    - No v3 install is in a person's hands before cutover (V5-01), so the migration seeds no row: an install signed in
      when it lands claims its data at its next sign-in.
    - Done, by flow tests against the strict stub server and the fake phone: with a linked account, sign out and in
      as the same account, and the chats and the login stay; a delete queued when the sign-out's bounded send was
      refused reaches `DeleteSource` on the same account's first pass after it signs back in; sign in as another, and
      the networks' tables and `forget` are empty, no `DeleteSource` is sent, no `networks/<name>.sqlite` stays, the
      fake phone's companion is gone, and the row names the new account; an erase that fails partway leaves no token
      and the old row, and the next sign-in erases; no log line holds the session token. `mise run check`.
    - Must not change: `SignOut`, what else `forgetSession` deletes (plans, windows, the held state, `edit`), the
      erase itself (`account-erasure`'s) beyond the table it gains, or slice 4's paths.
19. **A leftover token is deleted before the store opens, and signed out after `Start` answers** (V2-405).
    core-engineer, risk high (it deletes the token). Needs nothing. The `app-lifecycle` owner reviews `Start`, the
    `memories` owner Run.
    - `Start` reads and deletes a leftover token (then its provider) before `store.Open` on a new core.sqlite, and
      hands the copy, in memory only, to Run, which sends `SignOut` with it once, bounded, ignoring the answer, at the
      top of its loop. A send that Run's own end cuts off (`Background`) got no answer, so the next Run sends it again
      (built in V2-405; What is wrong, "a leftover sign-out cut off by Run's end is sent again"). A keychain that refuses the read or delete fails `Start` before core.sqlite exists.
      `endLeftoverSession` goes.
    - Done: the keychain is empty when `Start` answers, with the stub server holding every call; Run sends one
      `SignOut` with the old token; a sign-in made first keeps its token; an existing data directory keeps its token.
      `mise run check`.
    - Must not change: slice 4's refusal path, `endSession`'s order, or an existing core.sqlite's `Start`.
20. **The core sets the person's name, and `SIGNED_IN` carries it** (V2-444). contracts-engineer for the schema
    commit, then core-engineer, Sonnet. Needs `spaces-and-billing`'s slice 5 (V2-443: `AuthService.SetName`,
    `users.name` and `GetStateResponse.name` on the server).
    - Recipe: `add-core-service` for the new method on an existing service, and `add-test`, failing flow test first
      in `core/flows/signin/`.
    - Commit 1, the contracts engineer, alone: `schema/core/v1/session.proto` gains `SetName(SetNameRequest)`,
      `name` (1 to 64 characters, IDENTIFIER, as `users.name` is) answering OK, REFUSED or UNREACHABLE as
      `FinishSignIn`'s failures read, and `SessionState.SignedIn.name` (IDENTIFIER); RFC §5.5's Session row names
      `SetName`; `mise run gen`.
    - Then:
      - `core/sync/client.go`: `AuthService.SetName` on `Client`;
      - `core/session/set_name.go`: calls it, and on OK reads `GetState` again (`Sync.RefreshState`, past its max-age)
        before answering, so the stream shows the new name;
      - `core/session/observe.go`: `SIGNED_IN` carries `store.ReadHeldState`'s `name`, "" until a state names one;
        the stream also wakes on a write of the held state, not only on `WatchSession`.
    - Done: flow tests against the strict stub server: `SetName` sends the name and the stream's `SIGNED_IN` then
      carries it; a state another phone's `SetName` changed shows on the next pass; a refused `SetName` leaves the
      stream as it was and answers REFUSED; a sign-out reads `SIGNED_OUT`, and a sign-in reads "" until its first
      `GetState`. `mise run check`.
    - Must not change: the server, `FinishSignIn`'s given name (a prefill, CONTENT), `forgetSession`, or what
      `ObserveSession` answers for `NO_SERVER` and `SIGNED_OUT`.
    - Then `settings-and-devices` cards the Settings header after it, and `first-run`'s About You (its slice 12)
      calls `SetName`.
