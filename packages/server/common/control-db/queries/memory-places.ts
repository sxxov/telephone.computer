import { AUTH_NAME_MAX_LENGTH } from "@common/contracts/limits";
import type { SourceNetwork } from "@common/contracts/source";
import { sql } from "kysely";
import type { ControlDb } from "../client";

// Where a memory is found, as a reader sees it (P3-20): the network of the chat it belongs to, the reader's own
// chat that shows the same conversation, and the Space that shares it, and, for another member's memory, the
// name that member goes by (M13). Read for the memories one page shows, so the cost follows the page and never
// the number of chats or Spaces.

/** A chat of one member's: the owner's tenant and the chat key in it. */
export type PlaceOf = { tenantId: string; chatKey: string };
export type Place = {
  /** The chat's network; null when the owner no longer has the chat registered. */
  network: SourceNetwork | null;
  /** The reader's own chat key for the same conversation (their own chat for their own memory); null when they have none. */
  ownChatKey: string | null;
  /** The first Space (oldest, then by id) that shares the chat with the reader; null when none does. */
  space: { id: string; name: string } | null;
};
type ChatRow = {
  owner: string;
  chat_key: string;
  network: SourceNetwork | null;
  own_chat_key: string | null;
};
type SpaceRow = { owner: string; chat_key: string; id: string; name: string };

/** The key a `Place` is found under. */
export function placeKey(place: r<PlaceOf>): string {
  return `${place.tenantId}\n${place.chatKey}`;
}

function wanted(pairs: readonly r<PlaceOf>[]) {
  const json = JSON.stringify(
    pairs.map((pair) => [pair.tenantId, pair.chatKey]),
  );
  return sql`wanted AS (
    SELECT DISTINCT json_extract(value, '$[0]') AS owner, json_extract(value, '$[1]') AS chat_key
    FROM json_each(${json}))`;
}

/**
 * The places of these (owner, chat) pairs for `reader`: one statement for the
 * chats and one for the Spaces, whose groups are active, entitled and not
 * deleted, with the reader and the owner both members, and the chat assigned
 * directly or by the owner's Select All (C12, C17, C35).
 */
export function createMemoryPlaceQueries(control: ControlDb) {
  return {
    /**
     * The names these members go by (`user.name`, M13), trimmed, by user id; a member with no name, or whose
     * account is gone, is left out so the caller names them by its fallback. One statement for a page.
     */
    async names(userIds: readonly string[]): Promise<Map<string, string>> {
      const found = new Map<string, string>();
      if (userIds.length === 0) return found;
      const { rows } = await sql<{ id: string; name: string }>`
        SELECT id, name FROM "user"
        WHERE deleted_at IS NULL AND trim(name) <> ''
          AND id IN (SELECT value FROM json_each(${JSON.stringify(userIds)}))`.execute(
        control.db,
      );
      for (const row of rows)
        found.set(
          row.id,
          row.name.trim().slice(0, AUTH_NAME_MAX_LENGTH).trim(),
        );
      return found;
    },
    async places(
      reader: string,
      pairs: readonly r<PlaceOf>[],
    ): Promise<Map<string, Place>> {
      const found = new Map<string, Place>();
      if (pairs.length === 0) return found;
      const [chats, spaces] = await Promise.all([
        sql<ChatRow>`WITH ${wanted(pairs)}
          SELECT wanted.owner, wanted.chat_key, theirs.network,
            CASE WHEN wanted.owner = ${reader}
              THEN CASE WHEN theirs.id IS NULL THEN NULL ELSE wanted.chat_key END
              ELSE (SELECT min(mine.chat_key) FROM chats AS mine
                WHERE mine.owner_tenant_id = ${reader}
                  AND coalesce(mine.canonical_chat_id, mine.chat_key)
                    = coalesce(theirs.canonical_chat_id, theirs.chat_key))
            END AS own_chat_key
          FROM wanted
          LEFT JOIN chats AS theirs ON theirs.owner_tenant_id = wanted.owner
            AND theirs.chat_key = wanted.chat_key`.execute(control.db),
        sql<SpaceRow>`WITH ${wanted(pairs)}
          SELECT wanted.owner, wanted.chat_key, groups.id, groups.name
          FROM wanted
          JOIN group_assignments AS assignment ON assignment.owner_tenant_id = wanted.owner
            AND (assignment.chat_key = wanted.chat_key
              OR (assignment.mode = 'select_all' AND EXISTS (
                SELECT 1 FROM chats WHERE chats.owner_tenant_id = wanted.owner
                  AND chats.chat_key = wanted.chat_key)))
          JOIN groups ON groups.id = assignment.group_id AND groups.status = 'active'
            AND groups.deleted_at IS NULL
          JOIN entitlements ON entitlements.group_id = groups.id AND entitlements.active = 1
          JOIN group_members AS reading ON reading.group_id = groups.id
            AND reading.tenant_id = ${reader}
          JOIN group_members AS owning ON owning.group_id = groups.id
            AND owning.tenant_id = wanted.owner
          ORDER BY groups.created_at, groups.id`.execute(control.db),
      ]);
      for (const row of chats.rows)
        found.set(placeKey({ tenantId: row.owner, chatKey: row.chat_key }), {
          network: row.network,
          ownChatKey: row.own_chat_key,
          space: null,
        });
      for (const row of spaces.rows) {
        const place = found.get(
          placeKey({ tenantId: row.owner, chatKey: row.chat_key }),
        );
        if (place !== undefined && place.space === null)
          place.space = { id: row.id, name: row.name };
      }
      return found;
    },
  };
}
