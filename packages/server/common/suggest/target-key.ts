import type { SourceNetwork } from "@common/contracts/source";
import { digest } from "@server/common/platform/digest";

/**
 * A target's key: one replyable message of a canonical chat (`canonicalChatId`
 * in control-db/queries/chats), with no actor or device in it, so every
 * member of a group shares one suggestion entry (C40, C42).
 */
export function targetKey(
  target: r<{
    network: SourceNetwork;
    canonicalChatId: string;
    sourceMessageId: string;
  }>,
): string {
  return digest("suggestion_target.v1", {
    network: target.network,
    canonicalChatId: target.canonicalChatId,
    sourceMessageId: target.sourceMessageId,
  });
}
