import type {
  ListReplyableResult,
  ReplyablePage,
} from "@common/contracts/http/groups";
import type { SourceNetwork } from "@common/contracts/source";
import { digest } from "@server/common/platform/digest";
import { sql, type CompiledQuery } from "kysely";
import type { ControlDb } from "../client";
import { CONTROL_INSERT_MAX_ROWS } from "../limits";
import { scope as memberScope } from "./eligibility";

export type ReplyableTarget = {
  targetKey: string;
  network: SourceNetwork;
  canonicalChatId: string;
  sourceMessageId: string;
  sentAt: number;
  classifiedAt: number;
};

/**
 * Flags replyable targets for a commit's control batch. Insert-only, so a
 * flag never clears (C47), and a replayed commit flags nothing twice.
 */
export function flagReplyableTargets(
  control: ControlDb,
  targets: readonly r<ReplyableTarget>[],
): CompiledQuery[] {
  const statements: CompiledQuery[] = [];
  for (let start = 0; start < targets.length; start += CONTROL_INSERT_MAX_ROWS)
    statements.push(
      control.db
        .insertInto("replyable_targets")
        .values(
          targets
            .slice(start, start + CONTROL_INSERT_MAX_ROWS)
            .map((target) => ({
              target_key: target.targetKey,
              network: target.network,
              canonical_chat_id: target.canonicalChatId,
              source_message_id: target.sourceMessageId,
              sent_at: target.sentAt,
              classified_at: target.classifiedAt,
            })),
        )
        .onConflict((conflict) => conflict.doNothing())
        .compile(),
    );
  return statements;
}

/** Advances the chat's processing watermark; it only moves forward. */
export function advanceChatProgress(
  control: ControlDb,
  progress: r<{
    tenantId: string;
    chatKey: string;
    throughSeq: number;
    throughAt: number;
    now: number;
  }>,
): CompiledQuery {
  return control.db
    .insertInto("chat_progress")
    .values({
      tenant_id: progress.tenantId,
      chat_key: progress.chatKey,
      processed_through_seq: progress.throughSeq,
      processed_through_at: progress.throughAt,
      updated_at: progress.now,
    })
    .onConflict((conflict) =>
      conflict.columns(["tenant_id", "chat_key"]).doUpdateSet({
        processed_through_seq: sql<number>`max(chat_progress.processed_through_seq, excluded.processed_through_seq)`,
        processed_through_at: sql<number>`max(chat_progress.processed_through_at, excluded.processed_through_at)`,
        updated_at: sql<number>`excluded.updated_at`,
      }),
    )
    .compile();
}

/** The chat's network, which target keys include; null when the chat is unknown. */
export async function chatNetwork(
  control: ControlDb,
  tenantId: string,
  chatKey: string,
): Promise<SourceNetwork | null> {
  const row = await control.db
    .selectFrom("chats")
    .select("network")
    .where("owner_tenant_id", "=", tenantId)
    .where("chat_key", "=", chatKey)
    .executeTakeFirst();
  return row?.network ?? null;
}

/** What binds a listing cursor to its query: the group, the chat and the range (S12). */
function cursorScope(groupId: string, page: r<ReplyablePage>): string {
  return digest("replyable_cursor.v1", {
    groupId,
    chatKey: page.chatKey,
    from: page.from,
    to: page.to,
  }).slice(0, 16);
}

/**
 * The members who assigned the chat to the group, directly or by Select All
 * over the chats they registered; an assignment by someone who left counts
 * no more (C17, C35).
 */
function assigningOwners(groupId: string, chatKey: string) {
  return sql`SELECT assignment.owner_tenant_id AS owner
    FROM group_assignments AS assignment
    JOIN group_members AS member ON member.group_id = assignment.group_id
      AND member.tenant_id = assignment.owner_tenant_id
    WHERE assignment.group_id = ${groupId}
      AND ((assignment.mode = 'chat' AND assignment.chat_key = ${chatKey})
        OR (assignment.mode = 'select_all' AND EXISTS (SELECT 1 FROM chats
          WHERE chats.owner_tenant_id = assignment.owner_tenant_id
            AND chats.chat_key = ${chatKey})))`;
}

type Access = {
  access_epoch: number;
  assigned: number;
  processed_through_at: number | null;
};

/**
 * Lists a chat's replyable targets for a group member (S01, S11, S12):
 * membership of an active, entitled group plus the chat's assignment
 * authorize it, in one statement that also reads the chat's processing
 * watermark (the latest of its assigning owners'). Targets come a page at a
 * time in (sent_at, target_key) order; the cursor binds the access epoch, so
 * a membership or assignment change while paging answers `access_changed`.
 */
export async function listReplyableTargets(
  control: ControlDb,
  request: r<{ actor: string; groupId: string; page: ReplyablePage }>,
): Promise<ListReplyableResult | { kind: "invalid_request" }> {
  const { actor, groupId, page } = request;
  const bound = cursorScope(groupId, page);
  if (page.cursor !== undefined && page.cursor.scope !== bound)
    return { kind: "invalid_request" };
  const access = await sql<Access>`WITH
    scope AS (${memberScope(groupId, actor)}),
    owners AS (${assigningOwners(groupId, page.chatKey)})
    SELECT scope.access_epoch,
      EXISTS (SELECT 1 FROM owners) AS assigned,
      (SELECT MAX(progress.processed_through_at) FROM chat_progress AS progress
        WHERE progress.chat_key = ${page.chatKey}
          AND progress.tenant_id IN (SELECT owner FROM owners)) AS processed_through_at
    FROM scope`.execute(control.db);
  const granted = access.rows[0];
  if (granted === undefined || granted.assigned !== 1)
    return { kind: "not_authorized" };
  const cursor = page.cursor;
  if (cursor !== undefined && cursor.accessEpoch !== granted.access_epoch)
    return { kind: "access_changed" };
  const from = Date.parse(page.from);
  const rows = await control.db
    .selectFrom("replyable_targets")
    .select(["target_key", "source_message_id", "sent_at"])
    .where("canonical_chat_id", "=", page.chatKey)
    // A later page seeks the index from the cursor's time.
    .where("sent_at", ">=", Math.max(from, cursor?.sentAt ?? from))
    .where("sent_at", "<", Date.parse(page.to))
    .where(
      cursor === undefined
        ? sql<boolean>`1`
        : sql<boolean>`(sent_at, target_key) > (${cursor.sentAt}, ${cursor.targetKey})`,
    )
    .orderBy("sent_at")
    .orderBy("target_key")
    .limit(page.limit + 1)
    .execute();
  const items = rows.slice(0, page.limit);
  const last = items.at(-1);
  return {
    kind: "replyable",
    accessEpoch: granted.access_epoch,
    items: items.map((row) => ({
      targetKey: row.target_key,
      sourceMessageId: row.source_message_id,
      sentAt: new Date(row.sent_at).toISOString(),
    })),
    next:
      rows.length > page.limit && last !== undefined
        ? `${granted.access_epoch}.${last.sent_at}.${last.target_key}.${bound}`
        : null,
    watermark:
      granted.processed_through_at === null
        ? null
        : {
            processedThroughAt: new Date(
              granted.processed_through_at,
            ).toISOString(),
          },
  };
}
