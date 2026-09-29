import {
  ChangeChatSelection,
  type ChangeChatSelection as ChangeChatSelectionInput,
} from "@telephone/contracts/control";
import { OpaqueId } from "@telephone/contracts/source";
import * as Crypto from "expo-crypto";
import * as SQLite from "expo-sqlite";

export class PendingChatSelection {
  #db: SQLite.SQLiteDatabase;

  private constructor(db: wr<SQLite.SQLiteDatabase>) {
    this.#db = db;
  }

  static async open(): Promise<PendingChatSelection> {
    const db = await SQLite.openDatabaseAsync("telephone-local.db");
    try {
      await db.execAsync(`CREATE TABLE IF NOT EXISTS pending_chat_selection (
        control_origin TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        group_id TEXT NOT NULL,
        operation_id TEXT NOT NULL,
        payload TEXT NOT NULL,
        PRIMARY KEY (control_origin, owner_id, group_id),
        CHECK (length(control_origin) > 0),
        CHECK (length(owner_id) > 0),
        CHECK (length(group_id) > 0),
        CHECK (length(operation_id) > 0),
        CHECK (length(payload) BETWEEN 1 AND 1048576)
      )`);
      return new PendingChatSelection(db);
    } catch (error) {
      await db.closeAsync();
      throw error;
    }
  }

  async read(
    origin: string,
    ownerId: string,
    groupId: string,
  ): Promise<ChangeChatSelectionInput | null> {
    const row = await this.#db.getFirstAsync<{ payload: string }>(
      `SELECT payload FROM pending_chat_selection
        WHERE control_origin = ? AND owner_id = ? AND group_id = ?`,
      origin,
      OpaqueId.assert(ownerId),
      OpaqueId.assert(groupId),
    );
    return row === null
      ? null
      : ChangeChatSelection.assert(JSON.parse(row.payload));
  }

  async beginOrRead(
    origin: string,
    ownerId: string,
    groupId: string,
    proposed: r<Omit<ChangeChatSelectionInput, "operationId">>,
  ): Promise<ChangeChatSelectionInput> {
    const existing = await this.read(origin, ownerId, groupId);
    if (existing !== null) return existing;
    const intent = ChangeChatSelection.assert({
      ...proposed,
      operationId: Crypto.randomUUID(),
    });
    await this.#db.runAsync(
      `INSERT OR IGNORE INTO pending_chat_selection
        (control_origin, owner_id, group_id, operation_id, payload)
        VALUES (?, ?, ?, ?, ?)`,
      origin,
      OpaqueId.assert(ownerId),
      OpaqueId.assert(groupId),
      intent.operationId,
      JSON.stringify(intent),
    );
    const stored = await this.read(origin, ownerId, groupId);
    if (stored === null)
      throw new Error("Pending chat selection was not saved");
    return stored;
  }

  async clear(
    origin: string,
    ownerId: string,
    groupId: string,
    operationId: string,
  ): Promise<void> {
    await this.#db.runAsync(
      `DELETE FROM pending_chat_selection
        WHERE control_origin = ? AND owner_id = ?
          AND group_id = ? AND operation_id = ?`,
      origin,
      OpaqueId.assert(ownerId),
      OpaqueId.assert(groupId),
      OpaqueId.assert(operationId),
    );
  }

  async close(): Promise<void> {
    await this.#db.closeAsync();
  }
}
