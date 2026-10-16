import { sql, type Kysely, type Migration } from "kysely";

export const inviteLinksAndIconsMigration: Migration = {
  async up(db: Kysely<Record<string, unknown>>): Promise<void> {
    // A Space's icon (P3-21): a preset glyph and colour, as the keys the app maps to its own glyphs and tints, set
    // together or not at all. The keys are checked by the API contract, not here: a new glyph is then a contract
    // change, not a rebuild of the table every other table references.
    await sql`ALTER TABLE groups ADD COLUMN icon_glyph TEXT
      CHECK (icon_glyph IS NULL OR length(icon_glyph) BETWEEN 1 AND 32)`.execute(
      db,
    );
    await sql`ALTER TABLE groups ADD COLUMN icon_color TEXT
      CHECK (icon_color IS NULL OR (length(icon_color) BETWEEN 1 AND 32 AND icon_glyph IS NOT NULL))`.execute(
      db,
    );
    // A Space invite link: anyone holding its token joins as a member until it expires, is revoked or has admitted
    // `max_uses` people. Only the token's hash is stored, so a link cannot be shown again after it was made.
    await sql`CREATE TABLE group_invite_links (
      id TEXT NOT NULL PRIMARY KEY,
      group_id TEXT NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
      created_by TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64),
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL CHECK (expires_at > created_at),
      max_uses INTEGER NOT NULL CHECK (max_uses > 0),
      revoked_at INTEGER
    )`.execute(db);
    // The Space screen lists a group's links newest first, and disposal removes a deleted group's a batch at a time.
    await sql`CREATE INDEX group_invite_links_group
      ON group_invite_links (group_id, id)`.execute(db);
    // The people a link admitted. A person is admitted once per link, so a member who left or was removed cannot
    // rejoin with the same link, like an email invitation that was already used; the rows are the link's uses.
    await sql`CREATE TABLE group_link_joins (
      link_id TEXT NOT NULL REFERENCES group_invite_links (id) ON DELETE CASCADE,
      tenant_id TEXT NOT NULL,
      joined_at INTEGER NOT NULL,
      PRIMARY KEY (link_id, tenant_id)
    )`.execute(db);
    // An account deletion removes the rows that name the user.
    await sql`CREATE INDEX group_link_joins_tenant
      ON group_link_joins (tenant_id)`.execute(db);
    await sql`CREATE INDEX group_invite_links_creator
      ON group_invite_links (created_by)`.execute(db);
  },
};
