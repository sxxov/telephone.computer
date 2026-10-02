import {
  ChangeChatSelection,
  ChangeChatSelectionResult,
  ChatSelectionPage,
  ChatSelectionReadError,
  ControlMe,
  ControlReadError,
  ControlWriteError,
  CreatePaidGroup,
  CreatePaidGroupResult,
  PaidGroupPage,
  RegisterChatBindings,
  RegisterChatBindingsResult,
  RegisterIngestDevice,
  RegisterIngestDeviceResult,
  RegisterIngestSourceLink,
  RegisterIngestSourceLinkResult,
  ReserveIngest,
  ReserveIngestResult,
  IssueIngestTicket,
  IssueIngestTicketResult,
} from "@telephone/contracts/control";
import { fetch as streamFetch } from "expo/fetch";
import { canonicalChatKey, OpaqueId } from "@telephone/contracts/source";

export interface CookieClient {
  getCookie(): Promise<string>;
}

async function ingestPost(
  client: r<CookieClient>,
  origin: string,
  path: "/v1/ingest/reservations" | "/v1/ingest/tickets",
  body: string,
  signal: r<AbortSignal>,
  isCurrent: r<() => boolean>,
): Promise<{ status: number; payload: unknown }> {
  const url = new URL(origin);
  if (
    url.origin !== origin ||
    url.username !== "" ||
    url.password !== "" ||
    (url.protocol !== "https:" &&
      !(
        url.protocol === "http:" &&
        (url.hostname === "localhost" || url.hostname === "127.0.0.1")
      ))
  )
    throw new Error("Invalid control origin");
  if (new TextEncoder().encode(body).byteLength > 8192)
    throw new Error("Ingest request exceeds bound");
  const controller = new AbortController();
  const abort = (): void => controller.abort();
  signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) controller.abort();
  let reader: ReadableStreamDefaultReader<Uint8Array<ArrayBuffer>> | undefined;
  try {
    const cookie = await client.getCookie();
    if (signal.aborted || !isCurrent())
      throw new Error("Control request cancelled");
    const response = await streamFetch(`${origin}${path}`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      credentials: "omit",
      redirect: "error",
      body,
      signal: controller.signal,
    });
    if (signal.aborted || !isCurrent())
      throw new Error("Control request cancelled");
    reader = response.body?.getReader();
    if (reader === undefined) throw new Error("Ingest response unavailable");
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let encoded = "";
    let bytes = 0;
    for (;;) {
      const chunk = await reader.read();
      if (signal.aborted || !isCurrent())
        throw new Error("Control request cancelled");
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > 32768) throw new Error("Ingest response exceeds bound");
      encoded += decoder.decode(chunk.value, { stream: true });
    }
    encoded += decoder.decode();
    return { status: response.status, payload: JSON.parse(encoded) };
  } finally {
    controller.abort();
    signal.removeEventListener("abort", abort);
    await reader?.cancel();
  }
}

export async function reservePaidChatUpload(
  client: r<CookieClient>,
  origin: string,
  input: r<ReserveIngest>,
  signal: r<AbortSignal>,
  isCurrent: r<() => boolean>,
): Promise<ReserveIngestResult> {
  const response = await ingestPost(
    client,
    origin,
    "/v1/ingest/reservations",
    JSON.stringify(ReserveIngest.assert(input)),
    signal,
    isCurrent,
  );
  if (signal.aborted || !isCurrent())
    throw new Error("Control request cancelled");
  if (response.status === 401) {
    ControlWriteError.assert(response.payload);
    throw new Error("Account session changed");
  }
  const result = ReserveIngestResult.assert(response.payload);
  const status =
    result.kind === "reserved"
      ? 200
      : result.kind === "not_authorized"
        ? 403
        : result.kind === "ingest_pool_exhausted"
          ? 503
          : 409;
  if (
    response.status !== status &&
    !(response.status === 503 && result.kind === "reservation_unavailable")
  )
    throw new Error("Control reservation response mismatch");
  return result;
}

export async function issuePaidChatUploadTicket(
  client: r<CookieClient>,
  origin: string,
  input: r<IssueIngestTicket>,
  signal: r<AbortSignal>,
  isCurrent: r<() => boolean>,
): Promise<IssueIngestTicketResult> {
  const response = await ingestPost(
    client,
    origin,
    "/v1/ingest/tickets",
    JSON.stringify(IssueIngestTicket.assert(input)),
    signal,
    isCurrent,
  );
  if (signal.aborted || !isCurrent())
    throw new Error("Control request cancelled");
  if (response.status === 401) {
    ControlWriteError.assert(response.payload);
    throw new Error("Account session changed");
  }
  const result = IssueIngestTicketResult.assert(response.payload);
  const status =
    result.kind === "ticket"
      ? 200
      : result.kind === "not_authorized"
        ? 403
        : 409;
  if (
    response.status !== status &&
    !(response.status === 503 && result.kind === "reservation_unavailable")
  )
    throw new Error("Control ticket response mismatch");
  return result;
}

