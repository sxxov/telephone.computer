import type { ManifestRow } from "./types";

// The keys of `packages/server/notification-relay/src/env.ts`.

export const RELAY_SECRETS: readonly ManifestRow[] = [
  {
    key: "PORT",
    where: "toml",
    secret: false,
    source: "derived",
    purpose: "Public listener port; the same value as `internal_port`.",
  },
  {
    key: "PUBLIC_HOST",
    where: "default",
    secret: false,
    source: "derived",
    purpose: "Public listener host; unset binds every interface.",
  },
  {
    key: "PRIVATE_PORT",
    where: "toml",
    secret: false,
    source: "derived",
    purpose: "Private listener port for `/ready` and `/metrics`.",
  },
  {
    key: "PRIVATE_HOST",
    where: "toml",
    secret: false,
    source: "derived",
    purpose: "`fly-local-6pn`: the machine's private-network address.",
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
    key: "PUBLIC_ORIGIN",
    where: "toml",
    secret: false,
    source: "owner",
    purpose:
      "Public HTTPS origin of the relay; sources are given `<origin>/push/<token>`. Defaults to the relay app's fly.dev name; a custom domain is an owner input.",
  },
  {
    key: "REGISTRATION_DB_URL",
    where: "fly-secret",
    secret: false,
    source: "turso",
    purpose: "`libsql://` URL of the registration database (deploy/turso.md).",
  },
  {
    key: "REGISTRATION_DB_AUTH_TOKEN",
    where: "fly-secret",
    secret: true,
    source: "turso",
    purpose: "Token for the registration database only.",
  },
  {
    key: "PUSH_CAPABILITY_PUBLIC_KEY",
    where: "fly-secret",
    secret: false,
    source: "generated",
    purpose:
      "Ed25519 public key (base64 SPKI DER), the pair of the API's `PUSH_CAPABILITY_SIGNING_KEY`. A public key, set as a secret only because the value differs per environment.",
  },
  {
    key: "APNS_TEAM_ID",
    where: "fly-secret-optional",
    secret: false,
    source: "owner",
    purpose:
      "Apple team id; set all four `APNS_*` keys or none (C112: needs the Apple Developer Program, postponed).",
  },
  {
    key: "APNS_KEY_ID",
    where: "fly-secret-optional",
    secret: false,
    source: "owner",
    purpose: "APNs signing key id.",
  },
  {
    key: "APNS_PRIVATE_KEY",
    where: "fly-secret-optional",
    secret: true,
    source: "owner",
    purpose: "The `.p8` signing key's base64 body on one line.",
  },
  {
    key: "APNS_TOPIC",
    where: "fly-secret-optional",
    secret: false,
    source: "owner",
    purpose: "The app's bundle id, sent as `apns-topic`.",
  },
  {
    key: "FCM_SERVICE_ACCOUNT",
    where: "fly-secret-optional",
    secret: true,
    source: "owner",
    purpose:
      "The owner's Firebase service account JSON key on one line (C110). Unset leaves Android off.",
  },
];
