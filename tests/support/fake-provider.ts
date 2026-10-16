import type { DeleteAccount } from "@common/contracts/http/account";
import type { AuthProvider, SignInSocial } from "@common/contracts/http/auth";
import { createControlAuth } from "@server/api/auth/auth";
import {
  createIdTokenVerifier,
  type IdTokenAudiences,
  type IdTokenKeys,
  type IdTokenSource,
} from "@server/api/auth/id-token";
import { AUTH_NONCE_PURGE_BATCH, AUTH_NONCE_TTL_MS } from "@server/api/limits";
import type { ControlDb } from "@server/common/control-db/client";
import { takeAuthNonce } from "@server/common/control-db/queries/auth-nonces";
import { systemClock } from "@server/common/platform/clock";
import type { createLogger } from "@server/common/platform/logger";
import { type } from "arktype";
import {
  createLocalJWKSet,
  importJWK,
  SignJWT,
  type JSONWebKeySet,
  type JWK,
} from "jose";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { AUTH_TEST_ENV } from "./auth-harness-env";

const PublicFields = type({ n: "string", e: "string", kid: "string" });

// A synthetic Apple and Google for tests (P3-16). Its RSA key is a fixed test key that signs nothing real, so
// every test process can mint tokens and every API under test can trust the public half: the API takes the
// key set through the same `IdTokenSource` parameter production fills with the providers' published keys.
const privateJwk: JWK = JSON.parse(
  readFileSync(
    fileURLToPath(new URL("./fake-provider-key.json", import.meta.url)),
    "utf8",
  ),
);
const { n, e, kid } = PublicFields.assert(privateJwk);
/** The public half of the fake key, as a provider publishes its key set. */
export const FAKE_JWKS: JSONWebKeySet = {
  keys: [{ kty: "RSA", n, e, kid, alg: "RS256", use: "sig" }],
};

/** What the API under test is told its providers' client ids are (APPLE_CLIENT_IDS, GOOGLE_CLIENT_IDS). */
const FAKE_APPLE_CLIENT_ID = AUTH_TEST_ENV.APPLE_CLIENT_IDS;
const FAKE_GOOGLE_CLIENT_ID = AUTH_TEST_ENV.GOOGLE_CLIENT_IDS;
const AUDIENCES: Readonly<Record<AuthProvider, string>> = {
  apple: FAKE_APPLE_CLIENT_ID,
  google: FAKE_GOOGLE_CLIENT_ID,
};
const ISSUERS: Readonly<Record<AuthProvider, string>> = {
  apple: "https://appleid.apple.com",
  google: "https://accounts.google.com",
};

const fakeKeys: IdTokenKeys = {
  apple: createLocalJWKSet(FAKE_JWKS),
  google: createLocalJWKSet(FAKE_JWKS),
};
/** The fake providers' keys, timed by the real clock the way a provider issues tokens. */
export const FAKE_ID_TOKENS: IdTokenSource = {
  keys: fakeKeys,
  clock: systemClock,
};

/** A person at a provider: its subject is what the provider calls them, stable across sign-ins. */
export type FakeUser = {
  provider: AuthProvider;
  subject: string;
  email: string;
};

/** What a test changes in a token to make it wrong in one way. */
export type MintOptions = {
  /** The nonce the app sent; a fresh random one by default. */
  nonce?: string;
  /** The nonce claim, when it should differ from what the app sent. */
  claimedNonce?: string;
  audience?: string;
  issuer?: string;
  /** Epoch milliseconds the token was issued at; now by default. */
  issuedAtMs?: number;
  /** Seconds of life from issue; an hour, as providers issue them, by default. */
  lifetimeS?: number;
};

