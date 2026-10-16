import { takeAuthNonce } from "@server/common/control-db/queries/auth-nonces";
import type { ControlDb } from "@server/common/control-db/client";
import type { Clock } from "@server/common/platform/clock";
import type { createLogger } from "@server/common/platform/logger";
import type { Env } from "../env";
import { AUTH_NONCE_PURGE_BATCH, AUTH_NONCE_TTL_MS } from "../limits";
import { createControlAuth } from "./auth";
import { createIdTokenVerifier, type IdTokenSource } from "./id-token";

/**
 * Better Auth on the control DB, signing users in with the identity tokens Apple and Google issue (C126). A provider
 * whose client ids are empty is off. The token's keys and time come from `idTokens`; its nonce is recorded in the
 * control DB on the app's clock.
 */
export function createApiAuth(
  env: r<Env>,
  db: ControlDb,
  clock: Clock,
  idTokens: r<IdTokenSource>,
  logger: r<ReturnType<typeof createLogger>>,
) {
  const audiences = {
    apple: env.APPLE_CLIENT_IDS,
    google: env.GOOGLE_CLIENT_IDS,
  };
  const verifier = createIdTokenVerifier({
    source: idTokens,
    audiences,
    takeNonce: (nonce, signal) =>
      takeAuthNonce(
        db,
        nonce,
        clock.now(),
        { ttlMs: AUTH_NONCE_TTL_MS, purgeLimit: AUTH_NONCE_PURGE_BATCH },
        signal,
      ),
    logger,
  });
  return createControlAuth(
    db,
    { baseURL: env.AUTH_BASE_URL, secret: env.AUTH_SECRET },
    audiences,
    verifier,
    logger,
  );
}
