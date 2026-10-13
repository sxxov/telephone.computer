import type { SourceNetwork } from "@common/contracts/source";
import { sql, type CompiledQuery } from "kysely";
import type { ControlDb } from "../client";
import { CONTROL_INSERT_MAX_ROWS } from "../limits";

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
