import { type } from "arktype";
import { CHAT_REGISTRATION_MAX } from "../limits";
import { ChatKey } from "../primitives";
import { CanonicalChatRef } from "../source";
import { Unauthenticated } from "./errors";

/**
 * `PUT /v2/chats`: chat identities from the caller's registered device. The
 * server stores identity only, never titles or content.
 */
export const RegisterChats = type({
  "+": "reject",
  chats: CanonicalChatRef.array()
    .moreThanLength(0)
    .atMostLength(CHAT_REGISTRATION_MAX),
});
export type RegisterChats = typeof RegisterChats.infer;

/** Each chat's key (target §3), in request order. */
export const RegisterChatsResult = type({
  "+": "reject",
  kind: "'registered'",
  items: type({ "+": "reject", chatKey: ChatKey })
    .array()
    .atMostLength(CHAT_REGISTRATION_MAX),
})
  .or({ "+": "reject", kind: "'device_registration_required'" })
  .or(Unauthenticated);
export type RegisterChatsResult = typeof RegisterChatsResult.infer;

export const InvalidChatsRequest = type({
  "+": "reject",
  kind: "'invalid_request'",
});
export type InvalidChatsRequest = typeof InvalidChatsRequest.infer;