export function newNonce(): string {
  return randomBytes(32).toString("base64url");
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/** An identity token as the user's provider would sign it, and the nonce the app would send with it. */
export async function mintIdToken(
  user: r<FakeUser>,
  options: r<MintOptions> = {},
): Promise<{ token: string; nonce: string }> {
  const nonce = options.nonce ?? newNonce();
  const issuedAt = Math.floor((options.issuedAtMs ?? Date.now()) / 1000);
  const key = await importJWK(privateJwk, "RS256");
  const token = await new SignJWT({
    email: user.email,
    email_verified: true,
    nonce: options.claimedNonce ?? nonce,
  })
    .setProtectedHeader({ alg: "RS256", kid })
    .setIssuer(options.issuer ?? ISSUERS[user.provider])
    .setAudience(options.audience ?? AUDIENCES[user.provider])
    .setSubject(user.subject)
    .setIssuedAt(issuedAt)
    .setExpirationTime(issuedAt + (options.lifetimeS ?? 3600))
    .sign(key);
  return { token, nonce };
}

/**
 * The OpenID token Google's Pub/Sub signs a push with (P3-19): its issuer, an audience (the push endpoint's URL)
 * and the subscription's service account as the verified email.
 */
export async function mintPubSubToken(
  options: r<{
    audience: string;
    email: string;
    emailVerified?: boolean;
    issuedAtMs?: number;
    lifetimeS?: number;
  }>,
): Promise<string> {
  const issuedAt = Math.floor((options.issuedAtMs ?? Date.now()) / 1000);
  return new SignJWT({
    email: options.email,
    email_verified: options.emailVerified ?? true,
  })
    .setProtectedHeader({ alg: "RS256", kid })
    .setIssuer(ISSUERS.google)
    .setAudience(options.audience)
    .setSubject("pubsub-service-account")
    .setIssuedAt(issuedAt)
    .setExpirationTime(issuedAt + (options.lifetimeS ?? 3600))
    .sign(await importJWK(privateJwk, "RS256"));
}

/** The body of `POST /api/auth/sign-in/social` for the user. */
export async function signInBody(
  user: r<FakeUser>,
  options?: r<MintOptions>,
): Promise<SignInSocial> {
  const { token, nonce } = await mintIdToken(user, options);
  return { provider: user.provider, idToken: { token, nonce } };
}

/** The body of `DELETE /v2/me` confirming with the user's provider. */
export async function confirmationBody(
  user: r<FakeUser>,
  options?: r<MintOptions>,
): Promise<DeleteAccount> {
  const { token, nonce } = await mintIdToken(user, options);
  return { provider: user.provider, idToken: token, nonce };
}

type AuthRequest = (
  path: string,
  body?: r<Record<string, unknown>>,
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
) => Promise<Response>;

/** Signs the user in through the API with a fresh fake provider token: the new user's account, or the existing one. */
export async function signInAs(
  request: r<AuthRequest>,
  user: r<FakeUser>,
  options?: r<MintOptions>,
): Promise<Response> {
  return request("/api/auth/sign-in/social", await signInBody(user, options));
}

/** A static key-set server on 127.0.0.1 for an API run as its own process, set as its APPLE_JWKS_URL and GOOGLE_JWKS_URL. */
export function serveFakeJwks() {
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: () => Response.json(FAKE_JWKS),
  });
  return {
    url: `http://127.0.0.1:${server.port}/keys`,
    stop: () => server.stop(true),
  };
}

/**
 * What an end-to-end app build signs in with (UI-10): `GET /sign-in-token?provider=apple|google` answers a fresh
 * token of that provider's user and the nonce inside it, as the provider's native prompt would hand them to the app.
 * Bound to 127.0.0.1 only. The API trusts these tokens just as far as it trusts the key set (`serveFakeJwks`).
 */
export function serveFakeSignIn(
  users: r<Record<AuthProvider, FakeUser>>,
  port: number,
) {
  const server = Bun.serve({
    port,
    hostname: "127.0.0.1",
    fetch: async (request) => {
      const url = new URL(request.url);
      const provider = url.searchParams.get("provider");
      if (
        request.method !== "GET" ||
        url.pathname !== "/sign-in-token" ||
        (provider !== "apple" && provider !== "google")
      )
        return new Response("not found", { status: 404 });
      return Response.json(await mintIdToken(users[provider]));
    },
  });
  return { port: server.port, stop: () => server.stop(true) };
}

/** Better Auth on the control DB with the fake providers' keys and the API's own nonce record, as a test builds one replica's auth. */
export function createFakeProviderAuth(
  control: ControlDb,
  baseURL: string,
  logger: r<ReturnType<typeof createLogger>>,
  audiences: r<IdTokenAudiences> = {
    apple: [AUTH_TEST_ENV.APPLE_CLIENT_IDS],
    google: [AUTH_TEST_ENV.GOOGLE_CLIENT_IDS],
  },
) {
  const verifier = createIdTokenVerifier({
    source: FAKE_ID_TOKENS,
    audiences,
    takeNonce: (nonce, signal) =>
      takeAuthNonce(
        control,
        nonce,
        systemClock.now(),
        { ttlMs: AUTH_NONCE_TTL_MS, purgeLimit: AUTH_NONCE_PURGE_BATCH },
        signal,
      ),
    logger,
  });
  return createControlAuth(
    control,
    { baseURL, secret: AUTH_TEST_ENV.AUTH_SECRET },
    audiences,
    verifier,
    logger,
  );
}

/** The request `POST /api/auth/sign-in/social` receives for the user, to hand to an auth handler directly. */
export async function signInRequest(
  baseURL: string,
  user: r<FakeUser>,
  options?: r<MintOptions>,
): Promise<Request> {
  return new Request(`${baseURL}/api/auth/sign-in/social`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(await signInBody(user, options)),
  });
}
