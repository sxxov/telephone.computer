import {
  ChangeChatSelection,
  type ChangeChatSelection as ChangeChatSelectionInput,
} from "@common/contracts/control";
import { OpaqueId } from "@common/contracts/source";
import * as Crypto from "expo-crypto";
import { localDatabase } from "../db/local";
import type { SqliteConnection } from "../db/sqlite";

export class PendingChatSelection {
  readonly #db: SqliteConnection;

  constructor(db: SqliteConnection) {
    this.#db = db;
  }

  /** Uses the app's local database. */
  static async open(): Promise<PendingChatSelection> {
    return new PendingChatSelection(await localDatabase());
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
}
