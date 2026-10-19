import type { ManifestRow } from "./types";

// The keys of `packages/server/api/src/env.ts`. Fly rejects names that start with `FLY_` in `[env]`, so the
// Fly keys are `fly-secret` even where the value is not sensitive.

export const API_SECRETS: readonly ManifestRow[] = [
  {
    key: "PORT",
    where: "toml",
    secret: false,
    source: "derived",
    purpose:
      "Public listener port; the same value as `internal_port` of the http service.",
  },
  {
    key: "PRIVATE_PORT",
    where: "toml",
    secret: false,
    source: "derived",
    purpose:
      "Private listener port for `/internal/*`, `/ready` and `/metrics`; workers reach it over the private network.",
  },
  {
    key: "PUBLIC_HOST",
    where: "default",
    secret: false,
    source: "derived",
    purpose:
      "Public listener host; unset binds every interface, which the Fly proxy needs.",
  },
  {
    key: "PRIVATE_HOST",
    where: "toml",
    secret: false,
    source: "derived",
    purpose: "`fly-local-6pn`: the machine's private-network address.",
  },
  {
    key: "MIN_APP_VERSION",
    where: "toml",
    secret: false,
    source: "owner",
    purpose: "Lowest app version `/v2` accepts; older apps get 426.",
  },
  {
    key: "BODY_LIMIT_BYTES",
    where: "default",
    secret: false,
    source: "derived",
    purpose: "Largest public request body; the default, 1 MiB, stays.",
  },
  {
    key: "SHUTDOWN_GRACE_MS",
    where: "toml",
    secret: false,
    source: "derived",
    purpose:
      "Time in-flight requests get after SIGTERM; must fit inside `kill_timeout`.",
  },
  {
    key: "CONTROL_DB_URL",
    where: "fly-secret",
    secret: false,
    source: "turso",
    purpose:
      "`libsql://` URL of the control database (deploy/turso.md). Not sensitive, but unknown until the database exists.",
  },
  {
    key: "CONTROL_DB_AUTH_TOKEN",
    where: "fly-secret",
    secret: true,
    source: "turso",
    purpose: "Token for the control database only, not the group token.",
  },
  {
    key: "AUTH_BASE_URL",
    where: "toml",
    secret: false,
    source: "owner",
    purpose:
      "Public HTTPS origin Better Auth serves from; the app's control URL. Defaults to the API app's fly.dev name; a custom domain is an owner input.",
  },
  {
    key: "AUTH_SECRET",
    where: "fly-secret",
    secret: true,
    source: "generated",
    purpose:
      "Session signing secret of at least 32 random characters. Rotating it signs every user out.",
  },
  {
    key: "APPLE_CLIENT_IDS",
    where: "fly-secret-optional",
    secret: false,
    source: "owner",
    purpose:
      "Sign in with Apple audiences (C112: needs the Apple Developer Program). Empty or unset turns it off.",
  },
  {
    key: "GOOGLE_CLIENT_IDS",
    where: "fly-secret-optional",
    secret: false,
    source: "owner",
    purpose:
      "Sign in with Google audiences (the owner's Google Cloud OAuth clients). Empty or unset turns it off.",
  },
  {
    key: "APPLE_JWKS_URL",
    where: "default",
    secret: false,
    source: "derived",
    purpose: "Where Apple publishes its signing keys; the default stays.",
  },
  {
    key: "GOOGLE_JWKS_URL",
    where: "default",
    secret: false,
    source: "derived",
    purpose: "Where Google publishes its signing keys; the default stays.",
  },
  {
    key: "OPENAI_API_KEY",
    where: "fly-secret",
    secret: true,
    source: "owner",
    purpose:
      "The API's own OpenAI key, used to embed memories. Paid; the owner lifts C70/C73 before it is set.",
  },
  {
    key: "LLM_BUDGET_USD",
    where: "default",
    secret: false,
    source: "owner",
    purpose:
      "Optional monthly OpenAI budget in US dollars (at most six decimals; UTC calendar month, counted from the usage ledger). At the cap the API answers 503 `llm_budget_reached` to a request that would start a worker job and refuses its own embeddings; jobs already accepted finish. Unset or empty is unlimited, which staging keeps (C133); the owner revisits it with billing.",
  },
  {
    key: "TENANT_DB_PROVIDER",
    where: "toml",
    secret: false,
    source: "derived",
    purpose: "`turso`: one hosted database per tenant.",
  },
  {
    key: "TENANT_DB_FILE_ROOT",
    where: "local-only",
    secret: false,
    source: "derived",
    purpose: "Directory of local tenant files; the file provider only.",
  },
  {
    key: "TURSO_ORGANIZATION",
    where: "fly-secret",
    secret: false,
    source: "turso",
    purpose: "Turso organization slug for the Platform API.",
  },
  {
    key: "TURSO_GROUP",
    where: "fly-secret",
    secret: false,
    source: "turso",
    purpose: "The existing Turso group that holds tenant databases.",
  },
  {
    key: "TURSO_GROUP_API_TOKEN",
    where: "fly-secret",
    secret: true,
    source: "turso",
    purpose:
      "Platform token with `db:create`, `db:delete`, `db:configure`, `db:mint-token`, `db:rotate-creds` and `read` on that group; it provisions tenants and mints their short-lived SQL tokens.",
  },
  {
    key: "SENTRY_DSN_API",
    where: "toml",
    secret: false,
    source: "owner",
    purpose:
      "Sentry project DSN; it only submits events. Empty turns Sentry off.",
  },
  {
    key: "SENTRY_ENVIRONMENT",
    where: "toml",
    secret: false,
    source: "derived",
    purpose: "Sentry environment name: `production`.",
  },
  {
    key: "WORKER_MACHINES",
    where: "toml",
    secret: false,
    source: "derived",
    purpose: "`fly`: the machine manager uses the Machines API.",
  },
  {
    key: "FLY_API_TOKEN",
    where: "fly-secret",
    secret: true,
    source: "fly",
    purpose:
      "Deploy token scoped to the worker app only; the Machines API calls use it. Held by the API, never by a worker.",
  },
  {
    key: "FLY_WORKER_APP",
    where: "fly-secret",
    secret: false,
    source: "derived",
    purpose:
      "The worker app's name (the `app` of `ingest-worker.fly.toml`); it hosts the machines and is the `fly-replay` target.",
  },
  {
    key: "WORKER_IMAGE",
    where: "fly-secret",
    secret: false,
    source: "derived",
    purpose:
      "The worker image pinned by digest, `registry.fly.io/<worker app>@sha256:<digest>`. Changing it rolls the pool: each machine takes the new image at its next recreate.",
  },
  {
    key: "API_PRIVATE_URL",
    where: "toml",
    secret: false,
    source: "derived",
    purpose:
      "The API's private origin, `http://telephone-computer-api.internal:8081`, given to workers.",
  },
  {
    key: "JOB_CAPABILITY_SECRET",
    where: "fly-secret",
    secret: true,
    source: "generated",
    purpose:
      "HMAC secret of at least 32 random characters that signs job capabilities. Held only by the API.",
  },
  {
    key: "LOCAL_MACHINES_ROOT",
    where: "local-only",
    secret: false,
    source: "derived",
    purpose: "Registry directory of the local machine pool.",
  },
  {
    key: "LOCAL_WORKER_ENTRYPOINT",
    where: "local-only",
    secret: false,
    source: "derived",
    purpose: "Worker entrypoint the local pool runs.",
  },
  {
    key: "WORKER_LLM_BASE_URL",
    where: "default",
    secret: false,
    source: "derived",
    purpose:
      "Model endpoint workers call; the default is OpenAI's, and a later egress proxy replaces it.",
  },
  {
    key: "WORKER_LLM_API_KEY",
    where: "fly-secret",
    secret: true,
    source: "owner",
    purpose:
      "Restricted OpenAI project key (model allowlist, budget cap) the API passes to each worker job (C118). A different key from `OPENAI_API_KEY`.",
  },
  {
    key: "PUSH_CAPABILITY_SIGNING_KEY",
    where: "fly-secret",
    secret: true,
    source: "generated",
    purpose:
      "Ed25519 private key (base64 PKCS#8 DER) that signs push capabilities. Without it the route stays off.",
  },
  {
    key: "NOTIFICATION_RELAY_URL",
    where: "toml",
    secret: false,
    source: "derived",
    purpose:
      "The relay's private origin, `http://telephone-computer-relay.internal:8080`; the API asks it to revoke a revoked device's registrations. Required with the signing key.",
  },
  {
    key: "EMAIL_API_KEY",
    where: "fly-secret-optional",
    secret: true,
    source: "owner",
    purpose:
      "The email provider's API key (Resend), for invite emails (C137). Without it invites still show in the invitee's app and no email is sent. The owner creates the account and verifies the sending domain first.",
  },
  {
    key: "EMAIL_FROM",
    where: "fly-secret-optional",
    secret: false,
    source: "owner",
    purpose:
      "The From line of invite emails, on the verified sending domain. Required with EMAIL_API_KEY.",
  },
  {
    key: "EMAIL_REPLY_TO",
    where: "fly-secret-optional",
    secret: false,
    source: "owner",
    purpose: "An optional reply-to address for invite emails.",
  },
  {
    key: "APP_STORE_BUNDLE_ID",
    where: "fly-secret-optional",
    secret: false,
    source: "owner",
    purpose:
      "The iOS app's bundle id (C129; needs the Apple Developer Program, C112). A transaction for another app is refused. Needed with the App Store products in `STORE_PRODUCTS`.",
  },
  {
    key: "STORE_PRODUCTS",
    where: "fly-secret-optional",
    secret: false,
    source: "owner",
    purpose:
      'One line of JSON (C134, `deploy/stores.md`): each store\'s products, with the plan (`personal`, `team` or `company`) and slot (1 to 5) each gives. App Store: product id to `[plan, slot]` (`"space1.personal":["personal",1]`). Google Play: subscription id to base plan id to `[plan, slot]` (`"space1":{"personal":["personal",1]}`). Product ids are store settings, not secrets. A store with no products is off: its purchases and notifications answer unavailable. A product that is not listed is refused.',
  },
  {
    key: "APP_STORE_API_KEY_ID",
    where: "fly-secret-optional",
    secret: false,
    source: "owner",
    purpose:
      "Key id of the App Store Connect API key the owner creates. All three `APP_STORE_API_*` values or none.",
  },
  {
    key: "APP_STORE_API_ISSUER_ID",
    where: "fly-secret-optional",
    secret: false,
    source: "owner",
    purpose: "Issuer id (a UUID) shown with the App Store Connect API keys.",
  },
  {
    key: "APP_STORE_API_KEY",
    where: "fly-secret-optional",
    secret: true,
    source: "owner",
    purpose:
      "The `.p8` key's base64 body on one line. With it the API asks Apple for a subscription's current status; without it the API trusts the signed transaction and notification alone.",
  },
  {
    key: "PLAY_PACKAGE_NAME",
    where: "fly-secret-optional",
    secret: false,
    source: "owner",
    purpose:
      "The Android app's package name in the Play Console. Needed with the Google Play products in `STORE_PRODUCTS`.",
  },
  {
    key: "PLAY_SERVICE_ACCOUNT",
    where: "fly-secret-optional",
    secret: true,
    source: "owner",
    purpose:
      "The Play Developer API service account's JSON key on one line, granted access to the app in the Play Console, with permission to manage orders and subscriptions; the API reads purchases with it and cancels the subscriptions of deleted accounts.",
  },
  {
    key: "PLAY_PUBSUB_AUDIENCE",
    where: "fly-secret-optional",
    secret: false,
    source: "derived",
    purpose:
      "The push endpoint URL the Pub/Sub subscription is set to, `https://<api host>/webhooks/google-play`: the audience of Google's token. With `PLAY_PUBSUB_SERVICE_ACCOUNT`, or neither (then notifications are off and only the sweep and purchases keep subscriptions current).",
  },
  {
    key: "PLAY_PUBSUB_SERVICE_ACCOUNT",
    where: "fly-secret-optional",
    secret: false,
    source: "owner",
    purpose:
      "The service account the Pub/Sub subscription pushes as; only its messages are accepted.",
  },
  {
    key: "STORE_ALLOW_SANDBOX",
    where: "default",
    secret: false,
    source: "owner",
    purpose:
      "`true` (the default) accepts test purchases (the App Store sandbox, Play licence testers), which App Review and TestFlight make; `false` refuses them.",
  },
];