export async function registerIngestSourceLink(
  client: r<CookieClient>,
  origin: string,
  actorId: string,
  proposed: r<RegisterIngestSourceLink>,
  signal: r<AbortSignal>,
  isCurrent: r<() => boolean>,
): Promise<RegisterIngestSourceLinkResult | { kind: "unauthorized" }> {
  const url = new URL(origin);
  if (
    url.origin !== origin ||
    url.username !== "" ||
    url.password !== "" ||
    (url.protocol !== "https:" &&
      !(
        url.protocol === "http:" &&
        (url.hostname === "localhost" || url.hostname === "127.0.0.1")
      ))
  )
    throw new Error("Invalid control origin");
  const actor = OpaqueId.assert(actorId);
  const parsed = RegisterIngestSourceLink.assert(proposed);
  const body = JSON.stringify(parsed);
  const input = { ...parsed, chat: { ...parsed.chat } };
  const cookie = await client.getCookie();
  if (signal.aborted || !isCurrent())
    throw new Error("Control request cancelled");
  const response = await fetch(`${origin}/v1/ingest/source-links`, {
    method: "POST",
    headers: { Cookie: cookie, "Content-Type": "application/json" },
    credentials: "omit",
    redirect: "error",
    body,
    signal,
  });
  if (signal.aborted || !isCurrent())
    throw new Error("Control request cancelled");
  const payload: unknown = await response.json();
  if (signal.aborted || !isCurrent())
    throw new Error("Control request cancelled");
  if (response.status === 401 || response.status === 400) {
    const error = ControlWriteError.assert(payload);
    if (response.status === 401 && error.error === "unauthorized")
      return { kind: "unauthorized" };
    throw new Error("Control rejected source link request");
  }
  const result = RegisterIngestSourceLinkResult.assert(payload);
  if (response.status === 200 && result.kind === "registered") {
    if (
      result.ownerId !== actor ||
      result.groupId !== input.groupId ||
      canonicalChatKey(result.chat) !== canonicalChatKey(input.chat) ||
      result.registrationId !== input.registrationId ||
      result.localConnectionId !== input.localConnectionId ||
      result.linkEpoch !== input.linkEpoch ||
      result.accessRevision !== input.expectedAccessRevision ||
      result.ruleRevision !== input.expectedRuleRevision
    )
      throw new Error("Control source link response mismatch");
    return result;
  }
  if (
    (response.status === 403 && result.kind === "not_authorized") ||
    (response.status === 409 &&
      (result.kind === "access_changed" ||
        result.kind === "source_link_conflict"))
  )
    return result;
  throw new Error("Control source link response mismatch");
}

export async function registerIngestDevice(
  client: r<CookieClient>,
  origin: string,
  proposed: r<RegisterIngestDevice>,
  signal: r<AbortSignal>,
  isCurrent: r<() => boolean>,
): Promise<RegisterIngestDeviceResult | { kind: "unauthorized" }> {
  const url = new URL(origin);
  if (
    url.origin !== origin ||
    url.username !== "" ||
    url.password !== "" ||
    (url.protocol !== "https:" &&
      !(
        url.protocol === "http:" &&
        (url.hostname === "localhost" || url.hostname === "127.0.0.1")
      ))
  ) {
    throw new Error("Invalid control origin");
  }
  const body = JSON.stringify(RegisterIngestDevice.assert(proposed));
  const cookie = await client.getCookie();
  if (signal.aborted || !isCurrent())
    throw new Error("Control request cancelled");
  const response = await fetch(`${origin}/v1/ingest/devices`, {
    method: "POST",
    headers: { Cookie: cookie, "Content-Type": "application/json" },
    credentials: "omit",
    redirect: "error",
    body,
    signal,
  });
  if (signal.aborted || !isCurrent())
    throw new Error("Control request cancelled");
  const payload: unknown = await response.json();
  if (signal.aborted || !isCurrent())
    throw new Error("Control request cancelled");
  if (response.status === 401 || response.status === 400) {
    const error = ControlWriteError.assert(payload);
    if (response.status === 401 && error.error === "unauthorized")
      return { kind: "unauthorized" };
    throw new Error("Control rejected device registration request");
  }
  const result = RegisterIngestDeviceResult.assert(payload);
  if (
    (response.status === 200 && result.kind === "registered") ||
    (response.status === 409 && result.kind === "registration_conflict")
  ) {
    return result;
  }
  throw new Error("Control device registration response mismatch");
}

