import { sql, type Kysely, type Migration } from "kysely";

export const deviceDetailsMigration: Migration = {
  async up(db: Kysely<Record<string, unknown>>): Promise<void> {
    // What Settings shows of each phone (M13): the model the app reported ("Pixel 8"; none when the app has no
    // source for it) and when the device was last heard from. A device is last active when it registered, so
    // existing rows start there; the API then moves it forward at most once per touch window.
    await sql`ALTER TABLE devices ADD COLUMN model TEXT
      CHECK (model IS NULL OR length(model) BETWEEN 1 AND 64)`.execute(db);
    await sql`ALTER TABLE devices ADD COLUMN last_active_at INTEGER NOT NULL DEFAULT 0
      CHECK (last_active_at >= 0)`.execute(db);
    await sql`UPDATE devices SET last_active_at = created_at`.execute(db);
  },
};
