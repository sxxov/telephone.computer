import { sql, type Kysely, type Migration } from "kysely";

export const storeBillingMigration: Migration = {
  async up(db: Kysely<Record<string, unknown>>): Promise<void> {
    // One App Store or Google Play subscription (P3-19, C129). `store_ref` is Apple's original transaction id or the
    // Play purchase token; the store's own account id inside the verified proof names `tenant_id`, the payer. The
    // state and `access_until` come from the store's latest event (`event_at` is that event's signed time, so an
    // older event arriving late never undoes a newer one). `group_id` is the Space it funds when the owner bought
    // it for an existing one; otherwise `grant_id` is the grant the subscription minted, which creating the Space
    // consumes, and the Space is the one that grant was consumed by. `checked_at` is when the sweep last asked the
    // store about it. No proof, token or key is kept beyond `store_ref`, which the sweep needs to ask the store.
    await sql`CREATE TABLE store_subscriptions (
      id TEXT NOT NULL PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 128),
      store TEXT NOT NULL CHECK (store IN ('app_store', 'google_play')),
      store_ref TEXT NOT NULL CHECK (length(store_ref) BETWEEN 1 AND 2048),
      tenant_id TEXT NOT NULL CHECK (length(tenant_id) > 0),
      product_id TEXT NOT NULL CHECK (length(product_id) BETWEEN 1 AND 256),
      state TEXT NOT NULL CHECK (state IN ('active', 'grace', 'lapsed', 'refunded', 'revoked')),
      access_until INTEGER NOT NULL,
      event_at INTEGER NOT NULL,
      group_id TEXT REFERENCES groups (id),
      grant_id TEXT UNIQUE,
      checked_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE (store, store_ref)
    )`.execute(db);
    // A user's subscriptions, paged by id.
    await sql`CREATE INDEX store_subscriptions_tenant
      ON store_subscriptions (tenant_id, id)`.execute(db);
    // A Space's subscriptions (the ones bought for it directly).
    await sql`CREATE INDEX store_subscriptions_group
      ON store_subscriptions (group_id) WHERE group_id IS NOT NULL`.execute(db);
    // The sweep takes subscriptions whose paid period ended, least recently asked first.
    await sql`CREATE INDEX store_subscriptions_due
      ON store_subscriptions (access_until, checked_at)
      WHERE state IN ('active', 'grace')`.execute(db);
    // Notification ids already applied, so a redelivery is recognised (Apple's notification uuid, Google's Pub/Sub
    // message id). The sweep removes old ones: both stores stop retrying within days.
    await sql`CREATE TABLE store_events (
      store TEXT NOT NULL CHECK (store IN ('app_store', 'google_play')),
      event_id TEXT NOT NULL CHECK (length(event_id) BETWEEN 1 AND 256),
      received_at INTEGER NOT NULL,
      PRIMARY KEY (store, event_id)
    )`.execute(db);
    await sql`CREATE INDEX store_events_received ON store_events (received_at)`.execute(
      db,
    );
    // The end of a paused Space's recovery period (C38, C49): 30 days after its paid access ended. Until then a
    // renewed subscription restores it; after it the expiry sweep deletes the Space like an owner's deletion.
    await sql`ALTER TABLE groups ADD COLUMN recovery_until INTEGER
      CHECK (recovery_until IS NULL OR status = 'paused')`.execute(db);
    await sql`CREATE INDEX groups_recovery ON groups (recovery_until)
      WHERE status = 'paused' AND deleted_at IS NULL`.execute(db);
  },
};
