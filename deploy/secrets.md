# Secrets and configuration manifest

Every environment key each server app reads, where its production value comes from and who supplies it. No values are recorded here, ever. `tests/deploy/secrets-manifest.unit.test.ts` checks that each app's section lists exactly the keys of that app's ArkType `Env` schema (`packages/server/<app>/src/env.ts`), that the keys of an app's Fly config are exactly its `toml` rows, that no `toml` or `default` key is secret, and that no value shaped like a credential appears under `deploy/`. It also runs each app's `Env` schema on the Fly config plus placeholder values for its required secrets. The runbook is [README.md](README.md). Local and CI values live in `.env.example`.

Columns:

- **Where set**: how the value reaches the app.
  - `toml`: the `[env]` table of the app's file in `deploy/fly/`. Tracked, so never a secret.
  - `fly-secret`: `fly secrets set` or `fly secrets import` on the app. Required in production.
  - `fly-secret-optional`: the same, but the app starts without it and the feature stays off.
  - `machine-manager`: the API's machine manager sets it on each worker machine for one job. It is never a Fly secret.
  - `image`: the Dockerfile target sets it.
  - `default`: production leaves it unset and the code default applies.
  - `local-only`: used by the local and CI pools only. Never set on Fly.
- **Secret**: `yes` means a leak lets someone act as the app or read data. These values never appear in a tracked file, a log, a chat or a command line that the shell records; `fly secrets import` reads them from stdin.
- **Source**: who supplies the value. `owner` is a decision or an account only the owner has. `generated` is created with the command in the runbook. `derived` follows from other configuration. `turso` and `fly` are issued by that provider.

Fly rejects names that start with `FLY_` in `[env]`, so the Fly keys are `fly-secret` even where the value is not sensitive.

## @server/api

