import type { ControlSchema } from "@server/common/control-db/schema";
import { sql, type Kysely } from "kysely";

const TERMS = [
  "plan",
  "seats",
  "monthly_messages",
  "period_start",
  "period_end",
  "source",
] as const;

/**
 * Puts a migrated control database back as migration 0024 left it, by undoing 0025 (the plan terms of grants,
 * entitlements and store subscriptions), so a test can rewind further or run 0025 again.
 */
export async function rewindPlanTerms(
  db: Kysely<ControlSchema>,
): Promise<void> {
  for (const table of ["pilot_grants", "entitlements"])
    for (const column of TERMS)
      await sql`ALTER TABLE ${sql.table(table)} DROP COLUMN ${sql.ref(column)}`.execute(
        db,
      );
  for (const column of [
    "plan",
    "slot",
    "seats",
    "monthly_messages",
    "period_start",
    "period_end",
  ])
    await sql`ALTER TABLE store_subscriptions DROP COLUMN ${sql.ref(column)}`.execute(
      db,
    );
  await sql`DELETE FROM control_migrations WHERE name = '0025-plan-terms'`.execute(
    db,
  );
}
