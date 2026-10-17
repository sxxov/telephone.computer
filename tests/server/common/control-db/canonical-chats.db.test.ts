import { CHAT_KEY_DOMAIN } from "@common/contracts/primitives";
import { migrateControlDb } from "@server/common/control-db/migrate";
import { canonicalChatId } from "@server/common/control-db/queries/chats";
import { digest } from "@server/common/platform/digest";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import { makeControlDb } from "../../../support/control-db-fixture";
import { rewindPlanTerms } from "../../../support/control-db-rewind";

// Control migration 0010 backfills `chats.canonical_chat_id` for chats
// registered before it (P3-06): every account's registration of one WhatsApp
// group gets the group's shared id, and every other chat keeps its own key.

type Network = "whatsapp" | "instagram" | "facebook_messenger";
type Chat = {
  id: string;
  owner: string;
  network: Network;
  account: string;
  realm: string | null;
  conversation: string;
};

function chatKey(chat: r<Chat>): string {
  return digest(CHAT_KEY_DOMAIN, [
    chat.network,
    chat.account,
    chat.realm,
    chat.conversation,
  ]);
}

/** Registrations made before 0010: shared groups, direct chats and other networks. */
function chats(): Chat[] {
  const group = "120363000000000001@g.us";
  const rows: Chat[] = [
    // One WhatsApp group seen from three members' accounts.
    ...["owner-a", "owner-b", "owner-c"].map((owner) => ({
      id: `shared-${owner}`,
      owner,
      network: "whatsapp" as const,
      account: `6012-${owner}`,
      realm: null,
      conversation: group,
    })),
    // The same group id under a realm is another conversation.
    {
      id: "realm-a",
      owner: "owner-a",
      network: "whatsapp",
      account: "6012a",
      realm: "realm-1",
      conversation: group,
    },
    // A direct chat names the other party, different on each side.
    {
      id: "direct-a",
      owner: "owner-a",
      network: "whatsapp",
      account: "6012a",
      realm: null,
      conversation: "60198765432@s.whatsapp.net",
    },
    // Other networks' thread ids are not assumed global, whatever they look like.
    {
      id: "instagram-a",
      owner: "owner-a",
      network: "instagram",
      account: "ig-a",
      realm: null,
      conversation: group,
    },
    {
      id: "messenger-a",
      owner: "owner-a",
      network: "facebook_messenger",
      account: "fb-a",
      realm: null,
      conversation: "thread-1",
    },
  ];
  // Enough other groups, two members each, that the backfill takes several pages.
  for (let index = 0; index < 150; index++)
    for (const owner of ["owner-d", "owner-e"])
      rows.push({
        id: `group-${String(index).padStart(3, "0")}-${owner}`,
        owner,
        network: "whatsapp",
        account: `acct-${owner}`,
        realm: null,
        conversation: `1203630000${String(index).padStart(5, "0")}@g.us`,
      });
  return rows;
}

