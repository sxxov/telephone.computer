import { GroupIcon } from "@common/contracts/http/group-icons";
import { CreateGroup, InvitationToken } from "@common/contracts/http/groups";
import { GROUP_CREATE_CHATS_MAX } from "@common/contracts/limits";
import { ChatKey } from "@common/contracts/primitives";
import { CanonicalChatRef, OpaqueId } from "@common/contracts/source";
import { type } from "arktype";
import type { ApiClient } from "../../api/client";
import type { SqliteConnection } from "../../db/sqlite";
import type { CreatedProgress, SpaceChoices } from "./draft";
import type { DeviceRefusal } from "./registration";
import { requestGroup } from "./requests";

/** Whose creation: one Space being created per API origin and account. */
export type CreationScope = { origin: string; ownerId: string };

/** A Space being created: its operation id, what was chosen, and how far it got. */
export type SavedCreation = {
  readonly operationId: string;
  readonly choices: r<SpaceChoices>;
  /** Null until the server confirmed the Space. */
  readonly progress: r<CreatedProgress> | null;
};

// `linkToken` replaced `link` (C137); a creation saved by an older build carries no link token.
const StoredChoices = type({
  name: "string",
  all: "boolean",
  chats: type({ chatKey: ChatKey, chat: CanonicalChatRef }).array(),
  icon: GroupIcon.or("null"),
  emails: "string[]",
  "linkToken?": InvitationToken.or("null"),
  "link?": "boolean",
}).pipe((stored) => ({
  name: stored.name,
  all: stored.all,
  chats: stored.chats,
  icon: stored.icon,
  emails: stored.emails,
  linkToken: stored.linkToken ?? null,
}));
const StoredProgress = type({
  groupId: OpaqueId,
  selected: "boolean",
  icon: "boolean",
  invited: "string[]",
  link: "boolean",
});

type Row = {
  operation_id: string;
  request: string;
  progress: string | null;
};

function parse(row: r<Row>): SavedCreation {
  return {
    operationId: row.operation_id,
    choices: StoredChoices.assert(JSON.parse(row.request)),
    progress:
      row.progress === null
        ? null
        : StoredProgress.assert(JSON.parse(row.progress)),
  };
}

/**
 * The Space being created, kept in the local database from before the first request until the Space and its
 * follow-ups (chats, icon, invitations, link) are all confirmed, so a restart carries on with the same
 * operation id and the same Space instead of making a second one (C46, C131).
 */
export class PendingGroupCreation {
  readonly #db: SqliteConnection;
  readonly #newId: () => string;

  constructor(db: SqliteConnection, newId: () => string) {
    this.#db = db;
    this.#newId = newId;
  }

  async read(scope: r<CreationScope>): Promise<SavedCreation | null> {
    const row = await this.#db.getFirstAsync<Row>(
      `SELECT operation_id, request, progress FROM space_creation
        WHERE control_origin = ? AND owner_id = ?`,
      scope.origin,
      OpaqueId.assert(scope.ownerId),
    );
    return row === null ? null : parse(row);
  }

  /**
   * The creation this try carries on with, or a new one saved under `choices`:
   * - one the server has not confirmed is sent again as it was, whatever was chosen since, so it never
   *   makes a second Space;
   * - one whose Space exists is carried on only by the flow that made it (`continuing` names its Space, or
   *   it is a restart's own resume); a new flow starts a new Space and leaves the old one's follow-ups.
   */
  async begin(
    scope: r<CreationScope>,
    choices: r<SpaceChoices>,
    continuing: string | null,
  ): Promise<SavedCreation> {
    const existing = await this.read(scope);
    if (
      existing !== null &&
      (existing.progress === null || existing.progress.groupId === continuing)
    )
      return existing;
    const operationId = this.#newId();
    const name = choices.name.trim();
    // A name or an operation id the API would refuse fails here, before anything is saved or sent.
    CreateGroup.assert({ operationId, name });
    const kept: r<SpaceChoices> = {
      ...choices,
      name,
      // Select All is the fact; the loaded chats were only registered ahead of the creation.
      chats: choices.all ? [] : choices.chats,
    };
    await this.#db.runAsync(
      `INSERT OR REPLACE INTO space_creation
        (control_origin, owner_id, operation_id, request, progress)
        VALUES (?, ?, ?, ?, NULL)`,
      scope.origin,
      OpaqueId.assert(scope.ownerId),
      operationId,
      JSON.stringify(kept),
    );
    const stored = await this.read(scope);
    if (stored === null) throw new Error("Space creation was not saved");
    return stored;
  }

  /** Records a confirmed stage; a record another creation replaced is left alone. */
  async saveProgress(
    scope: r<CreationScope>,
    operationId: string,
    progress: r<CreatedProgress>,
  ): Promise<void> {
    await this.#db.runAsync(
      `UPDATE space_creation SET progress = ?
        WHERE control_origin = ? AND owner_id = ? AND operation_id = ?`,
      JSON.stringify(progress),
      scope.origin,
      OpaqueId.assert(scope.ownerId),
      OpaqueId.assert(operationId),
    );
  }

  async clear(scope: r<CreationScope>, operationId: string): Promise<void> {
    await this.#db.runAsync(
      `DELETE FROM space_creation
        WHERE control_origin = ? AND owner_id = ? AND operation_id = ?`,
      scope.origin,
      OpaqueId.assert(scope.ownerId),
      OpaqueId.assert(operationId),
    );
  }
}

/** The creation's answer: the Space, or why none was made. */
export type CreationOutcome =
  | { kind: "created"; groupId: string }
  | {
      kind:
        | "entitlement_required"
        | "operation_conflict"
        | "capacity_exhausted"
        | "unknown_chat"
        | DeviceRefusal;
    };

/** The chats the creation request carries: all of them, or the first page of a pick (the rest are assigned after). */
function firstChats(choices: r<SpaceChoices>): readonly string[] {
  return choices.all
    ? []
    : choices.chats
        .slice(0, GROUP_CREATE_CHATS_MAX)
        .map((item: r<SpaceChoices["chats"][number]>) => item.chatKey);
}

/** The picked chats the creation request could not carry. */
export function restChats(choices: r<SpaceChoices>): SpaceChoices["chats"] {
  return choices.all ? [] : choices.chats.slice(GROUP_CREATE_CHATS_MAX);
}

/**
 * Asks for the Space with its first chats in one request (C131). The operation id makes a retry safe: the
 * API answers the Space it already made, with its chats, so a lost answer never leaves a Space without them.
 */
export async function createPaidGroup(
  client: ApiClient,
  saved: r<SavedCreation>,
  signal?: AbortSignal,
): Promise<CreationOutcome> {
  const { choices } = saved;
  const keys = firstChats(choices);
  const intent = CreateGroup.assert({
    operationId: saved.operationId,
    name: choices.name,
    ...(choices.all
      ? { selection: { mode: "all" } }
      : keys.length === 0
        ? {}
        : { selection: { mode: "explicit", chatKeys: [...keys] } }),
  });
  const result = await requestGroup(client, intent, signal);
  return result.kind === "created" || result.kind === "existing"
    ? { kind: "created", groupId: result.groupId }
    : { kind: result.kind };
}

/** The Space's creation went on past its budget; its saved progress carries a retry on from where it stopped. */
export class CreationTimeout extends Error {
  constructor(options: r<ErrorOptions> = {}) {
    super("Creating the Space took too long", options);
    this.name = "CreationTimeout";
  }
}
