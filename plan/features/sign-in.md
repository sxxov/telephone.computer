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
- **iOS.** On the Simulator and on the owner's iPhone (V1-23's build), Continue with Google reaches the next first-run
  screen. The count runs from the first tap to the signed-in screen, the system's "wants to use google.com" alert
  included. After O-6, Continue with Apple does the same in one tap plus Face ID.
- **Android.** On the Pixel and on `telephone-wa-primary`, Continue with Google signs in from the Credential Manager
  sheet in one tap.
- **Back out.** A cancel at the alert, the sheet or the web page puts the app back on the same screen. Nothing shows,
  and no device row is added on the server.
- **Fail.** Run the app with the network off. It says it cannot reach us, and a tap after the network returns signs
  in.
- **Reinstall.** Delete the app and install it again, on both platforms. It asks to sign in.
  - On iOS, where the old token survives, `DeviceService.List` from the new session shows one device for that phone,
    once the leftover sign-out reached the server.
  - On Android, the same holds if Block Store keeps the token across a reinstall (slice 16). If it does not, the old
    row stays listed until it is revoked by hand, and whether the list may show it is the owner's (What is wrong).
- **Revoke.** Revoke the device from another phone's session. Within one sync pass, the revoked phone shows sign-in.
- **Sign out, then in.** With WhatsApp linked, sign out and sign in with the same account: the chats are there. Sign
  out and sign in with another account: no chat and no linked WhatsApp, and WhatsApp's Linked Devices on the primary
  phone no longer lists this one.
- **The art director passed** the sign-in screen on both platforms, light and dark.

Who signs in with which real Google account is an Owner line under What is wrong. Until O-18 lands, the evidence
runs against `mise run dev:server` with the dev provider (slice 6). That counts toward each slice, never toward this
Outcome.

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
  3. keeps the digest of a verified email for invites (SP-5);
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

**Core (half built, no door).**
- `core/sync/session.go`:
  - `StartSession(token)` and `CloseSession` forget every window, every plan and the held server state through
    `store.Erase`, then write or delete the token in the host's keychain (V4-06 (d), `c44cded2b`).
  - Nothing outside tests calls either.
- `core/sync/client.go`:
  - `authorizeSession` reads the token from the host on every call. Missing fails the call with `ErrSignedOut`, and the
    pass then forgets the session's rows.
  - The client holds only `ChatService` and `StateService`, with no `AuthService`.
- `core/sync/upload.go:95` and `run.go:35`: when our server answers `Unauthenticated` (a revoked or unknown session),
  the call fails like a network error. The token stays, and Run retries every `uploadBackoffMin` for good.
- Sync exists only when `StartRequest.server_url` is set (`core/lifecycle/lifecycle.go:156`).
- `schema/core/v1` has no sign-in call, no sign-out call and no session state. RFC §5.5's table has no such family.
- The host (`host.proto`) has the keychain and `TimeZone`. Nothing gives the core the device's model.

**Apps (nothing).**
- `ios/App/TelephoneApp.swift` and Android's `MainActivity` show `ChatsScreen()`.
- `app-lifecycle`'s slices 1 and 4 add the core, the host (keychain, Keystore) and a root view gated on `Start`.
- No provider SDK, URL scheme, entitlement or sign-in screen exists on either platform.
- v1's screen (`packages/client/messenger/src/ui/patterns/SignInProviders.tsx`, frozen) has the approved words:
  - "By continuing you agree to the Terms of Service and Privacy Policy." (both pages as links);
  - "Signing in…", drawn in the terms line's place so the buttons never move (C146).

**The design this file commits to.**
- **The core runs the sign-in, and the apps draw it and hand over what the platform returns.**
  - The nonce's digest is `digest.Sum` (domain-separated SHA-256 over canonical JSON). `tools/lint/reimpl` keeps that
    in Go. So the core makes the nonce and gives the app only the value the provider must embed.
  - Then the core takes the provider's answer, calls `SignIn` and starts the session. No app code knows the nonce, the
    session token or the server.
