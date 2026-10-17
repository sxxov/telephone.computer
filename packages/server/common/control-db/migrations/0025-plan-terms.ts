import { sql, type Kysely, type Migration } from "kysely";

// The terms an entitlement carries (BP-01, C134): its plan, seats, monthly messages and billing period, and where
// its money comes from. They are written when a Space's entitlement is made (from the grant that funds it) and when a
// store event changes the subscription that funds it. The numbers repeat the plan catalogue (contracts/plans.ts) as
// it was when this migration ran; later rows get the catalogue's values at write time.
const SOURCE = sql`TEXT NOT NULL DEFAULT 'operator' CHECK (source IN ('operator', 'store'))`;

/** The same four columns on a grant and on an entitlement. Rows that exist already ran without limits (pilot grants), so they get Company, the most generous plan. */
async function addTerms(db: Kysely<Record<string, unknown>>, table: string) {
  const name = sql.table(table);
  await sql`ALTER TABLE ${name} ADD COLUMN plan TEXT NOT NULL DEFAULT 'company'
    CHECK (plan IN ('personal', 'team', 'company', 'enterprise'))`.execute(db);
  await sql`ALTER TABLE ${name} ADD COLUMN seats INTEGER NOT NULL DEFAULT 100 CHECK (seats > 0)`.execute(
    db,
  );
  await sql`ALTER TABLE ${name} ADD COLUMN monthly_messages INTEGER NOT NULL DEFAULT 5000000
    CHECK (monthly_messages > 0)`.execute(db);
  // A store billing period. Null for an operator grant, which uses UTC calendar months.
  await sql`ALTER TABLE ${name} ADD COLUMN period_start INTEGER`.execute(db);
  await sql`ALTER TABLE ${name} ADD COLUMN period_end INTEGER`.execute(db);
  await sql`ALTER TABLE ${name} ADD COLUMN source ${SOURCE}`.execute(db);
}

export const planTermsMigration: Migration = {
  async up(db: Kysely<Record<string, unknown>>): Promise<void> {
    await addTerms(db, "pilot_grants");
    await addTerms(db, "entitlements");
    // The plan and slot of the product a store subscription is for, the seats and messages the catalogue gave that
    // plan, and the billing period of its latest event: the terms it writes to the Spaces it funds. A
    // subscription that exists already was bought through the one flat product, which is a Personal plan in slot 1.
    await sql`ALTER TABLE store_subscriptions ADD COLUMN plan TEXT NOT NULL DEFAULT 'personal'
      CHECK (plan IN ('personal', 'team', 'company'))`.execute(db);
    await sql`ALTER TABLE store_subscriptions ADD COLUMN slot INTEGER NOT NULL DEFAULT 1
      CHECK (slot >= 1)`.execute(db);
    await sql`ALTER TABLE store_subscriptions ADD COLUMN seats INTEGER NOT NULL DEFAULT 1 CHECK (seats > 0)`.execute(
      db,
    );
    await sql`ALTER TABLE store_subscriptions ADD COLUMN monthly_messages INTEGER NOT NULL DEFAULT 50000
      CHECK (monthly_messages > 0)`.execute(db);
    await sql`ALTER TABLE store_subscriptions ADD COLUMN period_start INTEGER NOT NULL DEFAULT 0`.execute(
      db,
    );
    await sql`ALTER TABLE store_subscriptions ADD COLUMN period_end INTEGER NOT NULL DEFAULT 0`.execute(
      db,
    );
    await sql`UPDATE store_subscriptions SET period_end = access_until,
      period_start = access_until - 30 * 24 * 60 * 60 * 1000`.execute(db);
    // What a store subscription minted or funds is store-funded, with the Personal terms its subscription has.
    await sql`UPDATE pilot_grants SET source = 'store', plan = 'personal', seats = 1, monthly_messages = 50000,
      period_start = (SELECT sub.period_start FROM store_subscriptions AS sub WHERE sub.grant_id = pilot_grants.id),
      period_end = (SELECT sub.period_end FROM store_subscriptions AS sub WHERE sub.grant_id = pilot_grants.id)
      WHERE id IN (SELECT grant_id FROM store_subscriptions WHERE grant_id IS NOT NULL)`.execute(
      db,
    );
    await sql`UPDATE entitlements SET source = 'store', plan = 'personal', seats = 1, monthly_messages = 50000,
      period_start = (SELECT sub.period_start FROM store_subscriptions AS sub
        WHERE sub.grant_id = entitlements.grant_id OR sub.group_id = entitlements.group_id
        ORDER BY sub.event_at DESC LIMIT 1),
      period_end = (SELECT sub.period_end FROM store_subscriptions AS sub
        WHERE sub.grant_id = entitlements.grant_id OR sub.group_id = entitlements.group_id
        ORDER BY sub.event_at DESC LIMIT 1)
      WHERE grant_id IN (SELECT grant_id FROM store_subscriptions WHERE grant_id IS NOT NULL)
        OR group_id IN (SELECT group_id FROM store_subscriptions WHERE group_id IS NOT NULL)`.execute(
      db,
    );
  },
};
