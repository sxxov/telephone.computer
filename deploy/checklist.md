# Deploy checklist

Use this list to deploy telephone.computer, to staging or production, and to put the apps on phones. Most of it is one command, `npm run deploy`. That command checks this Mac and asks for every name and key, explaining how to get each one. It then deploys the backend and builds the apps. This list covers what the command cannot do for you: accounts, payments, decisions and the phone side. Each step says who does it.

- **You**: the owner. Only you can do it: an account, a payment, a decision or a tap on your phone.
- **CLI**: `npm run deploy` does it, or walks you through it.

The manual runbook behind the CLI is [README.md](README.md), with [staging/README.md](staging/README.md), [turso.md](turso.md) and [stores.md](stores.md). Keys are listed in the [secrets manifest](../scripts/secrets-manifest/index.ts).

## A. Before the first deploy (once)

### A1. Decide (you)

- [x] **Production spending.** Approved (C141, [decisions.md](../docs/requirements/decisions.md)): production may be provisioned and money spent within the estimate below. The CLI asks no spending phrase; the plan it shows before anything is created still needs your go-ahead.
- [ ] **Licensing review, before anyone else gets the app.** The connectors are mautrix code under AGPL and MPL. The review in [connector-licensing.md](../docs/requirements/connector-licensing.md) (L03 to L06) must be done before any tester, TestFlight group, Play track or store gets a build.
  - Builds for your own devices are fine without it.
  - The CLI asks you to type `licensing review done` before it uploads anything.
