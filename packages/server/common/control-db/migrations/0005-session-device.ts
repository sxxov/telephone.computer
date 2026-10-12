import { sql, type Kysely, type Migration } from "kysely";

export const sessionDeviceMigration: Migration = {
  async up(db: Kysely<Record<string, unknown>>): Promise<void> {
    await sql`ALTER TABLE session ADD COLUMN device_id TEXT REFERENCES devices (id)`.execute(
      db,
    );
  },
};
