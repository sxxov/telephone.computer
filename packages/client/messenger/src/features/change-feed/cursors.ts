import { OpaqueId } from "@common/contracts/source";
import type { SqliteConnection } from "../../db/sqlite";

/** Whose feed: one per API origin and account. */
export type FeedScope = { origin: string; ownerId: string };

/** Where a feed reader keeps its cursor; tests may pass a fake. */
export interface CursorStore {
  read(scope: r<FeedScope>): Promise<string | null>;
  write(scope: r<FeedScope>, cursor: string): Promise<void>;
}

/**
 * Where this phone stands in each account's change feed (C120): the cursor
 * the API last returned, kept in the local database so the next start reads
 * on from it. The database opens on first use.
 */
export class ChangeCursors implements CursorStore {
  readonly #open: () => Promise<SqliteConnection>;

  constructor(open: () => Promise<SqliteConnection>) {
    this.#open = open;
  }

  async read(scope: r<FeedScope>): Promise<string | null> {
    const db = await this.#open();
    const row = await db.getFirstAsync<{ cursor: string }>(
      `SELECT cursor FROM change_feed_cursors
        WHERE control_origin = ? AND owner_id = ?`,
      scope.origin,
      OpaqueId.assert(scope.ownerId),
    );
    return row?.cursor ?? null;
  }

  async write(scope: r<FeedScope>, cursor: string): Promise<void> {
    const db = await this.#open();
    await db.runAsync(
      `INSERT INTO change_feed_cursors (control_origin, owner_id, cursor)
        VALUES (?, ?, ?)
        ON CONFLICT (control_origin, owner_id)
        DO UPDATE SET cursor = excluded.cursor`,
      scope.origin,
      OpaqueId.assert(scope.ownerId),
      cursor,
    );
  }
}
