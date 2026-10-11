import {
  canonicalChatKey,
  OpaqueId,
  SafeNonnegativeRevision,
  SourceMessageRef,
  SourceNetwork,
} from "@telephone/contracts/source";
import { type } from "arktype";
import type { SQLiteDatabase } from "expo-sqlite";
import type { ComposerDraft } from "./drafts";

export interface DraftPersistence {
  load(): Promise<readonly { key: unknown; body: unknown }[]>;
  save(key: string, draft: r<ComposerDraft>): Promise<void>;
  remove(key: string): Promise<void>;
}

const StoredDraft = type({
  "+": "reject",
  text: "string",
  revision: SafeNonnegativeRevision,
  activeGroupId: "string | null",
  viewRevision: SafeNonnegativeRevision,
  "replyTo?": SourceMessageRef,
});
const StoredKey = type(["string > 0", "string"]);
const StoredChatKey = type([
  SourceNetwork,
  OpaqueId,
  OpaqueId.or("null"),
  OpaqueId,
]);

export function parseStoredDraft(
  row: r<{ key: unknown; body: unknown }>,
): { key: string; draft: ComposerDraft } | null {
  if (typeof row.key !== "string" || typeof row.body !== "string") return null;
  try {
    const key: unknown = JSON.parse(row.key);
    const draft: unknown = JSON.parse(row.body);
    if (!StoredKey.allows(key) || !StoredDraft.allows(draft)) return null;
    const chat: unknown = JSON.parse(key[1]);
    if (!StoredChatKey.allows(chat)) return null;
    const chatKey = canonicalChatKey({
      network: chat[0],
      accountId: chat[1],
      ...(chat[2] === null ? {} : { realmId: chat[2] }),
      conversationId: chat[3],
    });
    if (
      key[1] !== chatKey ||
      row.key !== JSON.stringify(key) ||
      (draft.replyTo !== undefined &&
        canonicalChatKey(draft.replyTo.chat) !== chatKey)
    )
      return null;
    return { key: row.key, draft };
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

export class SQLiteDraftPersistence implements DraftPersistence {
  #db: SQLiteDatabase;

  private constructor(db: wr<SQLiteDatabase>) {
    this.#db = db;
  }

  static async open(): Promise<SQLiteDraftPersistence> {
    const { openDatabaseAsync } = await import("expo-sqlite");
    const db = await openDatabaseAsync("telephone-local.db");
    try {
      await db.execAsync(`PRAGMA journal_mode = WAL;
        PRAGMA foreign_keys = ON;
        CREATE TABLE IF NOT EXISTS composer_drafts (
          draft_key TEXT PRIMARY KEY,
          body TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );`);
      return new SQLiteDraftPersistence(db);
    } catch (error) {
      await db.closeAsync();
      throw error;
    }
  }

  async load(): Promise<readonly { key: unknown; body: unknown }[]> {
    return this.#db.getAllAsync<{ key: unknown; body: unknown }>(
      "SELECT draft_key AS key, body FROM composer_drafts",
    );
  }

  async save(key: string, draft: r<ComposerDraft>): Promise<void> {
    await this.#db.runAsync(
      `INSERT INTO composer_drafts (draft_key, body, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(draft_key) DO UPDATE SET
          body = excluded.body, updated_at = excluded.updated_at`,
      key,
      JSON.stringify(draft),
      new Date().toISOString(),
    );
  }

  async remove(key: string): Promise<void> {
    await this.#db.runAsync(
      "DELETE FROM composer_drafts WHERE draft_key = ?",
      key,
    );
  }

  async close(): Promise<void> {
    await this.#db.closeAsync();
  }
}