test("0010 gives every account's WhatsApp group chat the group's shared id and leaves other chats their own key", async () => {
  const fixture = await makeControlDb();
  try {
    const db = fixture.control.db;
    await migrateControlDb(db);
    // Back to the schema before 0010, as a database migrated by an older release (0011 to 0027 go too).
    // 0023 and 0024 (the setup summary) go first, then 0022 and 0021 (store billing): its tables, and the column and index it added to groups.
    await rewindPlanTerms(db);
    await sql`DELETE FROM control_migrations WHERE name = '0024-setup-summary-per-network'`.execute(
      db,
    );
    await sql`ALTER TABLE devices DROP COLUMN setup_summary`.execute(db);
    await sql`DELETE FROM control_migrations WHERE name = '0023-device-setup-summary'`.execute(
      db,
    );
    await sql`DELETE FROM control_migrations WHERE name = '0022-store-close'`.execute(
      db,
    );
    await sql`DROP INDEX groups_recovery`.execute(db);
    await sql`ALTER TABLE groups DROP COLUMN recovery_until`.execute(db);
    await sql`DROP TABLE store_events`.execute(db);
    await sql`DROP TABLE store_subscriptions`.execute(db);
    await sql`DELETE FROM control_migrations WHERE name = '0021-store-billing'`.execute(
      db,
    );
    await sql`ALTER TABLE devices DROP COLUMN model`.execute(db);
    await sql`ALTER TABLE devices DROP COLUMN last_active_at`.execute(db);
    await sql`DELETE FROM control_migrations WHERE name = '0020-device-details'`.execute(
      db,
    );
    // 0017 rebuilt the jobs table, which stays as it is: the rebuild runs again over it.
    await sql`DROP TABLE group_link_joins`.execute(db);
    await sql`DROP TABLE group_invite_links`.execute(db);
    await sql`ALTER TABLE groups DROP COLUMN icon_color`.execute(db);
    await sql`ALTER TABLE groups DROP COLUMN icon_glyph`.execute(db);
    await sql`DELETE FROM control_migrations WHERE name = '0019-invite-links-and-icons'`.execute(
      db,
    );
    await sql`DROP TABLE remember_requests`.execute(db);
    await sql`DELETE FROM control_migrations WHERE name = '0018-remember-requests'`.execute(
      db,
    );
    await sql`DELETE FROM control_migrations WHERE name = '0017-clear-chat-memories'`.execute(
      db,
    );
    await sql`DROP INDEX user_erasure`.execute(db);
    await sql`DROP INDEX group_assignments_owner`.execute(db);
    await sql`DROP INDEX jobs_tenant`.execute(db);
    await sql`DROP INDEX usage_ledger_tenant`.execute(db);
    await sql`DROP TABLE auth_nonces`.execute(db);
    await sql`DELETE FROM control_migrations WHERE name = '0016-auth-nonces'`.execute(
      db,
    );
    await sql`ALTER TABLE "user" DROP COLUMN deletion_locked_until`.execute(db);
    await sql`ALTER TABLE "user" DROP COLUMN deletion_failures`.execute(db);
    await sql`ALTER TABLE "user" DROP COLUMN erased_at`.execute(db);
    await sql`ALTER TABLE "user" DROP COLUMN deleted_at`.execute(db);
    await sql`DELETE FROM control_migrations WHERE name = '0015-account-deletion'`.execute(
      db,
    );
    // 0014's columns and index go with change_feeds below, so only its ledger row is removed here.
    await sql`DELETE FROM control_migrations WHERE name = '0014-feed-doorbell'`.execute(
      db,
    );
    await sql`DROP INDEX devices_push_revocation`.execute(db);
    await sql`ALTER TABLE devices DROP COLUMN push_revoked_at`.execute(db);
    await sql`DELETE FROM control_migrations WHERE name = '0013-push-revocation'`.execute(
      db,
    );
    await sql`DROP INDEX groups_disposal`.execute(db);
    await sql`DROP INDEX group_invitations_group`.execute(db);
    await sql`DROP INDEX stream_tickets_device`.execute(db);
    await sql`ALTER TABLE groups DROP COLUMN disposed_at`.execute(db);
    await sql`ALTER TABLE groups DROP COLUMN deleted_at`.execute(db);
    await sql`DELETE FROM control_migrations WHERE name = '0012-group-deletion'`.execute(
      db,
    );
    await sql`DROP TABLE change_entries`.execute(db);
    await sql`DROP TABLE change_feeds`.execute(db);
    await sql`DROP INDEX group_assignments_select_all_owner`.execute(db);
    await sql`DELETE FROM control_migrations WHERE name = '0011-change-feed'`.execute(
      db,
    );
    await sql`DROP INDEX chats_canonical`.execute(db);
    await sql`DROP INDEX chats_chat_key`.execute(db);
    await sql`ALTER TABLE chats DROP COLUMN canonical_chat_id`.execute(db);
    await sql`DELETE FROM control_migrations WHERE name = '0010-canonical-chats'`.execute(
      db,
    );
    const registered = chats();
    await sql`INSERT INTO chats (id, owner_tenant_id, chat_key, network, account_id, realm_id, conversation_id)
      VALUES ${sql.join(
        registered.map(
          (chat) =>
            sql`(${chat.id}, ${chat.owner}, ${chatKey(chat)}, ${chat.network}, ${chat.account}, ${chat.realm}, ${chat.conversation})`,
        ),
      )}`.execute(db);

    expect(await migrateControlDb(db)).toBe(20);

    const rows = new Map(
      (
        await sql<{
          id: string;
          chat_key: string;
          canonical_chat_id: string | null;
        }>`SELECT id, chat_key, canonical_chat_id FROM chats`.execute(db)
      ).rows.map((row) => [row.id, row]),
    );
    expect(rows.size).toBe(registered.length);
    // Every row is backfilled, across every page, with what a registration now writes.
    for (const chat of registered)
      expect([chat.id, rows.get(chat.id)!.canonical_chat_id]).toEqual([
        chat.id,
        canonicalChatId({
          chatKey: chatKey(chat),
          network: chat.network,
          realmId: chat.realm,
          conversationId: chat.conversation,
        }),
      ]);
    const shared = ["owner-a", "owner-b", "owner-c"].map((owner) =>
      rows.get(`shared-${owner}`)!,
    );
    expect(new Set(shared.map((row) => row.chat_key)).size).toBe(3);
    expect(new Set(shared.map((row) => row.canonical_chat_id)).size).toBe(1);
    const group = shared[0]!.canonical_chat_id!;
    expect(group).toMatch(/^[0-9a-f]{64}$/);
    expect(shared.some((row) => row.chat_key === group)).toBe(false);
    expect(rows.get("realm-a")!.canonical_chat_id).not.toBe(group);
    for (const id of ["direct-a", "instagram-a", "messenger-a"])
      expect(rows.get(id)!.canonical_chat_id).toBe(rows.get(id)!.chat_key);
    // The paged groups pair up too: one shared id per group, two registrations each.
    const paged = [...rows.values()].filter((row) =>
      row.id.startsWith("group-"),
    );
    expect(new Set(paged.map((row) => row.canonical_chat_id)).size).toBe(150);
    // The indexes are back, and a second run changes nothing.
    const indexes = await sql<{
      name: string;
    }>`SELECT name FROM sqlite_schema WHERE type = 'index' AND tbl_name = 'chats' AND name IN ('chats_canonical', 'chats_chat_key') ORDER BY name`.execute(
      db,
    );
    expect(indexes.rows.map((row) => row.name)).toEqual([
      "chats_canonical",
      "chats_chat_key",
    ]);
    expect(await migrateControlDb(db)).toBe(0);
  } finally {
    await fixture.cleanup();
  }
});
