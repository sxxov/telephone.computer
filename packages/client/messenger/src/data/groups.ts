import {
  canonicalChatKey,
  CanonicalChatRef,
  OpaqueId,
} from "@common/contracts/source";
import type { SqliteConnection } from "../db/sqlite";
import { LOCAL_FILTER_MEMBER_PAGE } from "../limits";

/** The built-in view of every chat on this phone; it cannot be deleted (C46). */
export const ALL_CHATS_ID = "all-chats";

export interface LocalChatFilter {
  id: string;
  name: string;
  kind: "all" | "filter";
}

/**
 * Free groups: chat filters that live only on this phone (C29). They never
 * reach the server, so they survive signing in and out.
 */
export class LocalGroups {
  readonly #db: SqliteConnection;

  constructor(db: SqliteConnection) {
    this.#db = db;
  }

  /** All Chats first, then the filters in the order they were made. */
  async list(ownerId: string): Promise<LocalChatFilter[]> {
    const owner = OpaqueId.assert(ownerId);
    const rows = await this.#db.getAllAsync<{ id: string; name: string }>(
      `SELECT id, name FROM local_chat_filters
        WHERE owner_id = ? ORDER BY created_at, rowid`,
      owner,
    );
    return [
      { id: ALL_CHATS_ID, name: "All Chats", kind: "all" },
      ...rows.map((row: r<(typeof rows)[number]>) => ({
        id: row.id,
        name: row.name,
        kind: "filter" as const,
      })),
    ];
  }

  async create(ownerId: string, proposedName: string): Promise<string> {
    const owner = OpaqueId.assert(ownerId);
    const name = proposedName.trim();
    if (name.length === 0 || name.length > 120) {
      throw new Error("Local filter name must be between 1 and 120 characters");
    }
    // SQLite draws the 128-bit id from the OS entropy it is seeded with.
    const row = await this.#db.getFirstAsync<{ id: string }>(
      `INSERT INTO local_chat_filters (owner_id, id, name, created_at)
        VALUES (?, lower(hex(randomblob(16))), ?, ?) RETURNING id`,
      owner,
      name,
      new Date().toISOString(),
    );
    if (row === null) throw new Error("Local filter was not saved");
    return row.id;
  }

  async delete(
    ownerId: string,
    filterId: string,
  ): Promise<"deleted" | "not_found" | "all_chats"> {
    if (filterId === ALL_CHATS_ID) return "all_chats";
    const result = await this.#db.runAsync(
      `DELETE FROM local_chat_filters WHERE owner_id = ? AND id = ?`,
      OpaqueId.assert(ownerId),
      OpaqueId.assert(filterId),
    );
    // One row at most matches; some drivers also count the cascaded members.
    return result.changes > 0 ? "deleted" : "not_found";
  }

  async setIncluded(
    ownerId: string,
    filterId: string,
    chat: r<CanonicalChatRef>,
    included: boolean,
  ): Promise<"changed" | "not_found" | "all_chats"> {
    if (filterId === ALL_CHATS_ID) return "all_chats";
    const owner = OpaqueId.assert(ownerId);
    const filter = OpaqueId.assert(filterId);
    const key = canonicalChatKey(CanonicalChatRef.assert(chat));
    let result: "changed" | "not_found" = "not_found";
    await this.#db.withExclusiveTransactionAsync(
      async (txn: SqliteConnection) => {
        const row = await txn.getFirstAsync<{ id: string }>(
          `SELECT id FROM local_chat_filters WHERE owner_id = ? AND id = ?`,
          owner,
          filter,
        );
        if (row === null) return;
        await txn.runAsync(
          included
            ? `INSERT OR IGNORE INTO local_chat_filter_members
                (owner_id, filter_id, chat_key) VALUES (?, ?, ?)`
            : `DELETE FROM local_chat_filter_members
                WHERE owner_id = ? AND filter_id = ? AND chat_key = ?`,
          owner,
          filter,
          key,
        );
        result = "changed";
      },
    );
    return result;
  }

  /**
   * The canonical keys of the chats in a filter, read a page at a time. A
   * person adds each chat by hand, so a filter stays small enough to hold.
   */
  async memberKeys(ownerId: string, filterId: string): Promise<Set<string>> {
    const owner = OpaqueId.assert(ownerId);
    const filter = OpaqueId.assert(filterId);
    const keys = new Set<string>();
    let after = "";
    for (;;) {
      const rows = await this.#db.getAllAsync<{ chat_key: string }>(
        `SELECT chat_key FROM local_chat_filter_members
          WHERE owner_id = ? AND filter_id = ? AND chat_key > ?
          ORDER BY chat_key LIMIT ?`,
        owner,
        filter,
        after,
        LOCAL_FILTER_MEMBER_PAGE,
      );
      for (const row of rows) keys.add(row.chat_key);
      const last = rows.at(-1);
      if (last === undefined || rows.length < LOCAL_FILTER_MEMBER_PAGE)
        return keys;
      after = last.chat_key;
    }
  }
}
