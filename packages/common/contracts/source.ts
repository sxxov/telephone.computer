import { type } from "arktype";

export const SourceNetwork = type(
  "'whatsapp' | 'instagram' | 'facebook_messenger'",
);

export type SourceNetwork = typeof SourceNetwork.infer;

export const MAX_OPAQUE_ID_LENGTH = 256;

export const OpaqueId = type("string > 0").atMostLength(MAX_OPAQUE_ID_LENGTH);

export type OpaqueId = typeof OpaqueId.infer;

export const LocalSourceInstanceId = type("string")
  .atMostLength(48)
  .matching(/^[0-9a-f]{48}$/);

export const SafeNonnegativeRevision = type("number.integer >= 0").atMost(
  Number.MAX_SAFE_INTEGER,
);

export const CanonicalChatRef = type({
  "+": "reject",
  network: SourceNetwork,
  accountId: OpaqueId,
  "realmId?": OpaqueId,
  conversationId: OpaqueId,
});

export type CanonicalChatRef = typeof CanonicalChatRef.infer;

export function canonicalChatKey(chat: r<CanonicalChatRef>): string {
  return JSON.stringify([
    chat.network,
    chat.accountId,
    chat.realmId ?? null,
    chat.conversationId,
  ]);
}

export const SourceMessageRef = type({
  "+": "reject",
  chat: CanonicalChatRef,
  messageId: OpaqueId,
  "partId?": type("string").atMostLength(MAX_OPAQUE_ID_LENGTH),
  "revisionId?": OpaqueId,
});

export type SourceMessageRef = typeof SourceMessageRef.infer;

export function sourceParentKey(source: r<SourceMessageRef>): string {
  return JSON.stringify([
    1,
    source.chat.network,
    source.chat.accountId,
    source.chat.realmId ?? null,
    source.chat.conversationId,
    source.messageId,
  ]);
}

export function sourcePartKey(source: r<SourceMessageRef>): string {
  return JSON.stringify([
    1,
    source.chat.network,
    source.chat.accountId,
    source.chat.realmId ?? null,
    source.chat.conversationId,
    source.messageId,
    source.partId === undefined ? [0] : [1, source.partId],
  ]);
}
