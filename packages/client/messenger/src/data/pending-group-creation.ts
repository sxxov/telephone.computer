import {
  CreatePaidGroup,
  type CreatePaidGroup as CreatePaidGroupInput,
} from "@common/contracts/control";
import { OpaqueId } from "@common/contracts/source";
import * as Crypto from "expo-crypto";
import { localDatabase } from "../db/local";
import type { SqliteConnection } from "../db/sqlite";

export class PendingGroupCreation {
  readonly #db: SqliteConnection;

  constructor(db: SqliteConnection) {
    this.#db = db;
  }

  /** Uses the app's local database. */
  static async open(): Promise<PendingGroupCreation> {
    return new PendingGroupCreation(await localDatabase());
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
}
