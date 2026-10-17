# Store products and slots (C134)

What the owner creates in App Store Connect and the Play Console, the one API setting that maps those products to plans, and the runbook for doing it from Malaysia. The sections up to "How a change of plan reaches a Space" say what the products are; [the owner's runbook](#the-owners-runbook) after them says how to create them and wire staging.

## Plans

Each paid Space is one subscription with one plan:

| Plan | Seats (owner included) | AI-memorised messages a month | Support | Target price |
| --- | --- | --- | --- | --- |
| Personal | 1 | 50,000 | standard | US$20 a month |
| Team | 10 | 1,000,000 | priority | US$200 a month |
| Company | 100 | 5,000,000 | on-call | about US$1,000 a month (US$999.99 where a store caps it) |
| Enterprise | set per grant | set per grant | by contact | none: an operator grants it (`scripts/grant-pilot.ts --plan enterprise`, [section 7](#7-enterprise-grants-and-changes)) |

The seats and messages are in `packages/common/contracts/plans.ts`, which the server writes into the Space's entitlement. Prices are the stores': set them in the consoles, and the app shows each store's own localised price.

## Slots

A store account holds one active subscription per subscription group (Apple) or per subscription product (Google), so each paid Space takes a slot, `space1` to `space5` (`STORE_SLOTS_MAX`). A slot offers all three plans, so a plan change stays inside the Space's slot. The app buys in the lowest slot the account does not hold. A fifth Space is the most one store account pays for; larger accounts are Enterprise.

## What to create

For each slot N you want to offer (start with 1 and 2), in each store:

- **App Store:** one subscription group `space<N>` holding three monthly auto-renewable products, ranked Company above Team above Personal so a move up is an upgrade (immediate) and a move down is a downgrade (at renewal):
  - `space<N>.personal`
  - `space<N>.team`
  - `space<N>.company`
- **Google Play:** one subscription `space<N>` with three monthly base plans, with these ids:
  - `personal`
  - `team`
  - `company`

## The API setting

`STORE_PRODUCTS` (Fly secret, optional) is one line of JSON that lists the products the stores sell, each with the plan and slot it gives. Product ids are store settings, not secrets. The API refuses a purchase or a notification for a product that is not listed, and a store with no products is off. For two slots:

```json
{"app_store":{"space1.personal":["personal",1],"space1.team":["team",1],"space1.company":["company",1],"space2.personal":["personal",2],"space2.team":["team",2],"space2.company":["company",2]},"google_play":{"space1":{"personal":["personal",1],"team":["team",1],"company":["company",1]},"space2":{"personal":["personal",2],"team":["team",2],"company":["company",2]}}}
```

List a store only when all of that store's other settings are set too: a store that is listed with part of its settings is a startup error (the API refuses to start), never a store that quietly refuses purchases. [Section 4](#4-wire-staging) has the command that writes the line.

The app's build setting `EXPO_PUBLIC_STORE_SLOTS` is how many slots exist (here `2`); the app derives the product ids above and never needs the list.

## How a change of plan reaches a Space

- **Apple:** an upgrade is a new transaction on the same subscription chain with the higher plan's product, effective at once; the server gives the Space that plan and starts a new billing period. A downgrade is only scheduled: the transaction stays on the higher plan until the renewal, whose transaction carries the lower product, and the Space changes then.
- **Google Play:** a change of base plan is a replacement purchase with a new purchase token that names the token it replaces. The server moves the Space to the new token. An upgrade replaces at once; a downgrade (deferred replacement) produces the new token at renewal.

The money source stays separate from the plan: a Space's entitlement is funded by a store subscription or an operator grant (and later a Stripe subscription), and seats, quotas and billing periods read the entitlement only.

# The owner's runbook

Do the steps in order. A step marked **Gate** stops everything after it in that store until it is done. Where a console label may have moved, the step says **Check** and names what to look for: the consoles change often, and nothing here was run against a live account. Everything below uses the owner's own store accounts; an agent never signs in to a store for the owner.

## 0. Values used throughout

| What | Value |
| --- | --- |
| App name | `telephone.computer` |
| iOS bundle id (`app.config.ts`) | `computer.telephone.messenger` |
| Android package name (`app.config.ts`) | `computer.telephone.messenger` |
| Staging API | `https://telephone-computer-staging-api.fly.dev` |
| App Store notification URL, staging | `https://telephone-computer-staging-api.fly.dev/webhooks/app-store` |
| Play push endpoint, staging | `https://telephone-computer-staging-api.fly.dev/webhooks/google-play` |
| App Store notification URL, production | `https://<production API host>/webhooks/app-store`, once production exists (deferred, C133) |
| Slots to create first | 1 and 2; up to 5 before launch |
| Where secrets go | the main checkout's `.secrets/` (ignored by Git, owner-only). The API's store settings go in `.secrets/staging/api.env`, under the key names of [`scripts/secrets-manifest/api.ts`](../scripts/secrets-manifest/api.ts) |

Products, with the same names and prices in both stores (Apple limits a display name to 30 characters and a description to 45):

| Plan | Display name | Description | Price (US$ a month) | Apple level in the group |
| --- | --- | --- | --- | --- |
| Personal | `Personal` | `1 seat, 50,000 messages a month` | 19.99 (or 20.00 if the store offers it) | 3 |
| Team | `Team` | `10 seats, 1,000,000 messages a month` | 199.99 (or 200.00) | 2 |
| Company | `Company` | `100 seats, 5,000,000 messages a month` | 999.99 | 1 |

A price is the nearest point the store offers to the plan's target (C134). Choose US$999.99 for Company in both stores: it is Google's ceiling for a new account (research 2026-10-17T20-20-33, U2), and Apple's picker should list it (U3; if it does not, use **See Additional Prices**, and if that does not either, the Account Holder can request higher price points). There is no introductory offer, free trial or promotional offer: the import gift (C134) is the welcome. The app shows each store's own localised price, so a price that differs from the table needs no code change.

## 1. Order of work

1. **Gate (Apple only): enrol in the Apple Developer Program** (2.1). The owner postponed this purchase (C129). Everything in section 2 waits for it.
2. Google does not wait for Apple. Do section 3, then section 4 with `google_play` alone, then the Android half of section 5.
3. Apple, once enrolled: section 2, then section 4 again with `app_store` added, then the iOS half of section 5.
4. Tell the session that runs the deploy (the orchestrator) which stores are ready and how many slots you created. The values stay in `.secrets/`; it never needs to see them.

## 2. Apple: App Store Connect

### 2.1 Gate: the Apple Developer Program

1. Enrol the owner (or the company) at developer.apple.com/programs: US$99 a year, paid by the owner. An organisation needs a legal entity and a D-U-N-S number; an individual does not. Approval can take days.
2. The person who enrols is the **Account Holder**. Some steps below need the Account Holder, or an Admin where the step says so.
3. This is postponed (C129). It is the first thing to do before anything else in this section. Sign in with Apple and iOS push need it too (C112).

### 2.2 Paid Applications Agreement, banking and tax

1. App Store Connect > **Business**: choose the legal entity, then **Agreements**. Accept the **Paid Apps** agreement (Account Holder).
2. **Banking**: add the Malaysian bank account. Apple pays into one primary account within about 45 days after the fiscal month closes, in the account's currency; the bank converts. **Check:** the Business page for requirements specific to Malaysia (monthly invoicing, payment thresholds).
3. **Tax Forms** (Account Holder, Admin or Finance; possible only after the agreement is signed): complete the forms the wizard asks for. A non-US developer is asked for a US form (W-8BEN for an individual, W-8BEN-E for a company), and may be asked for Malaysian tax details. Get a Malaysian tax adviser's view first (research U10, U11); this is not tax advice. The agreement does not take effect until the forms are complete.
4. Wait until the Paid Apps agreement shows **Active**. Paid subscriptions need it.

### 2.3 Small Business Program

1. Enrol before the first paid sale, at developer.apple.com/app-store/small-business-program/enroll/ (Account Holder, after the Paid Apps agreement is accepted; list any associated developer accounts).
2. It gives the 15% commission instead of 30% in a subscriber's first year. Apple adjusts proceeds fifteen days after the end of the fiscal month in which the enrolment is approved, so sales before then can be at 30%.
3. Eligibility is up to US$1 million proceeds in the prior calendar year and in the current one, across associated accounts. Above it the standard rate applies to later sales.

### 2.4 The app record

1. developer.apple.com > Certificates, Identifiers & Profiles > **Identifiers**: register the explicit App ID `computer.telephone.messenger`. In-App Purchase is on by default (**Check**); also enable **Sign in with Apple** (`app.config.ts` sets `usesAppleSignIn`).
2. App Store Connect > **Apps** > **+** > **New App**: platform iOS, name `telephone.computer`, primary language English (U.S.), the bundle id above, and a SKU of your choice (it cannot be changed).

### 2.5 Subscription groups and products

For N = 1, then 2 (up to 5 before launch). A product id cannot be edited or reused once saved, even after the product is deleted, so type it exactly.

1. App > **Monetization** > **Subscriptions** > **+**: reference name `space<N>`, then **Create**. Apple warns that more than one group is not recommended for most apps; acknowledge it, since one group per slot is the point (C134).
2. Group localisation: **Display Name and Description** > **Add**: English (U.S.), display name `Space <N>`. Under **App Name Display Options** choose the app's name.
3. In the group, **Create** one subscription per product, with its **Reference Name** and **Product ID**:

   | Product ID | Reference name |
   | --- | --- |
   | `space<N>.personal` | `Space <N> Personal` |
   | `space<N>.team` | `Space <N> Team` |
   | `space<N>.company` | `Space <N> Company` |

   For slots 1 and 2 that is six products; for all five slots, fifteen (`space1` to `space5`, three each).
4. In each product: **Subscription Duration** 1 month, then **Save**.
5. In the group, **Edit Order**: Company first (level 1), then Team (level 2), then Personal (level 3), **Save**. A move to a higher level is an upgrade (immediate); to a lower level, a downgrade (at renewal).
6. In each product, **Availability**: leave the 175 storefronts selected. Leave **Family Sharing** off. Turn off purchase through **Apple Business** and **Apple School Manager** (multiseat) if the product page offers it: the server maps one transaction to one Space and does not read a quantity.
7. Leave the billing grace period and the tax category at Apple's defaults. The server reads a grace period (`grace` state) whether or not Apple grants one.

### 2.6 Prices

In each product: **Subscription Prices** > **Add Subscription Price**: choose United States and the price from the table in section 0, the nearest point listed (**See Additional Prices** shows the long list). Apple fills comparable prices for the other 175 storefronts, Malaysia included, from taxes and exchange rates; leave them. **Next**, then **Confirm**. Do this for every product: a product with no price cannot reach `Ready to Submit`.

### 2.7 Localisations

In each product: **Localization** > **Add**: English (U.S.) only (C60 puts the UI in English). Use the display name and description from the table in section 0, which fit Apple's 2 to 30 and 45 character limits. Malay and Chinese can be added later; the plan names stay as they are.

### 2.8 Review information

1. Each product needs a **review screenshot** and optional **review notes**. The screenshot is the Plans screen of the app, which BP-05 draws; until then any screenshot that meets a supported device size is accepted, and it can be replaced but not removed. In the notes say that each paid Space is one subscription in a slot and that plans change inside the slot.
2. A product reaches `Ready to Submit` when its name, id, duration, price, availability, localisation and screenshot are all set. A change to product metadata can take up to an hour to show in the sandbox.
3. The first subscription is reviewed with a new app version: on the product page, **Add for Review** with the app version that contains the purchase flow. Sandbox testing does not wait for review.

### 2.9 The In-App Purchase key

The server asks Apple for a subscription's current status with this key. It is optional (without it the API trusts the signed transaction and notification alone), but set it.

1. App Store Connect > **Users and Access** > **Integrations** tab > **In-App Purchase** (under Keys) > **Generate In-App Purchase Key** (Account Holder or Admin). Name it `telephone-computer-staging`; the name is for reference only and cannot be changed.
2. Download the `.p8` file at once: **Apple allows one download.** Save it as `.secrets/staging/APP_STORE_API_KEY.p8` in the main checkout (the name is the manifest key it feeds). Do not email it or paste it into a chat.
3. Note the **Key ID** (ten letters and digits) shown on the key and the **Issuer ID** (a UUID) shown on the same Integrations page. They go into `.secrets/staging/api.env` in section 4 as `APP_STORE_API_KEY_ID` and `APP_STORE_API_ISSUER_ID`. They are not secret on their own.
4. If the key is lost or leaked, revoke it in the same place and generate another.

### 2.10 Server notifications

1. App > **App Information** > **General Information** > **App Store Server Notifications**.
2. **Production Server URL** > **Set Up URL**: `https://telephone-computer-staging-api.fly.dev/webhooks/app-store`, **Version 2**. Staging is the only API that exists (C133), so it is the production URL for now.
3. **Sandbox Server URL** > **Set Up URL**: the same URL, **Version 2**. Apple sends sandbox events to the production URL when no sandbox URL is set, so set both.
4. **Save.** The API answers 200 to anything that is not its own or changes nothing, and refuses only a forged or malformed message.
5. When production exists (section 6) the production URL moves to the production API and the sandbox URL stays on staging. **Check:** a forum report says a changed URL can keep receiving old traffic for a while; contact Apple Developer Support if so.

### 2.11 Sandbox testers

1. **Users and Access** > **Sandbox** tab > **+** (**Create Test Accounts** the first time): a first and last name, an email address that has never been an Apple Account or bought App Store content, a strong password, and the App Store country. Create one for Malaysia and one for the United States. The name, email and password cannot be edited afterwards.
2. Keep the testers' passwords in your password manager, not in the repository.
3. On the iPhone, turn on **Developer Mode** and sign in with the tester under Settings > **Developer** > **Sandbox Apple Account** (**Check:** the label on iOS 26; older iOS had Settings > App Store > Sandbox Account). Never use the normal Apple Account sign-in for a sandbox tester.
4. In the sandbox a monthly subscription renews every 5 minutes and stops after six renewals (**Check:** Apple's current sandbox page for the rate).

## 3. Google: Play Console

### 3.1 Developer account and payments profile

1. **Gate:** a Play Console developer account (a one-time registration fee of US$25, paid by the owner, and identity verification). **Check:** Play's current rules for a new personal account (a closed test may be required before production access; internal testing, which this runbook uses, is not blocked by it).
2. **Payments profile** (Play Console **Settings** or **Setup**; the label moves): the legal business name, a physical address (no PO box), a primary contact and the public business details. **The country cannot be changed later**, and a profile links to a Play Console once and cannot be unlinked, so choose with care.
3. **Merchant bank account:** Google pays a Malaysian merchant by wire transfer in US dollars, sent from the United States. Enter the account holder, bank name, SWIFT/BIC, and an IBAN where your bank has one, and ask your bank about the wire details: errors are common. Bank verification for Malaysia is by a route other than the instant US one. **Check:** that Malaysia is on Play's current list of supported merchant locations before paying anything.
4. **Tax:** complete the tax information Play asks for, with the same adviser as in 2.2.

### 3.2 The app and a first build

1. **Create app**: name `telephone.computer`, default language English, App, Free (the paid parts are subscriptions).
2. Subscriptions cannot be created until a build that includes the Play Billing Library has been published to a track, and the internal testing track counts. The app has it (`expo-iap` adds the library and the `com.android.vending.BILLING` permission). Upload a signed release **Android App Bundle** (`.aab`) with package `computer.telephone.messenger` to **Testing** > **Internal testing**, with **Play App Signing** on. The repository has no script that makes an App Bundle yet (`scripts/build-owner-apk.sh` makes an arm64 APK for sideloading, with pilot grants on), so this build is an open item for the orchestrator (section 8).
3. Add the testers' Google accounts to the internal testing list and note the opt-in link. It can take a few hours before the build reaches testers.

### 3.3 Subscriptions and base plans

For N = 1, then 2 (up to 5 before launch). A product id and a base plan id cannot be changed or reused once the base plan is activated.

1. **Monetize with Play** > **Products** > **Subscriptions** > **Create subscription**: Product ID `space<N>` (it starts with a lowercase letter or digit; at most 40 characters), name `Space <N>`. Benefits, one line each (the Console limits their length; shorten if it complains): `Personal: 1 seat, 50,000 messages/mo`, `Team: 10 seats, 1M messages/mo`, `Company: 100 seats, 5M messages/mo`.
2. In the subscription, **Add base plan**, three times, each **Auto-renewing** with billing period **Monthly**:

   | Base plan ID | Price (US$ a month) |
   | --- | --- |
   | `personal` | 19.99 (or 20.00; Google accepts any price below its cap) |
   | `team` | 199.99 (or 200.00) |
   | `company` | 999.99 |

3. In **Price and availability** of each base plan: set the US price; with **Manage country/region availability** keep the countries you sell in (Malaysia and the United States first) and let Play convert the other prices. Leave the grace period and account hold at Play's defaults (the server reads a `grace` state).
4. **Save**, then **Activate** each base plan. A subscription with no active base plan is not sold. Once it has a base plan a subscription cannot be deleted, only archived.
5. The Console refuses a price above Google's ceiling for a new account (US$999.99, from secondary sources; research U1, U2). A higher limit needs more than US$1 million of Google earnings in 12 months, so US$999.99 is the Company price on Play.

### 3.4 The service account and its Play permissions

The API reads each purchase with `purchases.subscriptionsv2.get` and cancels the subscriptions of deleted accounts, so the account needs both permissions below. It needs no Google Cloud role of its own.

1. Google Cloud Console: use the owner's Google Cloud project (the Firebase project of C110 is fine) or make one. **APIs & Services** > enable **Google Play Android Developer API**.
2. **IAM & Admin** > **Service accounts** > **Create service account**: name `play-billing-staging`, no project roles. Then its **Keys** > **Add key** > **Create new key** > JSON. Save the file as `.secrets/staging/PLAY_SERVICE_ACCOUNT.json`.
3. Play Console > **Users and permissions** > **Invite new users**: the service account's email address. Add `telephone.computer` as an app and grant:
   - **View financial data, orders and cancellation survey responses**;
   - **Manage orders and subscriptions**.

   Then **Invite user**. Access can take a while to start working; a `play_unauthorized` error in the API's log in section 5 means it has not yet (or a permission is missing).
4. The old **API access** page is not used; the invite on **Users and permissions** is the step.

### 3.5 Real-time developer notifications

Play publishes subscription changes to a Pub/Sub topic. A push subscription delivers them to the API with a Google-signed token, which the API accepts only for the audience and service account you set. Play's setting holds one topic per app, so production later adds a second subscription to the same topic (section 6).

1. **Billing:** Pub/Sub needs a billing account linked to the Google Cloud project. A topic and a push subscription at this volume stay inside Pub/Sub's free allowance (**Check:** its current pricing). Linking a billing account is the owner's decision.
2. Google Cloud Console > **Pub/Sub** > **Topics** > **Create topic**: ID `play-rtdn`. Its full name is `projects/<project id>/topics/play-rtdn`.
3. On the topic, **Permissions** > **Add principal**: `google-play-developer-notifications@system.gserviceaccount.com`, role **Pub/Sub Publisher**. Save. (If an organisation policy restricts sharing, add an exception for that account.)
4. **IAM & Admin** > **Service accounts** > **Create service account** `play-rtdn-push`, no project roles. Its email, `play-rtdn-push@<project id>.iam.gserviceaccount.com`, is `PLAY_PUBSUB_SERVICE_ACCOUNT` in section 4.
5. **Pub/Sub** > **Subscriptions** > **Create subscription**:
   - ID `play-rtdn-staging`, topic `play-rtdn`;
   - delivery type **Push**, endpoint URL `https://telephone-computer-staging-api.fly.dev/webhooks/google-play`;
   - **Enable authentication**, service account `play-rtdn-push`;
   - **Audience**: type the endpoint URL again, exactly: `https://telephone-computer-staging-api.fly.dev/webhooks/google-play`. The API accepts a message only when the token's audience equals `PLAY_PUBSUB_AUDIENCE`, so do not leave it blank;
   - if the console says the Pub/Sub service agent (`service-<project number>@gcp-sa-pubsub.iam.gserviceaccount.com`) lacks the **Service Account Token Creator** role on `play-rtdn-push`, click **Grant**;
   - retry policy **Exponential backoff**;
   - **Create**.
6. Play Console > the app > **Monetize with Play** > **Monetization setup** > **Real-time developer notifications**: tick **Enable real-time notifications**, enter the topic name (`projects/<project id>/topics/play-rtdn`), choose **Get notifications for subscriptions and all voided purchases** (the app sells no one-time products), then **Save changes**.
7. Press **Send Test Message** after section 4 has deployed the API. Success means Play can publish; the API's log then shows `billing.webhook` for `google-play` with state `ignored`, which is how it answers the test message.

### 3.6 License testers

1. Play Console **Settings** > **License testing** (**Check:** the label): add the Gmail addresses of the people who will buy in the test. Leave the licence response at **RESPOND_NORMALLY**.
2. The same Google account must be the active account in the Play Store on the phone. A licence tester can pay with the **Test card, always approves** (the label may read "Test instrument") and is never charged. The purchase is a test purchase, which the API accepts while `STORE_ALLOW_SANDBOX` is `true` (its default).
3. A test monthly subscription renews every 5 minutes and stops renewing after six renewals.

## 4. Wire staging

From the main checkout, which holds `.secrets/`. Never type a secret value on a command line the shell records: the commands below move each one from a file into the file.

1. List the keys the file holds (names only), so no key goes in twice: `cut -d= -f1 .secrets/staging/api.env | sort`. To change a key, edit its line.
2. Apple (only when section 2 is done): the bundle id and the key's three values.

   ```sh
   printf 'APP_STORE_BUNDLE_ID=computer.telephone.messenger\n' >> .secrets/staging/api.env
   printf 'APP_STORE_API_KEY_ID=%s\n' '<the ten-character key id>' >> .secrets/staging/api.env
   printf 'APP_STORE_API_ISSUER_ID=%s\n' '<the issuer id>' >> .secrets/staging/api.env
   printf 'APP_STORE_API_KEY=%s\n' "$(grep -v -- '-----' .secrets/staging/APP_STORE_API_KEY.p8 | tr -d '\n')" >> .secrets/staging/api.env
   ```

   `APP_STORE_API_KEY` is the `.p8` body on one line without its BEGIN and END lines. The three `APP_STORE_API_*` values go together or not at all.
3. Google (only when section 3 is done):

   ```sh
   printf 'PLAY_PACKAGE_NAME=computer.telephone.messenger\n' >> .secrets/staging/api.env
   printf 'PLAY_SERVICE_ACCOUNT=%s\n' "$(bun --no-env-file -e 'console.log(JSON.stringify(JSON.parse(await Bun.file(process.argv[1]).text())))' .secrets/staging/PLAY_SERVICE_ACCOUNT.json)" >> .secrets/staging/api.env
   printf 'PLAY_PUBSUB_AUDIENCE=https://telephone-computer-staging-api.fly.dev/webhooks/google-play\n' >> .secrets/staging/api.env
   printf 'PLAY_PUBSUB_SERVICE_ACCOUNT=%s\n' 'play-rtdn-push@<project id>.iam.gserviceaccount.com' >> .secrets/staging/api.env
   ```

   `PLAY_PUBSUB_AUDIENCE` and `PLAY_PUBSUB_SERVICE_ACCOUNT` go together or not at all, and must equal the subscription's audience and push service account.
4. `STORE_PRODUCTS`: list only the stores whose settings you just wrote. The arguments are the number of slots, then the stores:

   ```sh
   bun --no-env-file -e 'const plans=["personal","team","company"];const slots=Array.from({length:Number(process.argv[1])},(_,i)=>i+1);const all={app_store:Object.fromEntries(slots.flatMap(n=>plans.map(p=>["space"+n+"."+p,[p,n]]))),google_play:Object.fromEntries(slots.map(n=>["space"+n,Object.fromEntries(plans.map(p=>[p,[p,n]]))]))};console.log("STORE_PRODUCTS="+JSON.stringify(Object.fromEntries(process.argv.slice(2).map(s=>[s,all[s]]))))' 2 google_play >> .secrets/staging/api.env
   ```

   Use `2 app_store google_play` once both stores are done. `STORE_ALLOW_SANDBOX` stays unset: it defaults to `true`, which sandbox and licence-tester purchases need.
5. Set the secrets and redeploy the API. The script stages every key of `api.env` with `fly secrets import --stage` (it refuses an empty, quoted, padded or multi-line value, or one with `#`, and names the key), then deploys at `--commit` (default `HEAD`, which must contain the plan catalogue and slot code of BP-01 to BP-03):

   ```sh
   bun --no-env-file scripts/deploy-staging.ts --org <org> --only api --turso-org <slug> --dry-run
   bun --no-env-file scripts/deploy-staging.ts --org <org> --only api --turso-org <slug>
   ```

   The first command prints every action and runs none. `<org>` and `<slug>` are as in [staging/README.md](staging/README.md). Rerunning is safe.
6. Check without printing values: `fly secrets list --app telephone-computer-staging-api` names the new keys, and `fly logs --app telephone-computer-staging-api` shows the API listening. If the API refuses to start, its log names one of these errors:

   | Error | Cause |
   | --- | --- |
   | `store_billing_products_invalid` | `STORE_PRODUCTS` is not the shape above, has a slot outside 1 to 5, or gives one plan and slot two products |
   | `store_billing_app_store_incomplete` | App Store products are listed without `APP_STORE_BUNDLE_ID` |
   | `store_billing_app_store_api_incomplete` | only some of the three `APP_STORE_API_*` values are set |
   | `store_billing_play_incomplete` | Google Play products are listed without `PLAY_PACKAGE_NAME` or a readable `PLAY_SERVICE_ACCOUNT` |
   | `store_billing_pubsub_incomplete` | only one of `PLAY_PUBSUB_AUDIENCE` and `PLAY_PUBSUB_SERVICE_ACCOUNT` is set |

   Fix the line in `api.env` and deploy again.
7. In the Play Console press **Send Test Message** (3.5, step 7).

## 5. Sandbox purchase on staging, per store

Run this once per store, and again after any change to a product or a setting.

**The build.** The phone needs a build that points at staging and buys through the store: `EXPO_PUBLIC_CONTROL_URL=https://telephone-computer-staging-api.fly.dev`, `EXPO_PUBLIC_RELAY_URL=https://telephone-computer-staging-relay.fly.dev`, `EXPO_PUBLIC_STORE_SLOTS=2` (the number of slots created in that store), and `EXPO_PUBLIC_PILOT_GRANTS` unset (a pilot build creates Spaces from operator grants and never opens the store). The Google sign-in settings are as for the owner APK. `scripts/build-owner-apk.sh` cannot make this build: it sets pilot grants and unsets the slots (open item, section 8). On Android install the internal-testing build from the Play Store (the surest way), or sideload a build with the same package name as a licence tester. On iOS install a development build from Xcode, or a TestFlight build, signed by the owner's team.

**Checks.** Watch the API while you buy: `fly logs --app telephone-computer-staging-api`. The lines below are content-free; `kind` is the store (`app_store` or `google_play`).

1. **First Space.** Sign in, create a Space and subscribe to Personal.
   - The store's own sheet shows the price and a test marker: on iOS the sandbox label and the Sandbox Apple Account; on Android a test card and a test order.
   - Confirm. The log shows `billing.purchase` with `state` `active`, and the app opens the Space. A `state` that names a refusal has a `code`:

     | `code` | Meaning |
     | --- | --- |
     | `unknown_product` | the product is not in `STORE_PRODUCTS` (a typo, or the slot is not listed) |
     | `wrong_app` | the transaction is for another bundle id or package name |
     | `sandbox_refused` | a test purchase while `STORE_ALLOW_SANDBOX` is `false` |
     | `invalid_proof` | the signature or certificate chain did not verify |
     | `wrong_account` | the subscription belongs to another person's account |

   - A `play_unauthorized` error is the service account lacking its Play permissions (3.4). `app_store_unexpected_status` or `app_store_unreachable` points at the In-App Purchase key or at Apple.
2. **The notification arrives.** The store reports the purchase itself: Apple's sandbox sends to the sandbox URL (2.10), and Play's Pub/Sub push (3.5) follows the purchase. The log shows `billing.webhook` for `app-store` or `google-play` with `state` `processed` or `duplicate`, and for a first event a `billing.notification`. `unauthenticated` from `google-play` means the audience or service account does not match (3.5); `unavailable` means the store is not configured on the API (section 4).
3. **A second Space.** Create another Space and subscribe. The app must buy in slot 2 (`space2.personal` on iOS; `space2` with base plan `personal` on Android), because slot 1 is held.
4. **An upgrade.** In the first Space move to Team. Apple: a new transaction with `space1.team`, effective at once. Google: a replacement purchase with a new purchase token. The Space shows Team (10 seats), and the log shows a `billing.purchase` and usually a `billing.notification` for it.
5. **A downgrade.** Move the Space back to Personal. Apple: scheduled, so the Space stays on Team until the renewal (5 minutes in the sandbox) and then changes. Google: a deferred replacement that produces its new token at renewal. A Space with more members than the lower plan's seats keeps everyone and shows its over-seats banner.
6. **A renewal.** Wait five minutes: a `billing.notification` with `state` `active` for the same Space, with a period that moved on. After six renewals the test subscription stops, and the Space pauses when its paid access ends.
7. Record in the ledger which of 1 to 6 passed on which store, with the date.

**Cleaning up.** Test subscriptions cost nothing and end by themselves. Apple: a sandbox tester's purchase history can be cleared under **Users and Access** > **Sandbox** (**Check:** the button). Google: a licence tester can cancel a test subscription from the Play Store's subscriptions page.

## 6. Production later

Production is deferred (C133). When it exists:

1. Put the same store settings in the production API's Fly secrets (`deploy/README.md`, [secrets.md](secrets.md)): the same `STORE_PRODUCTS`, bundle id, package name and keys.
2. Apple: set the **Production Server URL** to `https://<production API host>/webhooks/app-store` and keep the **Sandbox Server URL** on staging. The production API still verifies App Review's sandbox purchases, because the app submits each purchase to it.
3. Google: add a second push subscription on the same `play-rtdn` topic for `https://<production API host>/webhooks/google-play`, with its own audience equal to that URL, and set `PLAY_PUBSUB_AUDIENCE` on the production API to match. Play publishes each message once and Pub/Sub delivers it to both subscriptions; each API accepts only its own audience, and ignores a purchase it does not know.
4. `EXPO_PUBLIC_STORE_SLOTS` is the number of slots created (up to 5) in both stores, and the production build's control URL is the production API.

## 7. Enterprise grants and changes

Enterprise has no store product. An operator gives it, with the seats and monthly messages agreed with the customer. Both commands read the staging control database through `.secrets/staging/api.env` and print ids and numbers only, never an email, a name, the database address or its token. They write plan, seats, quota and change-feed rows only.

1. **A new Enterprise Space.** The person signs in once (that creates their user), then:

   ```sh
   bun --no-env-file scripts/grant-pilot.ts --remote-env .secrets/staging/api.env --email <address> --plan enterprise --seats 250 --messages 7000000
   ```

   It adds one unused grant (`--count` 1 to 10 adds more) and prints `{"event":"grant_pilot.granted","userId":…,"plan":"enterprise","granted":1,"available":…}`. The person creates the Space from the grant in the app (a pilot-grant build). The import gift of 10,000 messages per seat is credited once, when the Space is created, from the seats it has then, so set the seats before the Space is made.
2. **Change an existing Space's plan and terms in place**, for example more seats or a larger quota for an Enterprise customer, or a move to a store plan's terms. You need the Space's id. The command above prints the person's `userId`; list that person's Spaces (ids, plans and funding sources only):

   ```sh
   turso db shell telephone-computer-staging-control "SELECT g.id, e.plan, e.seats, e.monthly_messages, e.source FROM groups g JOIN entitlements e ON e.group_id = g.id WHERE g.owner_tenant_id = '<userId>' AND g.deleted_at IS NULL"
   ```

   Then:

   ```sh
   bun --no-env-file scripts/grant-pilot.ts --remote-env .secrets/staging/api.env --group-id <Space id> --plan enterprise --seats 500 --messages 15000000
   ```

   It prints `{"event":"grant_pilot.space_plan","kind":"changed","groupId":…,"plan":"enterprise","seats":500,"monthlyMessages":15000000,"members":…,"overSeats":0}`, with `"kind":"unchanged"` when the Space already has those terms. `--plan personal|team|company` takes the catalogue's seats and messages (give no `--seats` or `--messages`), and `--plan` is always required with `--group-id`. What it does:
   - Seats and the monthly quota change in the Space's entitlement and in the grant that funds it. What the month has used stays used, and the quota is raised at the Space's next use, so a Space that had run out can work again at once. An operator-funded Space counts UTC calendar months.
   - Every member's change feed gets a `group_entitlement` entry, so each app reads the plan again and parked work resumes.
   - A move to fewer seats keeps every member and refuses new joins until the count is under the limit; `overSeats` in the output says how many are over.
   - A Space funded by a store subscription is refused (exit 1, "a store subscription funds this Space"): its terms follow the store's events, which would overwrite the change. A missing or deleted Space is refused too (exit 1, "no such Space").
3. Both commands take `--root <stack root>` instead of `--remote-env` for the owner-run stack's file.

## 8. Open items

- **A store-billing build.** `scripts/build-owner-apk.sh` makes a pilot-grant APK (it sets `EXPO_PUBLIC_PILOT_GRANTS=1` and unsets `EXPO_PUBLIC_STORE_SLOTS`), so section 5 and step 3.2 need builds that do not exist yet: an Android release App Bundle signed with an upload key (Play takes bundles, not APKs, for a new app), and an iOS development or TestFlight build under the owner's team. The orchestrator plans these with the owner.
- **The review screenshot** (2.8) is the Plans screen of BP-05.
- **Unconfirmed in the research** (2026-10-17T20-20-33): the Malaysian tax forms (U10, U11), Google's Malaysia merchant fields (U12), whether US$999.99 is on Apple's default price picker (U3), and Google's price ceiling (U1, U2). Each is marked **Check** above where it matters.

## Sources

- App Store Connect Help: [Create a sandbox Apple Account](https://developer.apple.com/help/app-store-connect/test-in-app-purchases/create-a-sandbox-apple-account), [Offer auto-renewable subscriptions](https://developer.apple.com/help/app-store-connect/manage-subscriptions/offer-auto-renewable-subscriptions), [Manage pricing for auto-renewable subscriptions](https://developer.apple.com/help/app-store-connect/manage-subscriptions/manage-pricing-for-auto-renewable-subscriptions), [In-App Purchase information](https://developer.apple.com/help/app-store-connect/reference/in-app-purchases-and-subscriptions/in-app-purchase-information/), [Generate keys for In-App Purchases](https://developer.apple.com/help/app-store-connect/configure-in-app-purchase-settings/generate-keys-for-in-app-purchases/), [Enter server URLs for App Store Server Notifications](https://developer.apple.com/help/app-store-connect/configure-in-app-purchase-settings/enter-server-urls-for-app-store-server-notifications/), [Small Business Program](https://developer.apple.com/app-store/small-business-program/).
- Google: [Play Billing: getting ready](https://developer.android.com/google/play/billing/getting-ready), [testing](https://developer.android.com/google/play/billing/test), [Play Developer API getting started](https://developers.google.com/android-publisher/getting_started), [authenticate push subscriptions](https://docs.cloud.google.com/pubsub/docs/authenticate-push-subscriptions), [create and manage subscriptions](https://support.google.com/googleplay/android-developer/answer/140504), [create a payments profile](https://support.google.com/googleplay/android-developer/answer/7161426).
- Research: [native billing plans](../docs/research/2026-10-17T20-20-33.native-billing-plans.md).
