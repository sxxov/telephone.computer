import { LocalConnection } from "@telephone/contracts/connector";
import {
  ReserveIngestResult,
  ingestResourceKey,
  type IngestScope,
} from "@telephone/contracts/control";
import {
  ContextClientFrame,
  ContextServerFrame,
  LocalOwnerContextQuery,
  sameLocalContextChat,
  MAX_CONTEXT_CALL_BYTES,
  MAX_CONTEXT_RESULT_BYTES,
  MAX_CONTEXT_CALL_MS,
  type ContextSocketGrant,
  type ContextCallAuthorization,
  type LocalContextSource,
} from "@telephone/contracts/context";
import {
  receivedScopeKey,
  receivedGrantKey,
} from "@telephone/contracts/ingest";
import { OpaqueId } from "@telephone/contracts/source";
import * as Crypto from "expo-crypto";

import {
  readLocalConnectorContext,
  readWhatsAppPreparationLink,
  type LinkedLocalAccount,
} from "../connectors/runtime";
import {
  readControlMe,
  issueOwnerContextTicket,
  checkOwnerContextCall,
  type CookieClient,
} from "./control";

export async function startOwnerContextResponder(
  client: r<CookieClient>,
  proposed: r<{
    controlOrigin: string;
    reservation: Extract<ReserveIngestResult, { kind: "reserved" }>;
    reservationOperationId: string;
    account: LinkedLocalAccount;
  }>,
  signal: r<AbortSignal>,
  isCurrent: r<() => boolean>,
): Promise<void> {
  const reserved = ReserveIngestResult.assert(
    JSON.parse(JSON.stringify(proposed.reservation)),
  );
  if (reserved.kind !== "reserved")
    throw new Error("Context reservation unavailable");
  const origin = proposed.controlOrigin;
  const controlURL = new URL(origin);
  if (
    controlURL.origin !== origin ||
    controlURL.username !== "" ||
    controlURL.password !== "" ||
    (controlURL.protocol !== "https:" &&
      !(
        controlURL.protocol === "http:" &&
        (controlURL.hostname === "localhost" ||
          controlURL.hostname === "127.0.0.1")
      ))
  )
    throw new Error("Invalid control origin");
  const operationId = OpaqueId.assert(proposed.reservationOperationId);
  const account = {
    accountId: OpaqueId.assert(proposed.account.accountId),
    connection: { ...LocalConnection.assert(proposed.account.connection) },
  };
  const scope = reserved.scope;
  const expectedScope = receivedScopeKey(scope);
  if (
    account.connection.network !== "whatsapp" ||
    scope.chat.network !== "whatsapp" ||
    scope.chat.realmId !== undefined ||
    scope.connectionId !== account.connection.connectionId ||
    scope.connectionGeneration !== account.connection.generation ||
    scope.chat.accountId !== account.accountId
  )
    throw new Error("Context account mismatch");
  const controller = new AbortController();
  const tasks = new Set<Promise<void>>();
  const hold = async <T>(work: r<() => Promise<T>>): Promise<T> => {
    const task = Promise.withResolvers<void>();
    tasks.add(task.promise);
    try {
      return await work();
    } finally {
      tasks.delete(task.promise);
      task.resolve();
    }
  };
  let socket: WebSocket | null = null;
  let grant: ContextSocketGrant | null = null;
  let socketDeadline = performance.now() + 30_000;
  let active: {
    frame: Extract<ContextServerFrame, { kind: "context_call" }>;
    controller: AbortController;
    deadline: number;
  } | null = null;
  const done = Promise.withResolvers<void>();
  const current = (): boolean =>
    !controller.signal.aborted &&
    isCurrent() &&
    performance.now() < socketDeadline;
  const abort = (): void => {
    controller.abort();
    active?.controller.abort();
    socket?.close();
    done.resolve();
  };
  signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) abort();
  const timer = setTimeout(abort, 30_000);
  const check = (): void => {
    if (!current()) throw new Error("Context responder cancelled");
  };
  const checkLink = async (): Promise<void> => {
    const link = await hold(() => readWhatsAppPreparationLink(account));
    check();
    if (
      link.connectionId !== scope.connectionId ||
      link.generation !== scope.connectionGeneration ||
      link.accountId !== scope.chat.accountId ||
      link.linkEpoch !== scope.linkEpoch
    )
      throw new Error("Context source changed");
  };
  const matchesScope = (other: r<IngestScope>): boolean =>
    receivedScopeKey(other) === expectedScope;
  const verifyCall = (
    authority: r<ContextCallAuthorization>,
    frame: r<Extract<ContextServerFrame, { kind: "context_call" }>>,
  ): void => {
    if (
      grant === null ||
      authority.grantId !== frame.grantId ||
      authority.socketId !== frame.socketId ||
      authority.callId !== frame.callId ||
      authority.ordinal !== frame.ordinal ||
      receivedGrantKey(authority.grant) !== receivedGrantKey(grant)
    )
      throw new Error("Context call authority changed");
  };
  try {
    check();
    const me = await hold(() =>
      readControlMe(client, origin, controller.signal, current),
    );
    check();
    if (me?.id !== scope.actorId) throw new Error("Context actor changed");
    await checkLink();
    const ticketStart = performance.now();
    const ticket = await hold(() =>
      issueOwnerContextTicket(
        client,
        origin,
        {
          purpose: "context_read",
          operationId,
          reservationId: reserved.reservationId,
          registrationId: scope.registrationId,
          sourceLinkId: scope.sourceLinkId,
          groupId: scope.groupId,
          chat: { ...scope.chat },
          connectionGeneration: scope.connectionGeneration,
          expectedAccessRevision: scope.accessRevision,
          expectedRuleRevision: scope.ruleRevision,
          assignmentId: scope.assignmentId,
          assignmentEpoch: scope.assignmentEpoch,
        },
        controller.signal,
        current,
      ),
    );
    check();
    if (
      ticket.kind !== "ticket" ||
      !matchesScope(ticket.scope) ||
      ticket.reservationId !== reserved.reservationId ||
      ticket.workerFence !== reserved.workerFence ||
      ticket.reservationUntil !== reserved.reservationUntil ||
      ingestResourceKey(ticket.resource) !==
        ingestResourceKey(reserved.resource) ||
      ticket.workerURL !== `${reserved.workerURL}/context`
    )
      throw new Error("Context ticket authority changed");
    socketDeadline = Math.min(socketDeadline, ticketStart + ticket.remainingMs);
    const worker = new URL(ticket.workerURL);
    if (
      worker.protocol !== "wss:" ||
      worker.href !== ticket.workerURL ||
      worker.username !== "" ||
      worker.password !== "" ||
      worker.search !== "" ||
      worker.hash !== "" ||
      worker.hostname === new URL(origin).hostname ||
      worker.pathname.length > 256 ||
      !/^\/[a-z0-9/-]+$/.test(worker.pathname)
    )
      throw new Error("Invalid context worker URL");
    const NativeWebSocket: {
      new (
        uri: string,
        protocols: undefined,
        options: r<{ headers: Record<string, string> }>,
      ): WebSocket;
    } = WebSocket;
    socket = new NativeWebSocket(ticket.workerURL, undefined, {
      headers: { Authorization: `Bearer ${ticket.ticket}` },
    });
    socket.onerror = (): void => {
      abort();
    };
    socket.onclose = (): void => {
      abort();
    };
    socket.onmessage = (event: r<MessageEvent>): void => {
      try {
        check();
        if (
          typeof event.data !== "string" ||
          new TextEncoder().encode(event.data).byteLength >
            MAX_CONTEXT_CALL_BYTES
        )
          throw new Error("Invalid context server frame");
        const frame = ContextServerFrame.assert(JSON.parse(event.data));
        if (frame.kind === "context_connected") {
          if (
            grant !== null ||
            frame.authority.grant.grantId !== ticket.grantId ||
            !matchesScope(frame.authority.grant.scope) ||
            frame.authority.grant.reservationId !== reserved.reservationId ||
            frame.authority.grant.workerFence !== reserved.workerFence ||
            frame.authority.grant.reservationUntil !==
              reserved.reservationUntil ||
            ingestResourceKey(frame.authority.grant.resource) !==
              ingestResourceKey(reserved.resource)
          )
            throw new Error("Context socket authority changed");
          grant = frame.authority.grant;
          socketDeadline = Math.min(
            socketDeadline,
            performance.now() + frame.authority.remainingMs,
          );
          check();
          socket?.send(
            JSON.stringify(
              ContextClientFrame.assert({
                version: 1,
                kind: "context_ready",
                grantId: grant.grantId,
                socketId: grant.socketId,
              }),
            ),
          );
          return;
        }
        if (
          grant === null ||
          frame.grantId !== grant.grantId ||
          frame.socketId !== grant.socketId
        )
          throw new Error("Foreign context socket");
        if (frame.kind === "context_cancel") {
          if (
            active === null ||
            active.frame.callId !== frame.callId ||
            active.frame.ordinal !== frame.ordinal
          )
            throw new Error("Foreign context cancel");
          active.controller.abort();
          abort();
          return;
        }
        if (active !== null) throw new Error("Concurrent context call");
        const query = LocalOwnerContextQuery.assert(
          JSON.parse(JSON.stringify(frame.query)),
        );
        if (
          query.connectionId !== scope.connectionId ||
          query.generation !== scope.connectionGeneration ||
          query.accountId !== account.accountId ||
          !sameLocalContextChat(query.chat, scope.chat) ||
          (query.kind === "ids"
            ? query.sources.some(
                (source: r<LocalContextSource>) =>
                  !sameLocalContextChat(source.chat, scope.chat),
              )
            : (query.kind === "local_neighbors" ||
                query.kind === "local_offset") &&
              !sameLocalContextChat(query.anchor.chat, scope.chat))
        )
          throw new Error("Foreign context query");
        const call = {
          frame,
          controller: new AbortController(),
          deadline: Math.min(
            performance.now() + frame.remainingMs,
            performance.now() + MAX_CONTEXT_CALL_MS,
            socketDeadline,
          ),
        };
        active = call;
        const callCurrent = (): boolean =>
          current() &&
          active === call &&
          !call.controller.signal.aborted &&
          performance.now() < call.deadline;
        const callTimer = setTimeout(
          () => {
            call.controller.abort();
            abort();
          },
          Math.max(1, call.deadline - performance.now()),
        );
        const run = async (): Promise<void> => {
          try {
            const digest = await hold(() =>
              Crypto.digestStringAsync(
                Crypto.CryptoDigestAlgorithm.SHA256,
                JSON.stringify(query),
              ),
            );
            if (!callCurrent() || digest !== frame.requestDigest)
              throw new Error("Context query digest changed");
            await checkLink();
            const before = performance.now();
            const authorized = await hold(() =>
              checkOwnerContextCall(
                client,
                origin,
                {
                  grantId: frame.grantId,
                  socketId: frame.socketId,
                  callId: frame.callId,
                  ordinal: frame.ordinal,
                },
                call.controller.signal,
                callCurrent,
              ),
            );
            if (!callCurrent() || authorized.kind !== "context_call_authorized")
              throw new Error("Context call unavailable");
            verifyCall(authorized, frame);
            call.deadline = Math.min(
              call.deadline,
              before + authorized.remainingMs,
            );
            if (!callCurrent()) throw new Error("Context call expired");
            const result = await hold(() =>
              readLocalConnectorContext(
                account.connection,
                account.accountId,
                query,
              ),
            );
            if (!callCurrent()) throw new Error("Context call cancelled");
            await checkLink();
            const postStart = performance.now();
            const rechecked = await hold(() =>
              checkOwnerContextCall(
                client,
                origin,
                {
                  grantId: frame.grantId,
                  socketId: frame.socketId,
                  callId: frame.callId,
                  ordinal: frame.ordinal,
                },
                call.controller.signal,
                callCurrent,
              ),
            );
            if (!callCurrent() || rechecked.kind !== "context_call_authorized")
              throw new Error("Context call unavailable");
            verifyCall(rechecked, frame);
            if (
              rechecked.authorizedAt !== authorized.authorizedAt ||
              rechecked.expiresAt !== authorized.expiresAt
            )
              throw new Error("Context call deadline changed");
            call.deadline = Math.min(
              call.deadline,
              postStart + rechecked.remainingMs,
            );
            const response = JSON.stringify(
              ContextClientFrame.assert({
                version: 1,
                kind: "context_result",
                grantId: frame.grantId,
                socketId: frame.socketId,
                callId: frame.callId,
                ordinal: frame.ordinal,
                requestDigest: frame.requestDigest,
                deadlineToken: frame.deadlineToken,
                result,
              }),
            );
            if (
              new TextEncoder().encode(response).byteLength >
              MAX_CONTEXT_RESULT_BYTES
            )
              throw new Error("Context response exceeds bound");
            await checkLink();
            if (!callCurrent() || socket?.readyState !== WebSocket.OPEN)
              throw new Error("Context call cancelled");
            socket.send(response);
          } catch {
            abort();
          } finally {
            clearTimeout(callTimer);
            if (active === call) active = null;
          }
        };
        void hold(run).catch(() => {
          abort();
        });
      } catch {
        abort();
      }
    };
    await done.promise;
  } finally {
    abort();
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
    if (socket !== null) {
      socket.onmessage = null;
      socket.onclose = null;
      socket.onerror = null;
      socket.close();
    }
    while (tasks.size !== 0) await Promise.allSettled([...tasks]);
    grant = null;
    active = null;
    socket = null;
  }
}
