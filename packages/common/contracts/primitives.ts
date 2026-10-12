import { type } from "arktype";

export const ChatKey = type("string")
  .atMostLength(64)
  .matching(/^[0-9a-f]{64}$/);

export type ChatKey = typeof ChatKey.infer;

/**
 * A chat key is SHA-256 over this domain, a NUL byte and the canonical JSON of
 * `[network, accountId, realmId or null, conversationId]` (target §3).
 */
export const CHAT_KEY_DOMAIN = "chat_key.v1";
