import { digest } from "@server/common/platform/digest";
import { sql } from "kysely";
import type { ControlDb } from "../client";

type NoncePolicy = {
  /** How long a taken nonce is remembered: at least as long as a token carrying it is accepted. */
  ttlMs: number;
  /** Expired nonces purged per take, so the table stays bounded by the live ones. */
  purgeLimit: number;
};

/**
 * Takes a nonce: true the first time it is seen and false every time after, in
 * one statement on the control DB, so replicas and restarts share the answer
 * (P3-16). The nonce is single-use whether or not the sign-in that carried it
 * succeeds. Taking one also purges a bounded page of expired nonces.
 */
export async function takeAuthNonce(
  control: ControlDb,
  nonce: string,
  now: number,
  policy: r<NoncePolicy>,
  signal: AbortSignal,
): Promise<boolean> {
  const results = await control.withWriteRetry(
    () =>
      control.batch([
        sql`DELETE FROM auth_nonces WHERE nonce_digest IN (
          SELECT nonce_digest FROM auth_nonces WHERE expires_at <= ${now}
          ORDER BY expires_at LIMIT ${policy.purgeLimit})`,
        sql`INSERT INTO auth_nonces (nonce_digest, expires_at, created_at)
          VALUES (${digest("auth_nonce.v1", nonce)}, ${now + policy.ttlMs}, ${now})
          ON CONFLICT (nonce_digest) DO NOTHING
          RETURNING nonce_digest`,
      ]),
    signal,
  );
  return results[1]!.rows.length === 1;
}
