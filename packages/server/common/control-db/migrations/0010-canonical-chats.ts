import { sql, type Kysely, type Migration } from "kysely";
import { canonicalChatId } from "../queries/chats";

// Rows rewritten per statement while backfilling; one page stays far inside a
// statement's bound parameters (four per row).
const BACKFILL_PAGE = 200;

type ChatRow = {
  id: string;
  chat_key: string;
  network: "whatsapp" | "instagram" | "facebook_messenger";
  realm_id: string | null;
  conversation_id: string;
};

/** Writes each registered chat's canonical id, a page at a time in id order. */
async function backfill(db: Kysely<Record<string, unknown>>): Promise<void> {
  let after = "";
  for (;;) {
    const page =
      await sql<ChatRow>`SELECT id, chat_key, network, realm_id, conversation_id
      FROM chats WHERE id > ${after} ORDER BY id LIMIT ${BACKFILL_PAGE}`.execute(
        db,
      );
    const rows = page.rows;
    if (rows.length === 0) return;
    const values = sql.join(
      rows.map(
        (row) =>
          sql`(${row.id}, ${canonicalChatId({
            chatKey: row.chat_key,
            network: row.network,
            realmId: row.realm_id,
            conversationId: row.conversation_id,
          })})`,
      ),
    );
    await sql`UPDATE chats SET canonical_chat_id = (SELECT input.column2
        FROM (VALUES ${values}) AS input WHERE input.column1 = chats.id)
      WHERE id IN (SELECT column1 FROM (VALUES ${values}))`.execute(db);
    after = rows.at(-1)!.id;
  }
}

export const canonicalChatsMigration: Migration = {
  async up(db: Kysely<Record<string, unknown>>): Promise<void> {
    // The conversation a chat shares with the other participants' chats (P3-06): a WhatsApp
    // group is one canonical chat across accounts, so its members share suggestion targets.
    await sql`ALTER TABLE chats ADD COLUMN canonical_chat_id TEXT
      CHECK (canonical_chat_id IS NULL OR length(canonical_chat_id) = 64)`.execute(
      db,
    );
    await backfill(db);
    // Every registration of a canonical chat, as assignments and the suggestion read join it.
    await sql`CREATE INDEX chats_canonical
      ON chats (coalesce(canonical_chat_id, chat_key), owner_tenant_id, chat_key)`.execute(
      db,
    );
    // A chat key's registrations by any member: a display location names a chat by its key.
    await sql`CREATE INDEX chats_chat_key ON chats (chat_key)`.execute(db);
  },
};
