import { sql, type Kysely, type Migration } from "kysely";

// A pending plan change (BP-07, C134). A store subscription's plan changes at once on an upgrade and only with the
// renewal on a downgrade. Until then the store says which plan will renew, so the row keeps it and the app can show
// "changes to Team on 3 Nov". It is null while the plan renews as it is, and for a store that does not say.
export const pendingPlanMigration: Migration = {
  async up(db: Kysely<Record<string, unknown>>): Promise<void> {
    await sql`ALTER TABLE store_subscriptions ADD COLUMN pending_plan TEXT
      CHECK (pending_plan IN ('personal', 'team', 'company'))`.execute(db);
  },
};
