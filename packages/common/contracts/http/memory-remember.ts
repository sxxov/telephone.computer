import { type } from "arktype";
import { MAX_OPEN_REMEMBER_REQUESTS } from "../limits";
import { ChatKey } from "../primitives";
import { OpaqueId } from "../source";
import { Unauthenticated } from "./errors";

// Remember this (P3-18, C127): the user asks for a memory from one message. The request is a content-free
// row of ids and a status. The device's sync service learns of it (the app's hint), uploads that message's
// window with priority and a remember hint, and the worker's extraction must cite the message in a memory
// when it holds anything worth remembering (C22: the text reaches the server only inside that job).

/**
 * Where a request stands. `pending`: recorded, no window uploaded yet.
 * `processing`: a window job carries it. `done`: a memory cites the message
 * (`memoryId`). `nothing_to_remember`: the extraction found nothing worth
 * keeping in it. `failed`: no result came (the job failed for good, or the
 * request outlived `REMEMBER_REQUEST_TTL_MS`); asking again makes a new one.
 */
export const RememberStatus = type(
  "'pending' | 'processing' | 'done' | 'nothing_to_remember' | 'failed'",
);
export type RememberStatus = typeof RememberStatus.infer;

/** `POST /v2/memories/remember`. */
export const RememberMessageRequest = type({
  "+": "reject",
  chatKey: ChatKey,
  sourceMessageId: OpaqueId,
});
export type RememberMessageRequest = typeof RememberMessageRequest.infer;

/**
 * `requested`: a new request. `existing`: the message already has an open
 * request, which is returned. `already_remembered`: the message already has a
 * valid memory of the caller's own (`memoryId`, the first by id), so no second
 * one is made (P3-20). `not_found`: the caller has not registered the chat.
 * `too_many_open`: `MAX_OPEN_REMEMBER_REQUESTS` requests wait for the
 * device, with `Retry-After`.
 */
export const RememberMessageResult = type({
  "+": "reject",
  kind: "'requested'",
  requestId: OpaqueId,
  status: "'pending'",
})
  .or({
    "+": "reject",
    kind: "'existing'",
    requestId: OpaqueId,
    status: "'pending' | 'processing'",
  })
  .or({ "+": "reject", kind: "'already_remembered'", memoryId: OpaqueId })
  .or({ "+": "reject", kind: "'not_found'" })
  .or({ "+": "reject", kind: "'too_many_open'" })
  .or(Unauthenticated);
export type RememberMessageResult = typeof RememberMessageResult.infer;

/** `GET /v2/memories/remember/{requestId}`. */
export const RememberRequestParams = type({
  "+": "reject",
  requestId: OpaqueId,
});

/**
 * One of the caller's requests. `memoryId` is the first memory citing the
 * message, present exactly when the status is `done`. `not_found` is a
 * request that is not the caller's.
 */
export const RememberRequestResult = type({
  "+": "reject",
  kind: "'request'",
  requestId: OpaqueId,
  chatKey: ChatKey,
  sourceMessageId: OpaqueId,
  status: RememberStatus,
  "memoryId?": OpaqueId,
})
  .narrow(
    (answer) => (answer.status === "done") === (answer.memoryId !== undefined),
  )
  .or({ "+": "reject", kind: "'not_found'" })
  .or(Unauthenticated);
export type RememberRequestResult = typeof RememberRequestResult.infer;

/**
 * `GET /v2/memories/remember`: the caller's `pending` requests, oldest
 * first, for the device's sync service, which uploads their windows. The
 * answer never carries message text.
 */
export const OpenRememberRequestsResult = type({
  "+": "reject",
  kind: "'requests'",
  items: type({
    "+": "reject",
    requestId: OpaqueId,
    chatKey: ChatKey,
    sourceMessageId: OpaqueId,
  })
    .array()
    .atMostLength(MAX_OPEN_REMEMBER_REQUESTS),
}).or(Unauthenticated);
export type OpenRememberRequestsResult =
  typeof OpenRememberRequestsResult.infer;