| Key | Where set | Secret | Source | Purpose |
| --- | --- | --- | --- | --- |
| `PORT` | toml | no | derived | Public listener port; the same value as `internal_port` of the http service. |
| `PRIVATE_PORT` | toml | no | derived | Private listener port for `/internal/*`, `/ready` and `/metrics`; workers reach it over the private network. |
| `PUBLIC_HOST` | default | no | derived | Public listener host; unset binds every interface, which the Fly proxy needs. |
| `PRIVATE_HOST` | toml | no | derived | `fly-local-6pn`: the machine's private-network address. |
| `MIN_APP_VERSION` | toml | no | owner | Lowest app version `/v2` accepts; older apps get 426. |
| `BODY_LIMIT_BYTES` | default | no | derived | Largest public request body; the default, 1 MiB, stays. |
| `SHUTDOWN_GRACE_MS` | toml | no | derived | Time in-flight requests get after SIGTERM; must fit inside `kill_timeout`. |
| `CONTROL_DB_URL` | fly-secret | no | turso | `libsql://` URL of the control database (deploy/turso.md). Not sensitive, but unknown until the database exists. |
| `CONTROL_DB_AUTH_TOKEN` | fly-secret | yes | turso | Token for the control database only, not the group token. |
| `AUTH_BASE_URL` | toml | no | owner | Public HTTPS origin Better Auth serves from; the app's control URL. Defaults to the API app's fly.dev name; a custom domain is an owner input. |
| `AUTH_SECRET` | fly-secret | yes | generated | Session signing secret of at least 32 random characters. Rotating it signs every user out. |
| `APPLE_CLIENT_IDS` | fly-secret-optional | no | owner | Sign in with Apple audiences (C112: needs the Apple Developer Program). Empty or unset turns it off. |
| `GOOGLE_CLIENT_IDS` | fly-secret-optional | no | owner | Sign in with Google audiences (the owner's Google Cloud OAuth clients). Empty or unset turns it off. |
| `APPLE_JWKS_URL` | default | no | derived | Where Apple publishes its signing keys; the default stays. |
| `GOOGLE_JWKS_URL` | default | no | derived | Where Google publishes its signing keys; the default stays. |
| `OPENAI_API_KEY` | fly-secret | yes | owner | The API's own OpenAI key, used to embed memories. Paid; the owner lifts C70/C73 before it is set. |
| `LLM_BUDGET_USD` | default | no | owner | Optional monthly OpenAI budget in US dollars (at most six decimals; UTC calendar month, counted from the usage ledger). At the cap the API answers 503 `llm_budget_reached` to a request that would start a worker job and refuses its own embeddings; jobs already accepted finish. Unset or empty is unlimited, which staging keeps (C133); the owner revisits it with billing. |
| `TENANT_DB_PROVIDER` | toml | no | derived | `turso`: one hosted database per tenant. |
| `TENANT_DB_FILE_ROOT` | local-only | no | derived | Directory of local tenant files; the file provider only. |
| `TURSO_ORGANIZATION` | fly-secret | no | turso | Turso organization slug for the Platform API. |
| `TURSO_GROUP` | fly-secret | no | turso | The existing Turso group that holds tenant databases. |
| `TURSO_GROUP_API_TOKEN` | fly-secret | yes | turso | Platform token with `db:create`, `db:delete`, `db:configure`, `db:mint-token`, `db:rotate-creds` and `read` on that group; it provisions tenants and mints their short-lived SQL tokens. |
| `SENTRY_DSN_API` | toml | no | owner | Sentry project DSN; it only submits events. Empty turns Sentry off. |
| `SENTRY_ENVIRONMENT` | toml | no | derived | Sentry environment name: `production`. |
| `WORKER_MACHINES` | toml | no | derived | `fly`: the machine manager uses the Machines API. |
| `FLY_API_TOKEN` | fly-secret | yes | fly | Deploy token scoped to the worker app only; the Machines API calls use it. Held by the API, never by a worker. |
| `FLY_WORKER_APP` | fly-secret | no | derived | The worker app's name, `telephone-computer-workers` (the `app` of `ingest-worker.fly.toml`); it hosts the machines and is the `fly-replay` target. |
| `WORKER_IMAGE` | fly-secret | no | derived | The worker image pinned by digest, `registry.fly.io/telephone-computer-workers@sha256:<digest>`. Changing it rolls the pool: each machine takes the new image at its next recreate. |
| `API_PRIVATE_URL` | toml | no | derived | The API's private origin, `http://telephone-computer-api.internal:8081`, given to workers. |
| `JOB_CAPABILITY_SECRET` | fly-secret | yes | generated | HMAC secret of at least 32 random characters that signs job capabilities. Held only by the API. |
| `LOCAL_MACHINES_ROOT` | local-only | no | derived | Registry directory of the local machine pool. |
| `LOCAL_WORKER_ENTRYPOINT` | local-only | no | derived | Worker entrypoint the local pool runs. |
| `WORKER_LLM_BASE_URL` | default | no | derived | Model endpoint workers call; the default is OpenAI's, and a later egress proxy replaces it. |
| `WORKER_LLM_API_KEY` | fly-secret | yes | owner | Restricted OpenAI project key (model allowlist, budget cap) the API passes to each worker job (C118). A different key from `OPENAI_API_KEY`. |
| `PUSH_CAPABILITY_SIGNING_KEY` | fly-secret | yes | generated | Ed25519 private key (base64 PKCS#8 DER) that signs push capabilities. Without it the route stays off. |
| `NOTIFICATION_RELAY_URL` | toml | no | derived | The relay's private origin, `http://telephone-computer-relay.internal:8080`; the API asks it to revoke a revoked device's registrations. Required with the signing key. |
| `APP_STORE_BUNDLE_ID` | fly-secret-optional | no | owner | The iOS app's bundle id (C129; needs the Apple Developer Program, C112). A transaction for another app is refused. Needed with the App Store products in `STORE_PRODUCTS`. |
| `STORE_PRODUCTS` | fly-secret-optional | no | owner | One line of JSON (C134, `deploy/stores.md`): each store's products, with the plan (`personal`, `team` or `company`) and slot (1 to 5) each gives. App Store: product id to `[plan, slot]` (`"space1.personal":["personal",1]`). Google Play: subscription id to base plan id to `[plan, slot]` (`"space1":{"personal":["personal",1]}`). Product ids are store settings, not secrets. A store with no products is off: its purchases and notifications answer unavailable. A product that is not listed is refused. |
| `APP_STORE_API_KEY_ID` | fly-secret-optional | no | owner | Key id of the App Store Connect API key the owner creates. All three `APP_STORE_API_*` values or none. |
| `APP_STORE_API_ISSUER_ID` | fly-secret-optional | no | owner | Issuer id (a UUID) shown with the App Store Connect API keys. |
| `APP_STORE_API_KEY` | fly-secret-optional | yes | owner | The `.p8` key's base64 body on one line. With it the API asks Apple for a subscription's current status; without it the API trusts the signed transaction and notification alone. |
| `PLAY_PACKAGE_NAME` | fly-secret-optional | no | owner | The Android app's package name in the Play Console. Needed with the Google Play products in `STORE_PRODUCTS`. |
| `PLAY_SERVICE_ACCOUNT` | fly-secret-optional | yes | owner | The Play Developer API service account's JSON key on one line, granted access to the app in the Play Console, with permission to manage orders and subscriptions; the API reads purchases with it and cancels the subscriptions of deleted accounts. |
| `PLAY_PUBSUB_AUDIENCE` | fly-secret-optional | no | derived | The push endpoint URL the Pub/Sub subscription is set to, `https://<api host>/webhooks/google-play`: the audience of Google's token. With `PLAY_PUBSUB_SERVICE_ACCOUNT`, or neither (then notifications are off and only the sweep and purchases keep subscriptions current). |
| `PLAY_PUBSUB_SERVICE_ACCOUNT` | fly-secret-optional | no | owner | The service account the Pub/Sub subscription pushes as; only its messages are accepted. |
| `STORE_ALLOW_SANDBOX` | default | no | owner | `true` (the default) accepts test purchases (the App Store sandbox, Play licence testers), which App Review and TestFlight make; `false` refuses them. |

## @server/notification-relay

| Key | Where set | Secret | Source | Purpose |
| --- | --- | --- | --- | --- |
| `PORT` | toml | no | derived | Public listener port; the same value as `internal_port`. |
| `PUBLIC_HOST` | default | no | derived | Public listener host; unset binds every interface. |
| `PRIVATE_PORT` | toml | no | derived | Private listener port for `/ready` and `/metrics`. |
| `PRIVATE_HOST` | toml | no | derived | `fly-local-6pn`: the machine's private-network address. |
| `SHUTDOWN_GRACE_MS` | toml | no | derived | Time in-flight requests get after SIGTERM; must fit inside `kill_timeout`. |
| `PUBLIC_ORIGIN` | toml | no | owner | Public HTTPS origin of the relay; sources are given `<origin>/push/<token>`. Defaults to the relay app's fly.dev name; a custom domain is an owner input. |
| `REGISTRATION_DB_URL` | fly-secret | no | turso | `libsql://` URL of the registration database (deploy/turso.md). |
| `REGISTRATION_DB_AUTH_TOKEN` | fly-secret | yes | turso | Token for the registration database only. |
| `PUSH_CAPABILITY_PUBLIC_KEY` | fly-secret | no | generated | Ed25519 public key (base64 SPKI DER), the pair of the API's `PUSH_CAPABILITY_SIGNING_KEY`. A public key, set as a secret only because the value differs per environment. |
| `APNS_TEAM_ID` | fly-secret-optional | no | owner | Apple team id; set all four `APNS_*` keys or none (C112: needs the Apple Developer Program, postponed). |
| `APNS_KEY_ID` | fly-secret-optional | no | owner | APNs signing key id. |
| `APNS_PRIVATE_KEY` | fly-secret-optional | yes | owner | The `.p8` signing key's base64 body on one line. |
| `APNS_TOPIC` | fly-secret-optional | no | owner | The app's bundle id, sent as `apns-topic`. |
| `FCM_SERVICE_ACCOUNT` | fly-secret-optional | yes | owner | The owner's Firebase service account JSON key on one line (C110). Unset leaves Android off. |

## @server/ingest-worker

The worker app has no Fly secrets and no standing machines. The API's machine manager sets these on the worker machine it assigns, from its own configuration, and the worker refuses to start if it also holds an API credential (`loadWorkerEnv`).

| Key | Where set | Secret | Source | Purpose |
| --- | --- | --- | --- | --- |
| `JOB_ID` | machine-manager | no | derived | The one job this machine runs. |
| `JOB_CAPABILITY` | machine-manager | yes | derived | The capability the API mints for this job and machine from `JOB_CAPABILITY_SECRET`. |
| `API_PRIVATE_URL` | machine-manager | no | derived | The API's private origin the worker calls: the API's own `API_PRIVATE_URL`. |
| `HOST` | default | no | derived | Device stream listener host; the default binds every interface, which Fly routes to. |
| `PORT` | machine-manager | no | derived | The job port, `MACHINE_POOL_POLICY.jobPort`, behind the http service the Fly proxy replays to. |
| `SCRATCH_DIR` | image | no | derived | Scratch directory the worker empties on every exit; `/scratch` in the image. |
| `LLM_BASE_URL` | machine-manager | no | derived | Model endpoint: the API's `WORKER_LLM_BASE_URL`. |
| `LLM_API_KEY` | machine-manager | yes | derived | The restricted model key: the API's `WORKER_LLM_API_KEY` (C118). |