async function authorizedGet(
  client: r<CookieClient>,
  url: string,
  signal: r<AbortSignal>,
  isCurrent: r<() => boolean>,
): Promise<Response> {
  const cookie = await client.getCookie();
  if (signal.aborted || !isCurrent())
    throw new Error("Control request cancelled");
  return fetch(url, {
    headers: { Cookie: cookie },
    credentials: "omit",
    redirect: "error",
    signal,
  });
}

export async function readControlMe(
  client: r<CookieClient>,
  origin: string,
  signal: r<AbortSignal>,
  isCurrent: r<() => boolean>,
): Promise<ControlMe | null> {
  const response = await authorizedGet(
    client,
    `${origin}/v1/me`,
    signal,
    isCurrent,
  );
  if (signal.aborted || !isCurrent())
    throw new Error("Control request cancelled");
  if (response.status === 401) {
    ControlReadError.assert(await response.json());
    if (signal.aborted || !isCurrent())
      throw new Error("Control request cancelled");
    return null;
  }
  if (!response.ok) throw new Error("Control account request failed");
  const payload: unknown = await response.json();
  if (signal.aborted || !isCurrent())
    throw new Error("Control request cancelled");
  return ControlMe.assert(payload);
}

export async function readPaidGroups(
  client: r<CookieClient>,
  origin: string,
  after: string | null,
  signal: r<AbortSignal>,
): Promise<PaidGroupPage | null> {
  const url = new URL("/v1/groups", origin);
  url.searchParams.set("limit", "50");
  if (after !== null) url.searchParams.set("after", after);
  const response = await authorizedGet(
    client,
    url.href,
    signal,
    () => !signal.aborted,
  );
  if (response.status === 401) {
    ControlReadError.assert(await response.json());
    return null;
  }
  if (!response.ok) throw new Error("Control group request failed");
  return PaidGroupPage.assert(await response.json());
}

export async function createPaidGroup(
  client: r<CookieClient>,
  origin: string,
  proposed: r<CreatePaidGroup>,
  signal: r<AbortSignal>,
  isCurrent: r<() => boolean>,
): Promise<CreatePaidGroupResult | null> {
  const input = CreatePaidGroup.assert(proposed);
  const cookie = await client.getCookie();
  if (signal.aborted || !isCurrent())
    throw new Error("Control request cancelled");
  const response = await fetch(`${origin}/v1/groups`, {
    method: "POST",
    headers: { Cookie: cookie, "Content-Type": "application/json" },
    credentials: "omit",
    body: JSON.stringify(input),
    signal,
  });
  if (signal.aborted || !isCurrent())
    throw new Error("Control request cancelled");
  if (response.status === 401 || response.status === 400) {
    const error = ControlWriteError.assert(await response.json());
    if (error.error === "unauthorized" && response.status === 401) return null;
    throw new Error("Control rejected group creation request");
  }
  if (![200, 201, 403, 409].includes(response.status)) {
    throw new Error("Control group creation failed");
  }
  const result = CreatePaidGroupResult.assert(await response.json());
  if (
    (response.status === 201 && result.kind !== "created") ||
    (response.status === 200 && result.kind !== "existing") ||
    (response.status === 403 && result.kind !== "entitlement_required") ||
    (response.status === 409 && result.kind !== "operation_conflict")
  ) {
    throw new Error("Control group creation response mismatch");
  }
  return result;
}

