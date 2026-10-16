import { sql, type Kysely, type Migration } from "kysely";

export const authNoncesMigration: Migration = {
  async up(db: Kysely<Record<string, unknown>>): Promise<void> {
    // The nonces a provider identity token carried (P3-16, C126). A nonce is accepted once: the row is the
    // claim, so two replicas racing on one token cannot both sign in. Only its digest is stored.
    await sql`CREATE TABLE auth_nonces (
      nonce_digest TEXT PRIMARY KEY NOT NULL
        CHECK (length(nonce_digest) = 64 AND nonce_digest NOT GLOB '*[^0-9a-f]*'),
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      CHECK (expires_at > created_at)
    )`.execute(db);
    // Taking a nonce purges a bounded page of expired ones, oldest first.
    await sql`CREATE INDEX auth_nonces_expiry ON auth_nonces (expires_at)`.execute(
      db,
    );
    // Email sign-in is gone, and with it the mail jobs that carried verification and reset links.
    await sql`DROP INDEX jobs_email_recipient`.execute(db);
    await sql`DELETE FROM jobs WHERE kind = 'send_email'`.execute(db);
  },
};
