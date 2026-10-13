import { CreateGroup } from "@common/contracts/http/groups";
import { OpaqueId } from "@common/contracts/source";
import type { ApiClient } from "../../api/client";
import type { SqliteConnection } from "../../db/sqlite";
import { requestGroup } from "./requests";

/** Whose creation: one pending paid group per API origin and account. */
export type CreationScope = { origin: string; ownerId: string };

/**
 * A paid group creation the server has not confirmed, saved in the local
 * database so a retry after a failure or a restart reuses its operation id.
 */
export class PendingGroupCreation {
  readonly #db: SqliteConnection;
  readonly #newId: () => string;

  constructor(db: SqliteConnection, newId: () => string) {
    this.#db = db;
    this.#newId = newId;
  }

  async read(scope: r<CreationScope>): Promise<CreateGroup | null> {
    const row = await this.#db.getFirstAsync<{
      operation_id: string;
      name: string;
    }>(
      `SELECT operation_id, name FROM pending_group_creation
        WHERE control_origin = ? AND owner_id = ?`,
      scope.origin,
      OpaqueId.assert(scope.ownerId),
    );
    return row === null
      ? null
      : CreateGroup.assert({ operationId: row.operation_id, name: row.name });
  }

  /** The saved intent, or a new one saved under this name. */
  async beginOrRead(
    scope: r<CreationScope>,
    proposedName: string,
  ): Promise<CreateGroup> {
    const existing = await this.read(scope);
    if (existing !== null) return existing;
    const intent = CreateGroup.assert({
      operationId: this.#newId(),
      name: proposedName.trim(),
    });
    await this.#db.runAsync(
      `INSERT OR IGNORE INTO pending_group_creation
        (control_origin, owner_id, operation_id, name) VALUES (?, ?, ?, ?)`,
      scope.origin,
      OpaqueId.assert(scope.ownerId),
      intent.operationId,
      intent.name,
    );
    const stored = await this.read(scope);
    if (stored === null)
      throw new Error("Pending group creation was not saved");
    return stored;
  }

  async clear(scope: r<CreationScope>, operationId: string): Promise<void> {
    await this.#db.runAsync(
      `DELETE FROM pending_group_creation
        WHERE control_origin = ? AND owner_id = ? AND operation_id = ?`,
      scope.origin,
      OpaqueId.assert(scope.ownerId),
      OpaqueId.assert(operationId),
    );
  }
}

export type CreationOutcome =
  | { kind: "created"; groupId: string }
  | {
      kind:
        "entitlement_required" | "operation_conflict" | "capacity_exhausted";
    };

/**
 * Creates a paid group, always a new one (C46). The intent is saved before
 * the request, so a retry after a failure or a restart sends the same
 * operation id and the server answers with the group it already made. A
 * thrown error keeps the intent for that retry.
 */
export async function createPaidGroup(
  store: PendingGroupCreation,
  client: ApiClient,
  scope: r<CreationScope>,
  name: string,
): Promise<CreationOutcome> {
  const intent = await store.beginOrRead(scope, name);
  const result = await requestGroup(client, intent);
  switch (result.kind) {
    case "created":
    case "existing":
      await store.clear(scope, intent.operationId);
      return { kind: "created", groupId: result.groupId };
    case "entitlement_required":
    case "operation_conflict":
      // Nothing exists under this id, so the person may start again.
      await store.clear(scope, intent.operationId);
      return { kind: result.kind };
    case "capacity_exhausted":
      return { kind: result.kind };
  }
}
