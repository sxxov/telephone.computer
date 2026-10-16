import {
  RememberMessageRequest,
  RememberMessageResult,
  RememberRequestResult,
} from "@common/contracts/http/memory-remember";
import { ChatKey } from "@common/contracts/primitives";
import { OpaqueId } from "@common/contracts/source";
import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import type { Type } from "arktype";
import { useEffect } from "react";
import type { ApiClient, ApiRoute } from "../../api/client";
import { route } from "../../api/routes";
import type { ReadyAccount } from "../groups/api";
import { GroupSessionError } from "../groups/requests";
import { selectionHints } from "../sync/resume";
import { refreshMemories } from "./refresh";

// Remember this (P3-18, C127): the user asks for a memory from one message. The server records a
// content-free request; the sync service on this phone uploads the message's window with priority and a
// remember hint, and the worker makes the memory (C22: the text reaches the server only inside that job).
// The app only asks, tells the sync service and reads how the request ended.

/**
 * How a tap on Remember this was answered.
 *
 * @public Used by `useRememberMessage` below and by its unit tests; the screen (UI-04) takes it over.
 */
export type RememberStarted =
  | { kind: "requested" | "existing"; requestId: string }
  | {
      kind: "not_found" | "too_many_open" | "unavailable" | "unsupported";
    };

/**
 * How a request stands: `pending` until its memory is made or the worker finds
 * nothing worth keeping; then `done` with the memory's id (shown under the
 * message), `nothing_to_remember`, or `failed` (no result came; asking again
 * opens a new request).
 */
type RememberProgress =
  | { kind: "status"; state: "pending" | "nothing_to_remember" | "failed" }
  | { kind: "status"; state: "done"; memoryId: string }
  | { kind: "not_found" | "unsupported" };

/** Calls a route; a kind a newer API added is `unsupported`, a session that ended throws. */
async function exchange<Req, Res extends Type>(
  client: ApiClient,
  endpoint: ApiRoute<Req, Res>,
  body: unknown,
  signal?: AbortSignal,
): Promise<Res["infer"] | { kind: "unsupported" }> {
  const result = await client.call(endpoint, body, signal);
  if (result.kind === "unsupported") return { kind: "unsupported" };
  if (result.kind !== "response") throw new GroupSessionError(result.kind);
  return result.body;
}

/**
 * Asks the server to remember one message of one of the caller's chats; the request is ids only.
 *
 * @public Used by `useRememberMessage` below and by its unit tests; the screen (UI-04) takes it over.
 */
export async function requestRemember(
  client: ApiClient,
  chatKey: string,
  sourceMessageId: string,
  signal?: AbortSignal,
): Promise<RememberStarted> {
  const body = await exchange(
    client,
    route(
      "POST",
      "/v2/memories/remember",
      RememberMessageRequest,
      RememberMessageResult,
    ),
    {
      chatKey: ChatKey.assert(chatKey),
      sourceMessageId: OpaqueId.assert(sourceMessageId),
    },
    signal,
  );
  switch (body.kind) {
    case "requested":
    case "existing":
      return { kind: body.kind, requestId: body.requestId };
    case "not_found":
    case "too_many_open":
    case "unsupported":
      return { kind: body.kind };
    case "unauthenticated":
      return { kind: "unavailable" };
  }
}

/**
 * How one of the caller's requests stands.
 *
 * @public Used by `rememberRequestQuery` below and by its unit tests; the screen (UI-04) takes it over.
 */
export async function readRememberRequest(
  client: ApiClient,
  requestId: string,
  signal?: AbortSignal,
): Promise<RememberProgress> {
  const body = await exchange(
    client,
    route(
      "GET",
      `/v2/memories/remember/${encodeURIComponent(OpaqueId.assert(requestId))}`,
      null,
      RememberRequestResult,
    ),
    undefined,
    signal,
  );
  if (body.kind === "not_found") return { kind: "not_found" };
  if (body.kind !== "request") return { kind: "unsupported" };
  if (body.status === "done" && body.memoryId !== undefined)
    return { kind: "status", state: "done", memoryId: body.memoryId };
  const state =
    body.status === "pending" || body.status === "processing"
      ? "pending"
      : body.status === "done"
        ? "failed"
        : body.status;
  return { kind: "status", state };
}

/**
 * A request's read, under the user's memory keys so a memory refresh reads it again too.
 *
 * @public Used by `useRememberRequest` below and by its unit tests; the screen (UI-04) takes it over.
 */
export function rememberRequestQuery(
  client: ApiClient,
  userId: string,
  requestId: string,
) {
  return queryOptions({
    queryKey: ["memories", userId, "remember", requestId] as const,
    queryFn: ({ signal }) => readRememberRequest(client, requestId, signal),
    // A request moves on only when the sync service's work ends: a sync status hint reads it again
    // (`invalidateRememberRequests`), so nothing polls.
    staleTime: Infinity,
  });
}

/** Whether a read of a request is final: it cannot change any more. */
function ended(data: r<RememberProgress> | undefined): boolean {
  return (
    data !== undefined && (data.kind !== "status" || data.state !== "pending")
  );
}

/**
 * A sync status hint may mean the sync service finished a remember window: the requests still pending are
 * read again, no others.
 */
export function invalidateRememberRequests(cache: QueryClient): Promise<void> {
  return cache.invalidateQueries({
    predicate: (
      query: r<{ queryKey: readonly unknown[]; state: { data: unknown } }>,
    ) =>
      query.queryKey[0] === "memories" &&
      query.queryKey[2] === "remember" &&
      !ended(query.state.data as RememberProgress | undefined),
  });
}

/**
 * Taps Remember this for one message: records the request, then hints every sync service on this phone,
 * which reads the request list and uploads the window at once (the same hint a selection change gives;
 * no timer, no polling). Its `requestId` goes to `useRememberRequest`.
 *
 * @public Waits for its screen (UI-04), which removes this tag.
 */
export function useRememberMessage(account: ReadyAccount) {
  return useMutation({
    mutationFn: async (
      message: r<{ chatKey: string; sourceMessageId: string }>,
    ): Promise<RememberStarted> => {
      const started = await requestRemember(
        account.api.client,
        message.chatKey,
        message.sourceMessageId,
      );
      if (started.kind === "requested" || started.kind === "existing")
        selectionHints.emit();
      return started;
    },
  });
}

/**
 * How a remember request stands, read again when the sync service reports progress. When it ends in a
 * memory, the memory screens and per-message reads are read again, so the memory shows under the message.
 *
 * @public Waits for its screen (UI-04), which removes this tag.
 */
export function useRememberRequest(
  account: ReadyAccount,
  requestId: string | null,
) {
  const cache = useQueryClient();
  const query = useQuery({
    ...rememberRequestQuery(
      account.api.client,
      account.userId,
      requestId ?? "",
    ),
    enabled: requestId !== null,
  });
  const done = query.data?.kind === "status" && query.data.state === "done";
  useEffect(() => {
    if (done) void refreshMemories(cache, account.userId);
  }, [done]);
  return { progress: query.data ?? null, failed: query.isError };
}
