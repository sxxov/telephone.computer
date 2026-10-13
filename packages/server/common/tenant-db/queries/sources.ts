import { digest } from "@server/common/platform/digest";
import { insertRows, type TenantStatement } from "./statements";

/** A source message's row id is a digest of its identity, so every commit names the same row. */
const SOURCE_REF_DOMAIN = "source_message.v1";

export type SourceMessage = {
  sourceMessageId: string;
  revision: string;
  sentAt: string;
  senderRef: string;
  contentDigest: string;
};

/** The `source_messages.id` of one revision of one message in one chat. */
export function sourceRefId(
  chatKey: string,
  sourceMessageId: string,
  revision: string,
): string {
  return digest(SOURCE_REF_DOMAIN, [chatKey, sourceMessageId, revision]);
}

/**
 * Records source identity, revision and digests only (target §5.2). A message
 * a live and a history window both carried is one row: (chat_key,
 * source_message_id, revision) is unique, and an existing row (a deletion
 * tombstone included) is kept as it is.
 */
export function insertSourceMessages(
  chatKey: string,
  messages: readonly r<SourceMessage>[],
): TenantStatement[] {
  return insertRows(
    `INSERT INTO source_messages (id, chat_key, source_message_id, revision,
      sent_at, sender_ref, status, content_digest)`,
    messages.map((message) => [
      sourceRefId(chatKey, message.sourceMessageId, message.revision),
      chatKey,
      message.sourceMessageId,
      message.revision,
      message.sentAt,
      message.senderRef,
      "present",
      message.contentDigest,
    ]),
    " ON CONFLICT DO NOTHING",
  );
}