- **A new core service, `SessionService`** (`schema/core/v1/session.proto`, package `core/session`):
  - `ObserveSession` streams one state: `NO_SERVER` (no `server_url`), `SIGNED_OUT` or `SIGNED_IN`. `SIGNED_IN` names
    the provider signed in with, which `settings-and-devices` shows ("Signed in with Google") and `account-erasure`
    re-confirms with. The core keeps it beside the token in the host's keychain (`SECRET_SESSION_PROVIDER`), written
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
    only the account's queue and held server state, so the same account signing back in finds its chats.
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
- **The dev provider must not ship in a staging build** (V3-02's Notes asked for it). A build that holds staging's
  `DEV_SIGN_IN_KEY` can sign in as any dev account there. That includes a build on the owner's iPhone, which is how
  far V1-23's build travels. Redesign: local dev only (Design, slice 6, V2-223). Staging is reached from the app with
  Google once O-18 lands. Deletes: staging's key in any binary.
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
- **The gate's refusal should say "signed out" in a typed detail** (a Chief architect line, ruled).
  - RFC §7.9 gives errors a typed detail, but `RefuseSignedOut` carries only a code and fixed text, so the core cannot
    tell "your session is gone" from "this provider token failed" (`SignIn` and `DeleteAccount` answer
    `Unauthenticated` for the second).
  - Proposed: a `SignedOut` detail message in `schema/api`, set by `RefuseSignedOut`; the core ends the session on
    that detail alone, with no per-call exception.
  Ruled (chief architect, 2026-12-04): accepted. RFC §7.9 already gives every error a typed detail. The contracts engineer adds the `SignedOut` message in its own schema commit, the server engineer sets it in `RefuseSignedOut`, and the core ends the session on that detail alone, deleting its per-call exception. Slice 4 may go by the call until then.
  - Answered (owner, 2026-12-05): slice 15 (V2-217) lands the schema message and the server's detail, and slice 4
    waits on it, so the per-call exception is never written.
- **iOS keeps the keychain across uninstall.**
  - So a reinstalled app finds a live token. V3-02's "a fresh install signs in" then passes only on a Simulator that
    never had the app.
  - The old device row lingers on the server, ringing nobody.
  - Redesign: a new core.sqlite ends a leftover session (Design, slice 4, V2-221).
  - Kept the other way, a reinstall would skip one tap. It would also show a signed-in phone with no chats, and it
    would differ from Android. I chose consistency.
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
- **Owner, only if slice 16 finds Block Store does not survive a reinstall: may the device list show a reinstalled
  Android phone twice until one row is revoked by hand?** It is the same question as `settings-and-devices`'s Owner
  line on the device list, and one answer serves both. Meanwhile the hand revoke stands, and nothing is built for it.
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
- **Owner: who proves it with a real Google account?**
  - (a) The owner's own account, on the owner's iPhone during G4.
  - (b) A test Google account. It is free, but it is an account, so it is the owner's to create.
  - Meanwhile every slice proves itself on `dev:server`.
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
    - Sign-out: slice 5's `SignOut` (V2-222, done) already keeps the data, so nothing is built for it, and
      `settings-and-devices` may draw Sign out over it.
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
  holds the legal pages, and its Owner line asks for their text and address. Slices 7 and 9 take their URLs from the
  build's env, and they stay empty, hiding the line, until first-run names them.
- **Slices not carded yet, and what releases each.**
  - 11 (staging): O-18's ids and the Owner line on whose Google account proves it.
  - 12 and 13 (Apple): O-6, under the Owner line on "one tap".
  - 14 (the Outcome's evidence): slices 11 and 18, and `settings-and-devices`' Sign out row (the Proof's "Sign out,
    then in" line).
  - 18 (a different account's sign-in erases): the chief architect's `data_owner` line. Its needs are carded
    (V2-404, V2-405, V2-407).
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

## Slices

No recipe covers a sign-in screen or a provider flow yet (V3-07). Where a slice names none, the RFC section it cites
is the recipe, as AGENTS.md says. Core services follow `add-core-service`, and tests follow `add-test`, with the
failing test first. UI slices follow `add-snapshot-test` and end on the art director's pass. Every slice reads this
file's Design first. Each carded slice names its ticket; the ticket holds the full brief.

Slices 1 (the server signs a device in and out, V2-12, `75f4755a9`) and 2 (the phone forgets a session's queue before
its token changes, V4-06 (d), `c44cded2b`) shipped. The numbers stay, since other features cite them. Build order:
15, 3, 10, 16, 4, 5, 6, 8, 7, 9, with 17 and 19 beside them (neither waits on nor holds up those); then 18, 11, 12,
13 and 14 as they are released.

15. **The gate's refusal says signed out in a typed detail** (V2-217). server-engineer with the contracts engineer,
    risk high (the session gate).
    - Commit 1: `message SignedOut {}` in `schema/api/v1/auth.proto`, `mise run gen`. Commit 2: `RefuseSignedOut`
      adds it, one fresh error per refusal.
    - Done: in `server/flows/signin`, a revoked device's call carries exactly one `SignedOut`; a `SignIn` whose token
      fails carries none. `mise run check`.
    - Must not change: which calls are refused, the code and text, the gate's order, and the provider-token refusals.
3. **The schema: the core's `SessionService` and what `Start` gains** (V2-218). contracts-engineer, Sonnet.
   - Read: RFC §5.5 and §8.1; `schema/core/v1/account.proto` as the shape of a service with an observed stream;
     `schema/core/v1/host.proto`; `schema/api/v1/auth.proto`.
   - Files:
     - `schema/core/v1/session.proto`, new. It holds `ObserveSession` (`SIGNED_IN` names its provider),
       `BeginSignIn` with its purpose (SIGN_IN, CONFIRM_DELETION), `FinishSignIn` (the ID token and the credential's
       given name, the callback URL, or the cancel report) and `SignOut`, as Design words them.
     - `schema/core/v1/lifecycle.proto`: `StartRequest.device` (platform, model; NONE), `.identity` (client ids;
       NONE), `.dev_sign_in_key` (SECRET).
     - `schema/core/v1/host.proto`: `SECRET_SESSION_PROVIDER`.
     - RFC §5.5's Session row (the ruling), and `mise run gen` output.
   - Sensitivity: the ID token, the callback URL, the authorization URL, the nonce digest and the dev key are SECRET.
     The given name is CONTENT.
   - Done: generated Go, Swift and Kotlin have the service, and `mise run check:gen` and `mise run check` pass. It
     lands in its own commit.
   - Must not change: `schema/api` (the server's API is enough as it is), or any lifecycle call's behaviour.
4. **The core: our server's refusal of the session ends it, and so does a leftover token on a new install** (V2-221).
   core-engineer, risk high (it erases and deletes the token). Needs slice 15. The `memories` owner reviews the sync
   change, and the `app-lifecycle` owner the `Start` change.
   - The interceptor that attaches the token reads the `SignedOut` detail, and only that; it hands the end to Run,
     which calls `CloseSession` outside any pass's turn, and only if the refused session is still current. Run then
     idles signed out. `AuthService` joins `Client`.
   - `Start` notes whether core.sqlite existed before `store.Open` (an `os.Stat`; `Open` does not say). If it did not
     and the keychain holds a token, it sends `AuthService.SignOut` with that token once, bounded, ignoring the
     answer, then `CloseSession`.
   - Files: `core/sync/client.go`, `run.go`, `upload.go`, `state.go`, `core/lifecycle/lifecycle.go`, and their tests.
   - Done: failing tests first, then: a refusal with the detail ends the session (no token, no window or plan) and
     Run makes no further call; the code alone changes nothing; a late refusal of an old token leaves a new one; a
     fresh data directory signs a leftover token out, and an existing one keeps it. `mise run check`.
   - Must not change: how any other refusal is handled, `ErrSignedOut`'s meaning, or `endSession`'s order (forget,
     then change the token).
5. **The core: `SessionService` with native tokens** (V2-222). core-engineer, Opus, risk high (it writes the session
   token: custody). Needs slices 3 and 4.
   - Recipe: `add-core-service`, which covers the package, `core.New`, depguard and the RFC §5.2 row. The flow test
     goes in `core/flows/signin/`.
   - Files:
     - `core/session/session.go` (doc, `Service`, `New` over `life.LoadSync`);
     - `begin.go` (nonce: 32 random bytes, base64url; its digest through `digest.Sum(digest.SignInNonce, …)`);
     - `finish.go` (`SignIn` with `Start`'s `device`, then `StartSession` with the token and the provider; the given
       name as the app passed it from the credential, since the core decodes no provider data here);
     - `sign_out.go`;
     - `observe.go` (`NO_SERVER`, `SIGNED_OUT`, `SIGNED_IN` with its provider, from the keychain at subscribe and from
       each session change);
     - `core/sync/session.go` (the provider written before the token, deleted after it);
     - `core/core.go`, `.golangci.yml`, `core/lifecycle/lifecycle.go` (a `LoadSync` accessor).
   - Done, by `core/flows/signin` tests against the strict stub server:
     - the request carries the held nonce, and the provider was given its digest;
     - a passed `SignIn` puts the token and the provider in the fake keychain, and the stream goes `SIGNED_OUT` to
       `SIGNED_IN` naming that provider;
     - a refused `SignIn` leaves the keychain and the stream untouched and answers REFUSED;
     - an unreachable server answers UNREACHABLE;
     - a second `BeginSignIn` makes the first attempt's token fail;
     - `SignOut` answered Unavailable still ends the session;
     - no log line holds the sentinel token (`shared/harness/sink`).
     - `mise run check` passes.
   - Must not change: `core/sync/session.go`'s forget-then-token order, slice 4's refusal path, `schema/`, or the
     server. What `SignOut` forgets stays as `CloseSession`'s, which the owner's ruling keeps: a sign-out keeps the
     phone's data.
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
     - `core/session/web.go`: the authorization URL (`response_type=code`, scopes `openid email profile`, PKCE S256,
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
    - Read: RFC §7.7's bypass line, BI-8, and `server/spaces/spaces.go:120`.
    - Failing test first: the bypass pays only for the Spaces of a user whose `RegisterChats` carried an account id on
      a staging allowlist. The server keeps that the user may be bypassed, never the listed number.
    - Then lift `config.Load`'s refusal beside Apple and Google. Rewrite `fly.toml`'s comment and product.md's T10
      line with the security engineer.
    - Done: `server/flows` tests show an allowlisted user's Space paid and another user's Space unpaid on one server,
      and `mise run check` passes.
    - Must not change: production's refusal of the bypass.
11. **Staging: Google from a fresh install** (V3-02's old Done when; not carded: O-18 and the Owner line on whose
    account). ios-engineer, Sonnet. It needs O-18 and slices 7, 9 and 10.
    - Set `GOOGLE_CLIENT_IDS` in `server/fly.toml` and the ids in `mise.toml`, rewrite O-18's stale bypass note, then
      deploy by `mise run deploy:staging`.
    - Sign in on the Simulator and the emulator with the Owner line's account.
    - Done: both reach the next screen against staging-v3. `DeviceService.List` shows each device once. The tap
      counts and times are in the commit body.
12. **iOS: Sign In with Apple** (from V4-10; not carded until O-6). ios-engineer, Sonnet. It needs O-6 and slice 9.
    - Files:
      - the entitlement in `ios/project.yml`;
      - `Platform`'s `AppleSignIn` over `ASAuthorizationAppleIDProvider`, with `nonce` = the digest and the
        `fullName` and `email` scopes;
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
14. **The Outcome's evidence.** ftue-growth-specialist, with the device-lab engineer. It runs after slice 11 (and 12
    for (b)). Run each Outcome line on both platforms, record the numbers, get the art director's pass, and close the
    feature on it.
16. **Android: whether Block Store survives a reinstall** (V2-220). android-engineer with the security engineer,
    Sonnet. Needs nothing.
    - A throwaway one-activity app outside the repo stores a random value with `setShouldBackupToCloud(false)`; it
      is uninstalled, reinstalled with the same signer (then another), and reads it back. On a Google Play image AVD
      of ours and the Pixel, `adb -s` always.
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
    explicit-token `SignOut` it uses), and `account-erasure`'s V2-407 (`account.ErasePhoneData`, which `core/core.go`
    hands to `core/session` as a function value).
    - Recipe: `add-test`, failing flow test first, in `core/flows/signin/`.
    - Files: a `core/store` migration adding `data_owner` (one row, the user id, STRICT) with RFC §5.4's line in the
      same commit; its queries; and
      `core/session/finish.go` as Design's "Whose data the phone holds" says: no row, write it; the same id, nothing;
      another id, the erase, then the row, then `StartSession`; a failed erase sends the new session's `SignOut` once
      and answers the failure, with no token written.
    - `account-erasure`'s slice 8 (V2-406) lists `data_owner` in the phone's group, deleted in the erase's last
      transaction; whichever of V2-406 and this slice lands second adds it there. After a deletion the next account
      to sign in claims an empty phone.
    - Done, by flow tests against the strict stub server and the fake phone: with a linked account, sign out and in
      as the same account, and the chats and the login stay; sign in as another, and the networks' tables are empty,
      no `networks/<name>.sqlite` stays, the fake phone's companion is gone, and the row names the new account; an
      erase that fails partway leaves no token and the old row, and the next sign-in erases; no log line holds the
      session token. `mise run check`.
    - Must not change: `SignOut`, `CloseSession`'s forget, the erase itself (`account-erasure`'s), or slice 4's paths.
19. **A leftover token is deleted before the store opens, and signed out after `Start` answers** (V2-405).
    core-engineer, risk high (it deletes the token). Needs nothing. The `app-lifecycle` owner reviews `Start`, the
    `memories` owner Run.
    - `Start` reads and deletes a leftover token (then its provider) before `store.Open` on a new core.sqlite, and
      hands the copy, in memory only, to Run, which sends `SignOut` with it once, bounded, ignoring the answer, at the
      top of its loop. A keychain that refuses the read or delete fails `Start` before core.sqlite exists.
      `endLeftoverSession` goes.
    - Done: the keychain is empty when `Start` answers, with the stub server holding every call; Run sends one
      `SignOut` with the old token; a sign-in made first keeps its token; an existing data directory keeps its token.
      `mise run check`.
    - Must not change: slice 4's refusal path, `endSession`'s order, or an existing core.sqlite's `Start`.
