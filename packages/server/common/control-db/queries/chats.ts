import type { RegisterChatsResult } from "@common/contracts/http/chats";
import { CHAT_KEY_DOMAIN } from "@common/contracts/primitives";
import type { CanonicalChatRef, SourceNetwork } from "@common/contracts/source";
import type { Clock } from "@server/common/platform/clock";
import { digest } from "@server/common/platform/digest";
import { uuidv7 } from "@server/common/platform/ids";
import { sql } from "kysely";
import type { ControlDb } from "../client";
import { CHANGED, changeStatements } from "./changes";

/** A session bound to a registered device of its user. */
type DeviceActor = { userId: string; sessionId: string; deviceId: string };

/** The chat key of a source chat, as the device derives it (target §3). */
function chatKeyOf(chat: r<CanonicalChatRef>): string {
  return digest(CHAT_KEY_DOMAIN, [
    chat.network,
    chat.accountId,
    chat.realmId ?? null,
    chat.conversationId,
  ]);
}

// A WhatsApp group's JID names the group itself, the same for every
// participant's account; a direct chat's conversation id is the other party,
// different on each side. Other networks' thread ids are not assumed global
// (suggest.md: canonical source identity), so their chats stay per account.
const WHATSAPP_GROUP = /@g\.us$/u;

/**
 * A chat's canonical id (target §3): the conversation every participant
 * shares, so members on different accounts of one WhatsApp group chat share
 * its suggestion targets (C40, Q32). A WhatsApp group is named by its
 * network, realm and group JID; any other chat is its own chat key, account
 * included. `chats.canonical_chat_id` stores it; a row without one (an older
 * replica's registration) reads as its chat key.
 */
export function canonicalChatId(
  chat: r<{
    chatKey: string;
    network: SourceNetwork;
    realmId: string | null;
    conversationId: string;
  }>,
): string {
  if (chat.network !== "whatsapp" || !WHATSAPP_GROUP.test(chat.conversationId))
    return chat.chatKey;
  return digest("canonical_chat.v1", [
    chat.network,
    chat.realmId,
    chat.conversationId,
  ]);
}

/** The session is live and bound to the actor's unrevoked device. */
function deviceAuthority(actor: r<DeviceActor>, now: number) {
  return sql<boolean>`EXISTS (SELECT 1 FROM session JOIN devices ON devices.id = session.device_id
    WHERE session.id = ${actor.sessionId} AND session."userId" = ${actor.userId}
      AND session."expiresAt" > ${new Date(now).toISOString()}
      AND session.device_id = ${actor.deviceId} AND devices.user_id = ${actor.userId}
      AND devices.revoked_at IS NULL)`;
}

/**
 * Registers the source accounts the chats belong to as the caller's own, then
 * the chats under those accounts. Both inserts are idempotent and run only
 * while the caller's device is registered. Source accounts are per user: two
 * users who link the same account each register it (C40).
 */
function registrationStatements(
  actor: r<DeviceActor>,
  chats: readonly r<CanonicalChatRef>[],
  keys: readonly string[],
  now: number,
) {
  const accounts = new Map<string, r<CanonicalChatRef>>();
  for (const chat of chats)
    accounts.set(JSON.stringify([chat.network, chat.accountId]), chat);
  const registered = deviceAuthority(actor, now);
  const accountRows = sql.join(
    [...accounts.values()].map(
      (chat: r<CanonicalChatRef>) =>
        sql`(${uuidv7()}, ${chat.network}, ${chat.accountId})`,
    ),
  );
  const chatRows = sql.join(
    chats.map(
      (chat: r<CanonicalChatRef>, index: number) =>
        sql`(${uuidv7()}, ${keys[index]}, ${chat.network}, ${chat.accountId},
          ${chat.realmId ?? null}, ${chat.conversationId},
          ${canonicalChatId({ chatKey: keys[index]!, network: chat.network, realmId: chat.realmId ?? null, conversationId: chat.conversationId })})`,
    ),
  );
  return [
    sql`INSERT INTO source_accounts (id, user_id, network, account_id)
      SELECT input.column1, ${actor.userId}, input.column2, input.column3
      FROM (VALUES ${accountRows}) AS input
      WHERE ${registered}
      ON CONFLICT (user_id, network, account_id) DO NOTHING`,
    sql`INSERT INTO chats (id, owner_tenant_id, chat_key, network, account_id,
        realm_id, conversation_id, canonical_chat_id)
      SELECT input.column1, ${actor.userId}, input.column2, input.column3,
        input.column4, input.column5, input.column6, input.column7
      FROM (VALUES ${chatRows}) AS input
      WHERE ${registered} AND EXISTS (SELECT 1 FROM source_accounts
        WHERE user_id = ${actor.userId} AND network = input.column3
          AND account_id = input.column4)
      ON CONFLICT (owner_tenant_id, chat_key) DO UPDATE
        SET canonical_chat_id = excluded.canonical_chat_id
        WHERE chats.canonical_chat_id IS NULL`,
    // A chat registered under Select All enters each such group: its members learn of it (C120).
    ...changeStatements({
      kind: "group_chats",
      recipients: sql`SELECT member.tenant_id AS user_id, member.group_id AS subject_id
        FROM group_assignments AS assignment
        JOIN groups ON groups.id = assignment.group_id AND groups.deleted_at IS NULL
        JOIN group_members AS member ON member.group_id = assignment.group_id
        WHERE assignment.owner_tenant_id = ${actor.userId} AND assignment.mode = 'select_all'`,
      when: CHANGED,
      now,
    }),
    sql`SELECT EXISTS (SELECT 1 FROM session WHERE id = ${actor.sessionId}
        AND "userId" = ${actor.userId}
        AND "expiresAt" > ${new Date(now).toISOString()}) AS authenticated,
      ${registered} AS registered`,
  ];
}

export function createChatQueries(control: ControlDb, clock: Clock) {
  return {
    /** Registers one bounded batch of the caller's chats; a retry is a no-op. */
    register: (
      actor: r<DeviceActor>,
      chats: readonly r<CanonicalChatRef>[],
      signal: AbortSignal,
    ): Promise<RegisterChatsResult> => {
      const keys = chats.map(chatKeyOf);
      return control.withWriteRetry(async () => {
        const results = await control.batch(
          registrationStatements(actor, chats, keys, clock.now()),
        );
        const state = results.at(-1)!.rows[0]!;
        if (!state.authenticated) return { kind: "unauthenticated" };
        if (!state.registered) return { kind: "device_registration_required" };
        return {
          kind: "registered",
          items: keys.map((chatKey: string) => ({ chatKey })),
        };
      }, signal);
    },
  };
}