async function selectionFetch(
  client: r<CookieClient>,
  url: string,
  method: "GET" | "POST" | "PATCH",
  signal: r<AbortSignal>,
  isCurrent: r<() => boolean>,
  body?: string,
): Promise<Response> {
  const cookie = await client.getCookie();
  if (signal.aborted || !isCurrent())
    throw new Error("Control request cancelled");
  const response = await fetch(url, {
    method,
    headers: {
      Cookie: cookie,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    credentials: "omit",
    ...(body === undefined ? {} : { body }),
    signal,
  });
  if (signal.aborted || !isCurrent())
    throw new Error("Control request cancelled");
  return response;
}

export type ChatSelectionReadResult =
  | { kind: "page"; page: ChatSelectionPage }
  | { kind: "unauthorized" | "forbidden" | "access_changed" };

export async function readChatSelectionPage(
  client: r<CookieClient>,
  origin: string,
  groupId: string,
  after: string | null,
  signal: r<AbortSignal>,
  isCurrent: r<() => boolean>,
): Promise<ChatSelectionReadResult> {
  const url = new URL(
    `/v1/groups/${encodeURIComponent(OpaqueId.assert(groupId))}/selection`,
    origin,
  );
  url.searchParams.set("limit", "50");
  if (after !== null) url.searchParams.set("after", OpaqueId.assert(after));
  const response = await selectionFetch(
    client,
    url.href,
    "GET",
    signal,
    isCurrent,
  );
  if (response.status === 200) {
    const page = ChatSelectionPage.assert(await response.json());
    if (signal.aborted || !isCurrent())
      throw new Error("Control request cancelled");
    for (const item of page.items) {
      if (
        item.chat_key !==
        canonicalChatKey({
          network: item.network,
          accountId: item.account_id,
          ...(item.realm_id === null ? {} : { realmId: item.realm_id }),
          conversationId: item.conversation_id,
        })
      ) {
        throw new Error("Control selection chat identity mismatch");
      }
    }
    if (signal.aborted || !isCurrent())
      throw new Error("Control request cancelled");
    return {
      kind: "page",
      page,
    };
  }
  const error = ChatSelectionReadError.assert(await response.json());
  if (signal.aborted || !isCurrent())
    throw new Error("Control request cancelled");
  if (
    (response.status === 401 && error.error === "unauthorized") ||
    (response.status === 403 && error.error === "forbidden") ||
    (response.status === 409 && error.error === "access_changed")
  ) {
    return { kind: error.error };
  }
  throw new Error("Control selection read failed");
}

export type RegisterBindingsResult =
  RegisterChatBindingsResult | { kind: "unauthorized" };

export async function registerChatBindings(
  client: r<CookieClient>,
  origin: string,
  proposed: r<RegisterChatBindings>,
  signal: r<AbortSignal>,
  isCurrent: r<() => boolean>,
): Promise<RegisterBindingsResult> {
  const input = RegisterChatBindings.assert(proposed);
  const response = await selectionFetch(
    client,
    `${origin}/v1/me/chat-bindings`,
    "POST",
    signal,
    isCurrent,
    JSON.stringify(input),
  );
  if (response.status === 401) {
    const error = ChatSelectionReadError.assert(await response.json());
    if (signal.aborted || !isCurrent())
      throw new Error("Control request cancelled");
    if (error.error === "unauthorized") return { kind: "unauthorized" };
    throw new Error("Control registration response mismatch");
  }
  if (response.status !== 200 && response.status !== 403) {
    throw new Error("Control chat registration failed");
  }
  const result = RegisterChatBindingsResult.assert(await response.json());
  if (signal.aborted || !isCurrent())
    throw new Error("Control request cancelled");
  if (
    (response.status === 200 && result.kind !== "registered") ||
    (response.status === 403 && result.kind !== "entitlement_required")
  ) {
    throw new Error("Control registration response mismatch");
  }
  return result;
}

export type ChatSelectionWriteResult =
  ChangeChatSelectionResult | { kind: "unauthorized" };

export async function changeChatSelection(
  client: r<CookieClient>,
  origin: string,
  groupId: string,
  proposed: r<ChangeChatSelection>,
  signal: r<AbortSignal>,
  isCurrent: r<() => boolean>,
): Promise<ChatSelectionWriteResult> {
  const input = ChangeChatSelection.assert(proposed);
  const response = await selectionFetch(
    client,
    `${origin}/v1/groups/${encodeURIComponent(OpaqueId.assert(groupId))}/selection`,
    "PATCH",
    signal,
    isCurrent,
    JSON.stringify(input),
  );
  if (response.status === 401) {
    const error = ChatSelectionReadError.assert(await response.json());
    if (signal.aborted || !isCurrent())
      throw new Error("Control request cancelled");
    if (error.error === "unauthorized") return { kind: "unauthorized" };
    throw new Error("Control selection response mismatch");
  }
  const payload: unknown = await response.json();
  if (signal.aborted || !isCurrent())
    throw new Error("Control request cancelled");
  if (ChangeChatSelectionResult.allows(payload)) {
    const result = ChangeChatSelectionResult.assert(payload);
    if (
      (response.status === 200 &&
        (result.kind === "changed" || result.kind === "existing")) ||
      (response.status === 403 && result.kind === "not_authorized") ||
      (response.status === 409 &&
        (result.kind === "operation_conflict" ||
          result.kind === "revision_conflict")) ||
      (response.status === 400 &&
        (result.kind === "unknown_chat" || result.kind === "invalid_selection"))
    ) {
      return result;
    }
  } else {
    ChatSelectionReadError.assert(payload);
  }
  throw new Error("Control selection response mismatch");
}
