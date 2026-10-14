import { type } from "arktype";

const Port = type("string.numeric.parse").narrow(
  (value: number) => Number.isInteger(value) && value >= 0 && value <= 65535,
);
const PositiveInteger = type("string.numeric.parse").narrow(
  (value: number) => Number.isSafeInteger(value) && value > 0,
);
const SingleLine = type("string > 0").narrow(
  (value) => !/[\0\r\n]/.test(value),
);
// DER keys as one line of standard base64, so they fit Fly secrets and .env files.
const Base64Der = type(/^[A-Za-z0-9+/]+={0,2}$/).atMostLength(4096);
// The origin source pushes reach: endpoints are `<origin>/push/<token>`, and sources require HTTPS.
const PublicOrigin = type("string.url").narrow((value) => {
  const url = new URL(value);
  return (
    url.protocol === "https:" &&
    url.username === "" &&
    url.password === "" &&
    url.pathname === "/" &&
    url.search === "" &&
    url.hash === ""
  );
});
const HttpUrl = type("string.url").narrow((value) => {
  const url = new URL(value);
  return (
    (url.protocol === "https:" || url.protocol === "http:") &&
    url.username === "" &&
    url.password === ""
  );
});
// Apple's ten-character team and key ids.
const AppleId = type(/^[A-Z0-9]{10}$/);
const BundleId = type(/^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/).atMostLength(155);

/** The Google service account JSON key; only these fields are read. */
export const FcmServiceAccount = type({
  type: "'service_account'",
  project_id: /^[a-z][a-z0-9-]{4,61}[a-z0-9]$/,
  client_email: "string.email",
  private_key: type("string > 0").atMostLength(8192),
  token_uri: HttpUrl,
});
export type FcmServiceAccount = typeof FcmServiceAccount.infer;

// APNs needs all four values or none: without the Apple Developer Program (C112) there is no key, and
// APNs registrations answer platform_unavailable.
const Apns = type({
  "APNS_TEAM_ID?": "never",
  "APNS_KEY_ID?": "never",
  "APNS_PRIVATE_KEY?": "never",
  "APNS_TOPIC?": "never",
}).or({
  APNS_TEAM_ID: AppleId,
  APNS_KEY_ID: AppleId,
  APNS_PRIVATE_KEY: Base64Der,
  APNS_TOPIC: BundleId,
});

/**
 * The relay's whole configuration. It holds push-only credentials (C21): the
 * APNs signing key and the FCM service account send to this app's devices,
 * and the API's public key checks push capabilities. It holds no source
 * session, no decryption key and no API secret.
 */
export const Env = type(
  {
    PORT: Port,
    PRIVATE_PORT: Port,
    // Unset binds the public listener on every interface, as in production.
    "PUBLIC_HOST?": "string > 0",
    PRIVATE_HOST: type("string > 0").default("127.0.0.1"),
    SHUTDOWN_GRACE_MS: PositiveInteger,
    PUBLIC_ORIGIN: PublicOrigin,
    REGISTRATION_DB_URL: SingleLine,
    "REGISTRATION_DB_AUTH_TOKEN?": SingleLine,
    PUSH_CAPABILITY_PUBLIC_KEY: Base64Der,
    "APNS_TEAM_ID?": "string",
    "APNS_KEY_ID?": "string",
    "APNS_PRIVATE_KEY?": "string",
    "APNS_TOPIC?": "string",
    "FCM_SERVICE_ACCOUNT?": type("string.json.parse").to(FcmServiceAccount),
  },
  "&",
  Apns,
);
export type RelayEnv = typeof Env.infer;
