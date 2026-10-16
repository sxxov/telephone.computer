import type { AuthProvider } from "@common/contracts/http/auth";
import type { Clock } from "@server/common/platform/clock";
import type { createLogger } from "@server/common/platform/logger";
import {
  createRemoteJWKSet,
  errors,
  jwtVerify,
  type JWTVerifyGetKey,
} from "jose";
import { createHash } from "node:crypto";
import {
  AUTH_ID_TOKEN_CLOCK_TOLERANCE_S,
  AUTH_ID_TOKEN_MAX_AGE_S,
  AUTH_JWKS_CACHE_MS,
  AUTH_JWKS_COOLDOWN_MS,
  AUTH_JWKS_TIMEOUT_MS,
} from "../limits";

/**
 * Where a token's keys and time come from. The provider issues a token in real time, so its clock is not the
 * app's job clock, which tests step by hand; production passes the system clock for both.
 */
export type IdTokenSource = { keys: IdTokenKeys; clock: Clock };

/** A provider's signing keys, as jose reads them: one resolver per provider, local in tests and remote in production. */
export type IdTokenKeys = Readonly<Record<AuthProvider, JWTVerifyGetKey>>;
/** The client ids a provider's tokens may be issued to (their `aud`); none leaves the provider off. */
export type IdTokenAudiences = Readonly<
  Record<AuthProvider, readonly string[]>
>;

/** Why a token was not accepted; logged as the refusal's code, never the token. */
export type IdTokenRefusal =
  | "provider_off"
  | "invalid_token"
  | "expired"
  | "wrong_claims"
  | "nonce_mismatch"
  | "nonce_reused";

export type IdTokenCheck =
  | { kind: "verified"; subject: string }
  | { kind: "refused"; reason: IdTokenRefusal };

/** The issuers each provider signs its identity tokens as. */
const ISSUERS: Readonly<Record<AuthProvider, string[]>> = {
  apple: ["https://appleid.apple.com"],
  google: ["https://accounts.google.com", "accounts.google.com"],
};
/** Both providers sign with RS256; nothing else is accepted, so a token cannot choose a weaker algorithm. */
const ALGORITHMS = ["RS256"];
const REQUIRED_CLAIMS = ["iss", "aud", "sub", "exp", "iat", "nonce"];

/** Production keys: each provider's published set, cached in memory and fetched again on an unknown key id. */
export function createRemoteKeys(
  urls: r<Record<AuthProvider, string>>,
): IdTokenKeys {
  const remote = (url: string) =>
    createRemoteJWKSet(new URL(url), {
      timeoutDuration: AUTH_JWKS_TIMEOUT_MS,
      cooldownDuration: AUTH_JWKS_COOLDOWN_MS,
      cacheMaxAge: AUTH_JWKS_CACHE_MS,
    });
  return { apple: remote(urls.apple), google: remote(urls.google) };
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/** The refusal a token's own fault maps to, or null when the error is not about the token (then it is thrown). */
function tokenFault(error: unknown): IdTokenRefusal | null {
  if (error instanceof errors.JWTExpired) return "expired";
  if (error instanceof errors.JWTClaimValidationFailed)
    // The issue time is checked against the maximum age, so a stale token is an expired one.
    return error.claim === "iat" ? "expired" : "wrong_claims";
  if (
    error instanceof errors.JWSSignatureVerificationFailed ||
    error instanceof errors.JWKSNoMatchingKey ||
    error instanceof errors.JWKSMultipleMatchingKeys ||
    error instanceof errors.JOSEAlgNotAllowed ||
    error instanceof errors.JWSInvalid ||
    error instanceof errors.JWTInvalid
  )
    return "invalid_token";
  return null;
}

type VerifierOptions = {
  source: IdTokenSource;
  audiences: IdTokenAudiences;
  /** Takes the nonce: true the first time and false after (the control DB's single-use record). */
  takeNonce: (nonce: string, signal: AbortSignal) => Promise<boolean>;
  logger: ReturnType<typeof createLogger>;
};

/**
 * Checks a provider's identity token the way a native sign-in returns it (P3-16, C126): the signature against
 * the provider's keys, the issuer, the audience, the expiry, an issue time within five minutes, the nonce
 * the app sent, and that the nonce was not used before. The keys and the clock are injected, so tests sign
 * with their own key and no production path is bypassed. A refusal is a result; a failure to reach the
 * provider's keys, or the database, is thrown.
 */
export function createIdTokenVerifier(options: r<VerifierOptions>) {
  const refuse = (
    provider: AuthProvider,
    reason: IdTokenRefusal,
  ): IdTokenCheck => {
    options.logger.warn("auth.id_token_refused", {
      kind: provider,
      code: reason,
    });
    return { kind: "refused", reason };
  };
  return {
    verify: async (
      provider: AuthProvider,
      token: string,
      nonce: string,
      signal: AbortSignal,
    ): Promise<IdTokenCheck> => {
      const audience = options.audiences[provider];
      if (audience.length === 0) return refuse(provider, "provider_off");
      let claims;
      try {
        ({ payload: claims } = await jwtVerify(
          token,
          options.source.keys[provider],
          {
            algorithms: ALGORITHMS,
            issuer: ISSUERS[provider],
            audience: [...audience],
            maxTokenAge: AUTH_ID_TOKEN_MAX_AGE_S,
            clockTolerance: AUTH_ID_TOKEN_CLOCK_TOLERANCE_S,
            currentDate: new Date(options.source.clock.now()),
            requiredClaims: REQUIRED_CLAIMS,
          },
        ));
      } catch (error) {
        const reason = tokenFault(error);
        if (reason === null) throw error;
        return refuse(provider, reason);
      }
      // Apple and Google put the nonce in the token as sent; the SHA-256 form is what a client that hashes it
      // first (Firebase's pattern) sends.
      if (claims.nonce !== nonce && claims.nonce !== sha256Hex(nonce))
        return refuse(provider, "nonce_mismatch");
      if (typeof claims.sub !== "string")
        return refuse(provider, "wrong_claims");
      if (!(await options.takeNonce(nonce, signal)))
        return refuse(provider, "nonce_reused");
      return { kind: "verified", subject: claims.sub };
    },
  };
}
export type IdTokenVerifier = ReturnType<typeof createIdTokenVerifier>;
