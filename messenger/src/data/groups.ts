import {
  canonicalChatKey,
  CanonicalChatRef,
  OpaqueId,
} from "@telephone/contracts/source";
import * as Crypto from "expo-crypto";
import * as SQLite from "expo-sqlite";

export const ALL_CHATS_ID = "all-chats";

export interface LocalChatFilter {
  id: string;
  name: string;
  kind: "all" | "filter";
}

export class LocalGroups {
  #db: SQLite.SQLiteDatabase;

  private constructor(db: wr<SQLite.SQLiteDatabase>) {
    this.#db = db;
  }

  static async open(): Promise<LocalGroups> {
    const db = await SQLite.openDatabaseAsync("telephone-local.db");
    try {
      await db.execAsync(`PRAGMA journal_mode = WAL;
        PRAGMA foreign_keys = ON;
        CREATE TABLE IF NOT EXISTS local_chat_filters (
          owner_id TEXT NOT NULL,
          id TEXT NOT NULL,
          name TEXT NOT NULL,
          created_at TEXT NOT NULL,
          PRIMARY KEY (owner_id, id),
          CHECK (length(name) BETWEEN 1 AND 120)
        );
        CREATE TABLE IF NOT EXISTS local_chat_filter_members (
          owner_id TEXT NOT NULL,
          filter_id TEXT NOT NULL,
          chat_key TEXT NOT NULL,
          PRIMARY KEY (owner_id, filter_id, chat_key),
          FOREIGN KEY (owner_id, filter_id)
            REFERENCES local_chat_filters (owner_id, id) ON DELETE CASCADE
        );`);
      return new LocalGroups(db);
    } catch (error) {
      await db.closeAsync();
      throw error;
    }
  }

  async list(ownerId: string): Promise<LocalChatFilter[]> {
    const owner = OpaqueId.assert(ownerId);
    const rows = await this.#db.getAllAsync<{ id: string; name: string }>(
      `SELECT id, name FROM local_chat_filters
        WHERE owner_id = ? ORDER BY created_at, id`,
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
    const id = Crypto.randomUUID();
    await this.#db.runAsync(
      `INSERT INTO local_chat_filters (owner_id, id, name, created_at)
        VALUES (?, ?, ?, ?)`,
      owner,
      id,
      name,
      new Date().toISOString(),
    );
    return id;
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
    return result.changes === 1 ? "deleted" : "not_found";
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
      async (txn: wr<SQLite.SQLiteDatabase>) => {
        const row = await txn.getFirstAsync<{ id: string }>(
          `SELECT id FROM local_chat_filters WHERE owner_id = ? AND id = ?`,
          owner,
          filter,
        );
        if (row === null) return;
        if (included) {
          await txn.runAsync(
            `INSERT OR IGNORE INTO local_chat_filter_members
            (owner_id, filter_id, chat_key) VALUES (?, ?, ?)`,
            owner,
            filter,
            key,
          );
        } else {
          await txn.runAsync(
            `DELETE FROM local_chat_filter_members
            WHERE owner_id = ? AND filter_id = ? AND chat_key = ?`,
            owner,
            filter,
            key,
          );
        }
        result = "changed";
      },
    );
    return result;
  }

  async includes(
    ownerId: string,
    filterId: string,
    chat: r<CanonicalChatRef>,
  ): Promise<boolean> {
    if (filterId === ALL_CHATS_ID) return true;
    const row = await this.#db.getFirstAsync<{ chat_key: string }>(
      `SELECT chat_key FROM local_chat_filter_members
        WHERE owner_id = ? AND filter_id = ? AND chat_key = ?`,
      OpaqueId.assert(ownerId),
      OpaqueId.assert(filterId),
      canonicalChatKey(CanonicalChatRef.assert(chat)),
    );
    return row !== null;
  }

  async close(): Promise<void> {
    await this.#db.closeAsync();
  }
}