- [x] **Region.** Fly `nrt` (Tokyo) for staging and production, beside the Turso groups in `aws-ap-northeast-1` (C141). An app already running in another region is moved by the deploy. See [turso.md](turso.md), "Region and latency".
- [ ] **Turso organization and groups.** One Turso organization, `telephone-computer`, with a group per environment: `staging` (made) and `production` (make it before the first production deploy, or let the CLI's group question walk you through it). If you move an environment to another organization or group, the CLI removes the credentials saved for the old one and asks for a new group token.
- [ ] **Addresses.** Keep `<app>.fly.dev`, or use your own domain.
  - Pick once: moving the API to another address later signs every user out.

**Monthly cost, at minimal scale.** Read again before spending; prices change. The detail is in [README.md](README.md).

| Item | Cost |
| --- | --- |
| Fly | about US$19–21 a month |
| Turso | free plan, or US$4.99 |
| OpenAI | by use: about US$0.05 per 1,000 messages imported |
| Apple Developer Program | US$99 a year, only on the paid route |
| Google Play developer account | US$25 once, only to publish on Play |

### A2. Accounts (you)

Create or check each account. The CLI explains each key when it asks for it.

| Account | Needed for | Cost | Where |
| --- | --- | --- | --- |
| Fly.io, with a payment method | the API, relay and worker machines | as above | <https://fly.io/app/sign-up> |
| Turso | the control and relay databases, and one database per user | free or US$4.99 | <https://app.turso.tech> |
| OpenAI Platform, with billing | memories and suggestions (`gpt-6-luna`, embeddings) | by use | <https://platform.openai.com> |
| Google Cloud / Firebase project | Android push (FCM) and Sign in with Google | free | <https://console.firebase.google.com> |
| Apple Account: free, or the Apple Developer Program | installing on an iPhone (see parts C and D) | free or US$99 a year | <https://developer.apple.com/programs/> |
| Google Play Console (optional) | publishing on Google Play | US$25 once | <https://play.google.com/console> |
| Resend and a domain you own (optional) | invite emails | free tier | <https://resend.com> |
| Sentry (already set up) | scrubbed error reports | free tier (C111) | <https://sentry.io> |

### A3. This Mac (you; the CLI checks)

Step 2 of the CLI lists anything missing, with the command that installs it.

- [ ] macOS with [Homebrew](https://brew.sh).
- [ ] `brew install flyctl tursodatabase/tap/turso cocoapods`
- [ ] Xcode 26 or later, from the App Store. Open it once, then run `sudo xcode-select -s /Applications/Xcode.app`.
- [ ] Android Studio, with its SDK and, in SDK Manager > SDK Tools, NDK (Side by side) 27.1.12297006.
- [ ] Go 1.27.1 from <https://go.dev/dl/>, then `go install golang.org/x/mobile/cmd/gomobile@latest && gomobile init`.
  - The connectors are pinned to that Go version, and build from the module cache that a first `bun install` and an earlier build filled.
- [ ] About 8 GiB of free disk for an iOS build and 7 GiB for an Android build.
- [ ] `bun install` in this folder.

### A4. Logins (you)

- [ ] Run `fly auth login` and `turso auth login` in a Terminal tab. Each opens a browser.
- [ ] If you have several Turso organizations, run `turso org switch <slug>` for the one to use. The CLI shows the slug.
- [ ] The CLI checks both logins and never logs in for you.

## B. Deploy: `npm run deploy` (you run it; the CLI does the rest)

- [ ] **Commit first.** The backend is built from the last commit, and the apps from this folder; the CLI warns when they differ.
- [ ] **Optional: rehearse.** `npm run deploy -- --dry-run` asks everything and saves your answers, but creates and builds nothing. It prints every command it would run.
- [ ] **Run it.** `npm run deploy`, or `npm run deploy -- --env production`. To run it with nobody at the keyboard, see "Run without questions" below.
  - Enter takes the default shown in `[brackets]` or marked `(default)`.
  - Answers are saved in `.secrets/<environment>/`, owner-only and never in Git, so the next run only asks you to confirm.
- [ ] **Moving an existing environment** (to another region, or to another Turso organization or group): answer the region and Turso questions with the new values.
  - A new Turso organization or group: the CLI removes the group token and the database credentials saved for the old one, asks for a new group token in step 5 and makes the control and relay databases in the new group. Nothing is copied from the old group: the new control database starts empty, so users sign in again and get new tenant databases.
  - A new region: the backend step starts the same number of machines there, waits until they pass their checks, then destroys the ones outside the region. Rerunning after an interruption carries on.

What each step asks, and what to have open:

| Step | What happens | Have ready |
| --- | --- | --- |
| 1. What to build | iOS: free account (SideStore), paid account, or none. Android: APK, AAB or both. Who the builds are for. Invite emails. Store billing. | your choices from A1 |
| 2. Tools | checks this Mac (A3) | |
| 3. Logins | checks `fly` and `turso` (A4) | |
| 4. Cloud names | Fly organization and region (`nrt`); Turso organization and group (`staging` or `production`); the three app names and two database names, defaulting to `telephone-computer-*` for production and `telephone-computer-staging-*` for staging; your own domains | your domain, if you use one |
| 5. Keys | each key in turn, with numbered steps for getting it, then a check of its form and, where it is free, a live check (OpenAI, Turso, Resend). A saved key shows only its last characters; Enter keeps it, or you replace it. | the consoles in the table below |
| 6. The plan | the licensing gate, then the whole plan to confirm | |
| 7. Backend | relay, worker image, then API, on Fly and Turso, with health checks. Every step skips what already exists, so a rerun is safe. | |
| 8. Apps | Android upload key and build; iOS build; AirDrop for SideStore; what to do next | your phones |

The keys step 5 asks for:

| Key | When | Where you get it |
| --- | --- | --- |
| OpenAI API key | always | platform.openai.com > a project per environment > API keys |
| OpenAI worker key (restricted) | always; staging may reuse the API key (C133) | same project: a key with Restricted permissions (Model capabilities: Write); limit the project's models to `gpt-6-luna` and `text-embedding-3-small` |
| Monthly OpenAI limit | production, optional | set it in the OpenAI project's settings (Limits); the app keeps no record of it, retries a refused job about every 30 s, and works again soon after the limit is raised (C141, C143) |
| Turso Platform API token | always | app.turso.tech > Settings > API Tokens: scoped to the group, with `db:create`, `db:delete`, `db:configure`, `db:mint-token`, `db:rotate-creds` and `read` |
| Google OAuth web client id | always | console.cloud.google.com > Google Auth Platform > Clients > Web application |
| Google OAuth iOS client id | when iOS is built | the same page > iOS, bundle ID `computer.telephone.messenger` |
| Firebase service account (JSON file) | always | Firebase > Project settings > Service accounts > Generate new private key |
| google-services.json | when Android is built | Firebase > Project settings > Your apps > Android `computer.telephone.messenger` |
| Apple Team ID, App Store Connect API key (.p8), key id, issuer id | paid iOS only | developer.apple.com > Membership; App Store Connect > Users and Access > Integrations > Team Keys (Admin) |
| APNs key (.p8) and key id | paid iOS, optional | developer.apple.com > Keys > Apple Push Notifications service |
| Resend key, From line, reply-to | invite emails | resend.com > Domains (verify), then API Keys (Sending access) |
| In-App Purchase key; Play service account; Pub/Sub push account | store billing | [stores.md](stores.md), sections 2.9, 3.4 and 3.5 |
| Sentry DSN, store page links, enterprise contact | optional | already filled from `.env.example` / later |

The CLI makes these itself, so you never handle them: `AUTH_SECRET`, `JOB_CAPABILITY_SECRET`, the push key pair, the database URLs and tokens, the worker image digest, the Fly Machines token and the Android upload key.

### Run without questions (agents, scripts, the Claude Code `!` box)

When standard input is not a terminal, `npm run deploy` never waits for a keystroke: it answers from flags, or it stops at once and names the question and the flag that answers it. `npm run deploy -- --help` lists every flag, grouped by step.

- **A flag answers its question.** The flag reads like the question: `--ios free|paid|skip`, `--android apk|aab|both|skip`, `--audience own|others`, `--invite-emails` or `--no-invite-emails`, `--store-billing` or `--no-store-billing`, `--store-slots <1-5>`, `--fly-org`, `--region`, `--turso-org`, `--turso-group`, `--api-app`, `--relay-app`, `--workers-app`, `--control-db`, `--relay-db`, `--api-domain` and `--relay-domain` (or `--fly-dev`), `--go-ahead`, `--deploy-backend`, `--airdrop`. A value is checked exactly as the prompt checks a typed answer, and a bad one stops the run (exit code 2) before anything is asked or saved. The log prints each answer taken and where it came from, so it reads like the conversation.
- **`--yes` takes the rest.** Each question no flag answers takes its default or saved answer (what Enter does), and the go-aheads ("Go ahead?", "Deploy the backend now?", "keep the saved key?") say yes. It never says yes to a question whose default is no (making a new Turso group, "this existing app is mine", "Set it up now?"), and it never types the licensing phrase: only `--licensing-review-done` does, and without it builds stay on this Mac.
- **Keys never go on the command line** (they would show in `ps` and in your shell history). A key comes from `.secrets/<env>/`, from an environment variable with the key's own name, or from `--keys-from <dotenv file>` (for example `.env`). Only the keys step 5 asks for are read from the file, never derived ones (database URLs and tokens, `AUTH_SECRET`, the Fly token). A file or environment value fills a missing key, or the group token the Turso move removed; it replaces a saved key only with `--replace-keys KEY,KEY`. The same form checks and free live checks run, and the log prints key names and last characters only. A required key that is still missing stops the run (exit code 3) with the list of keys, and nothing is prompted for.
- **Where only you can act, it stops** (exit code 3) after printing what to do: a missing tool, a `fly auth login` or `turso auth login`, a Turso group you have to create (`--turso-group` names one the account does not list), an app that already exists in your Fly account (`--existing-apps` says it is this environment's, so a rerun needs it). Do the step, then run the same command again: every step skips what is done.
- **Exit codes:** 0 done, 1 stopped by a failure or by "no" to the plan, 2 a flag cannot be used, 3 the run needs an answer, a key or you.

Staging with no app builds, on your own devices, from the keys in `.env` and the answers saved in `.secrets/staging/`:

```
npm run deploy -- --env staging --yes --ios skip --android skip --no-invite-emails --no-store-billing --region nrt --turso-org telephone-computer --turso-group staging --fly-dev --keys-from .env
```

Add `--dry-run` to rehearse it, `--fly-org <slug>` if the account has several Fly organizations (`--yes` takes the first), `--existing-apps` on a rerun once the apps exist, and `--no-airdrop` when builds include a SideStore zip and nobody is at the Mac.

## C. iPhone with a free Apple account (SideStore)

The default, while the Apple Developer Program waits for publication (C112). It is only for your own devices.

### C1. What a free account loses

| Feature | With a free account | Why |
| --- | --- | --- |
| Push notifications (APNs) | **none** | Apple gives the push capability only to paid accounts. The iOS app does not register for push yet (it waits for plan064 M0b/M4c), so nothing changes today, but this route can never have iOS push. |
| Sign in with Apple | **left out** of the build | Only paid accounts can sign the entitlement. The build passes `EXPO_PUBLIC_APPLE_SIGN_IN=0`, which removes the entitlement and the button, so the iPhone signs in with Google. |
| In-app purchase | **none** | The stores cannot sell to a sideloaded app. Spaces use pilot grants (part F). |
| Time Sensitive and Communication notifications, Associated Domains (universal links), iCloud, App Attest | none | Apple's free column; the app does not use them yet |
| Push-updated Live Activities, Notification Service Extension | none | they need push. The pairing code Live Activity still works, because the app updates it itself. |
| App Groups, Keychain, Background modes, Data protection | **work** | available to free accounts; SideStore renames app groups to `group.….<team id>` |
| Lifetime | **7 days** | SideStore re-signs in the background over Wi-Fi with LocalDevVPN on. An expired app will not open until it is refreshed, and its data stays. |
| Limits | 3 sideloaded apps per iPhone (SideStore counts as one); 10 new App IDs a week (this app and its widget take 2); 3 devices | Apple's free account limits |
| Bundle ID | becomes `computer.telephone.messenger.<team id>` | SideStore's default. Keep it: if a free team registers `computer.telephone.messenger` itself, Apple cannot hand that ID to your paid team later. |

Sources and the open questions are in [the research note](../docs/research/2026-10-23T04-06-32.free-apple-account-sidestore.md).

### C2. Set up SideStore on the iPhone (you, once)

- [ ] Use an Apple Account you do not mind locking. SideStore's docs recommend a separate one, because Apple has locked accounts used for sideloading before.
- [ ] On the iPhone, install **LocalDevVPN** from the App Store. Check first that it is listed in the Malaysian App Store.
- [ ] On the Mac, download **iloader** from <https://iloader.app>. Connect the iPhone by USB and trust the computer.
- [ ] In iloader:
  1. Sign in with that Apple Account.
  2. Pick the iPhone.
  3. Choose **Install SideStore (Stable)**.
  4. Choose **Manage Pairing File > Place** next to SideStore.
- [ ] On the iPhone:
  1. Settings > General > VPN & Device Management: trust the developer.
  2. Settings > Privacy & Security > **Developer Mode**: on, restart, and confirm.
  3. Connect LocalDevVPN.
  4. Open SideStore and sign in with the same Apple Account.
  5. In My Apps, tap the **7 DAYS** counter to refresh SideStore itself before installing anything.

SideStore's own guide is at <https://docs.sidestore.io/docs/installation/install>.

### C3. Install a build (you, each time)

1. Run `npm run deploy`. At step 1 pick **Free Apple account**.
   - The CLI builds the app unsigned, signs it ad hoc and packs `telephone-computer-<environment>-<version>-<build>-sidestore.ipa` into a `.zip` in `.build/deploy/<environment>/`.
   - It then asks to open **AirDrop**.
2. In the AirDrop window, pick your iPhone.
   - On the same Apple Account it is accepted without asking.
   - If AirDrop is off or fails, the CLI says so. Right-click the `.zip` in Finder > Share > AirDrop.
3. On the iPhone, open **Files** (Recents, or On My iPhone > Downloads) and tap the `.zip`. A folder with the `.ipa` appears.
4. In SideStore, with LocalDevVPN connected:
   1. Go to **My Apps > +** and pick the `.ipa`.
   2. When it asks about app extensions, choose **Keep App Extensions (Register App ID for Each Extension)**.
   3. Do not use Customize App ID.
5. Installing over an earlier build keeps the app's data.

### C4. Keep it alive (you, weekly)

- [ ] Leave LocalDevVPN connected on Wi-Fi now and then, so SideStore refreshes in the background.
- [ ] Watch the days left in SideStore's My Apps.
- [ ] If SideStore itself expires, it cannot refresh anything. Run iloader on the Mac again (C2).
- [ ] After an iOS update or a reset, place the pairing file again with iloader.

### C5. First-install checks (you, once; record the result)

These were not verifiable without a device. The research note lists them as U1 to U9.

- [ ] SideStore installs the ad-hoc-signed `.ipa`.
- [ ] Sign in with Google works under the renamed bundle ID.
  - If Google refuses, make a second iOS OAuth client for `computer.telephone.messenger.<team id>` and tell the session that runs the deploy.
  - Also make sure App Check is not enforced for that client.
- [ ] The session survives a force-quit and a SideStore refresh (keychain).
- [ ] The WhatsApp pairing code shows as a Live Activity.
- [ ] No Sign in with Apple button appears.

## D. iPhone with the Apple Developer Program (paid)

Use this route for TestFlight, the App Store, Sign in with Apple and, later, iOS push.

- [ ] Enrol at <https://developer.apple.com/programs/> (US$99 a year; approval can take days). Note the **Team ID**.
- [ ] App Store Connect > Users and Access > Integrations > App Store Connect API > **Team Keys**:
  - Generate a key with **Admin** access, and download the `.p8`; Apple allows one download.
  - The CLI asks for the file, its key id and the issuer id.
  - Xcode then makes the certificate, App ID and profiles itself, with Sign in with Apple, and needs no Apple ID sign-in.
- [ ] Create the app record (App Store Connect > Apps > New App, bundle ID `computer.telephone.messenger`) before the first upload ([stores.md](stores.md) section 2.4).
- [ ] Run `npm run deploy` and pick **Apple Developer Program**.
  - For testers, answer the licensing gate and choose upload. The build appears in TestFlight after Apple processes it, about 15 minutes.
  - For yourself, keep the `.ipa`, or use TestFlight internal testing.
- [ ] Optional now: the APNs key, so the relay is ready when iOS push lands (plan064 M0b/M4c).
- [ ] Store billing and server notifications: [stores.md](stores.md) section 2.

## E. Android

- [ ] **Upload key.** On the first Android build the CLI makes `.secrets/<environment>/android-upload.jks`, with its password in `signing.env`.
  - **Back both up in your password manager.** Without them Google Play refuses your updates until an upload key reset, which takes days.
  - If you already have an upload key, choose that option instead.
- [ ] **Sign in with Google on Android.** The CLI prints the upload key's SHA-1. In Google Cloud > Google Auth Platform > Clients:
  1. Create an **Android** client for `computer.telephone.messenger` with that SHA-1.
  2. For Play installs, create a second one with the **App signing key** SHA-1 from Play Console > Test and release > App integrity.
- [ ] **Install on your phone.** Copy the `.apk` to the phone and open it, or with USB debugging, run `adb install -r <the .apk>`.
  - Staging and production use the same package name but different keys. To switch between them, uninstall the other build first.
- [ ] **Google Play** (after the licensing review):
  1. Play Console > Create app.
  2. Under Test and release, open Internal testing > Create new release and upload the `.aab`.
  - The first upload is manual, and turns on Play App Signing. Then do the store listing, content rating and data safety forms, and roll out.
  - Billing setup is in [stores.md](stores.md) section 3.
- [ ] Android 13 and later asks for notification permission on first use; allow it, or push is silent.

## F. After each deploy: check it works

The CLI already checks:
- each app's machines are started and healthy in the region;
- `/health` answers from outside Fly;
- the relay registration round trip works.

Then:

- [ ] `fly logs --app <api app>` shows `db.migration_succeeded` from the release command.
- [ ] Sign in from the app. `turso db list --group <group>` then shows a `t-<id>` database for you.
- [ ] Without store billing, give yourself Spaces with a pilot grant: `bun --no-env-file scripts/grant-pilot.ts --remote-env .secrets/<environment>/api.env --email <your Google address>`.
- [ ] Link WhatsApp and import a chat. Then:
  - `fly machine list --app <workers app>` shows one machine start for the job and then stop;
  - memories appear;
  - its logs hold no message content.
- [ ] Android push: a new WhatsApp message notifies the phone.
- [ ] Sentry shows the environment's events, scrubbed.
- [ ] Record each check in the ledger with its evidence type (staging, production or physical device). One type never stands in for another.
- [ ] Production: in the Fly dashboard's billing page, watch the cost against the estimate in the first week. Also watch Turso's usage page: the free plan's row reads.

## G. Later

- **A new version:** commit, then run `npm run deploy` again. Press Enter through the saved answers. Every build gets a higher build number (minutes since 2026), so the stores accept it.
- **Replace a key:** at its question in step 5, choose "No, I will give a new one". Rotation notes are in [README.md](README.md) section 14.
- **Roll back:** [README.md](README.md) section 15. Staging can be redeployed with `bun --no-env-file scripts/deploy-staging.ts --org <org> --commit <older>`.
- **Stop spending, keep the data:** `fly scale count 0 --app <app> --yes` for the API and the relay.
- **Tear down:** [README.md](README.md) section 16. Deleting the databases deletes users' memories, so you decide.
- **Raise the minimum app version:** `MIN_APP_VERSION` in `deploy/fly/api.fly.toml`. Never set it above the app's own version, or every app is told to upgrade; a test checks this.

## H. Not verified until the first real run

None of these could be run without your accounts and devices. Check each once, and tell the session that runs the deploy what you saw.

- [ ] Every item in [README.md](README.md), "Not verified".
- [ ] Gradle signs with the upload key through its environment. The CLI stops if the built file has another certificate, so a wrong build is never handed out.
- [ ] `xcodebuild` automatic signing with the App Store Connect key, including the CocoaPods targets (paid route).
- [ ] The AirDrop window opens from Terminal: `scripts/deploy/apps/airdrop.swift`.
- [ ] `fly certs setup` prints the DNS records, own domains only.
- [ ] Part C5.
