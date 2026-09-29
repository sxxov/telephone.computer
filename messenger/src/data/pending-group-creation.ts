import {
  CreatePaidGroup,
  type CreatePaidGroup as CreatePaidGroupInput,
} from "@telephone/contracts/control";
import { OpaqueId } from "@telephone/contracts/source";
import * as Crypto from "expo-crypto";
import * as SQLite from "expo-sqlite";

export class PendingGroupCreation {
  #db: SQLite.SQLiteDatabase;

  private constructor(db: wr<SQLite.SQLiteDatabase>) {
    this.#db = db;
  }

  static async open(): Promise<PendingGroupCreation> {
    const db = await SQLite.openDatabaseAsync("telephone-local.db");
    try {
      await db.execAsync(`CREATE TABLE IF NOT EXISTS pending_group_creation (
        control_origin TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        operation_id TEXT NOT NULL,
        name TEXT NOT NULL,
        PRIMARY KEY (control_origin, owner_id),
        CHECK (length(control_origin) > 0),
        CHECK (length(owner_id) > 0),
        CHECK (length(operation_id) > 0),
        CHECK (length(name) BETWEEN 1 AND 120)
      )`);
      return new PendingGroupCreation(db);
    } catch (error) {
      await db.closeAsync();
      throw error;
    }
  }

  async read(
    origin: string,
    ownerId: string,
  ): Promise<CreatePaidGroupInput | null> {
    const row = await this.#db.getFirstAsync<{
      operation_id: string;
      name: string;
    }>(
      `SELECT operation_id, name FROM pending_group_creation
        WHERE control_origin = ? AND owner_id = ?`,
      origin,
      OpaqueId.assert(ownerId),
    );
    return row === null
      ? null
      : CreatePaidGroup.assert({
          operationId: row.operation_id,
          name: row.name,
        });
  }

  async beginOrRead(
    origin: string,
    ownerId: string,
    proposedName: string,
  ): Promise<CreatePaidGroupInput> {
    const existing = await this.read(origin, ownerId);
    if (existing !== null) return existing;
    const intent = CreatePaidGroup.assert({
      operationId: Crypto.randomUUID(),
      name: proposedName.trim(),
    });
    await this.#db.runAsync(
      `INSERT OR IGNORE INTO pending_group_creation
        (control_origin, owner_id, operation_id, name)
        VALUES (?, ?, ?, ?)`,
      origin,
      OpaqueId.assert(ownerId),
      intent.operationId,
      intent.name,
    );
    const stored = await this.read(origin, ownerId);
    if (stored === null)
      throw new Error("Pending group creation was not saved");
    return stored;
  }

  async clear(
    origin: string,
    ownerId: string,
    operationId: string,
  ): Promise<void> {
    await this.#db.runAsync(
      `DELETE FROM pending_group_creation
        WHERE control_origin = ? AND owner_id = ? AND operation_id = ?`,
      origin,
      OpaqueId.assert(ownerId),
      OpaqueId.assert(operationId),
    );
  }

  async close(): Promise<void> {
    await this.#db.closeAsync();
  }
}
