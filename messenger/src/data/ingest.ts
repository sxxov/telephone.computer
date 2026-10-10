import {
  LocalPreparationCursor,
  type LocalPaidPreparationScope,
  type LocalPaidPreparationResult,
  LocalPaidPreparationResult as PreparationResult,
  LocalPaidUploadTransport,
  type LocalPaidUploadResult,
  type LocalSavedPaidUploadReady,
} from "@telephone/contracts/connector";
import {
  IngestScope,
  ingestResourceKey,
  type ReserveIngestResult,
} from "@telephone/contracts/control";
import {
  IngestServerFrame,
  StageDeclaration,
  UploadObservationBody,
  isOrdinaryOriginal,
  type IngestLease,
  type IngestDenial,
  type IngestSocketGrant,
  type ContinueAdmittedBatch,
  receivedGrantKey,
} from "@telephone/contracts/ingest";
import * as Crypto from "expo-crypto";
import {
  CanonicalChatRef,
  canonicalChatKey,
  OpaqueId,
  SafeNonnegativeRevision,
  type SourceMessageRef,
} from "@telephone/contracts/source";

import {
  readWhatsAppPreparationLink,
  preparePaidChatWindow,
  type LinkedLocalAccount,
  readPaidChatUpload,
  readSavedPaidChatUpload,
  recordPaidChatUploadResult,
  recordPaidChatTerminal,
  listPendingPaidChatTerminals,
} from "../connectors/runtime";
import {
  readControlMe,
  registerIngestDevice,
  registerIngestSourceLink,
  type CookieClient,
  reservePaidChatUpload,
  issuePaidChatUploadTicket,
  lookupIngestTerminal,
  claimAdmittedUploadContinuation,
} from "./control";
import { getInstallationId } from "./installation";
import { startOwnerContextResponder } from "./context";
import { LookupIngestTerminal } from "@telephone/contracts/observed-work";

export interface PaidChatUploadRecovery {
  identity: string;
  reservationOperationId: string;
  leaseOperationId: string;
  reservation: Extract<ReserveIngestResult, { kind: "reserved" }> | null;
  reservationDeadline: number;
  lease: IngestLease | null;
  leaseDeadline: number;
}

export type PaidChatUploadResult =
  | {
      kind: "received" | "committed";
      subsetThrough: string;
      pending: number;
      deferred: number;
      selectedTarget: SourceMessageRef | null;
      batchId: string;
      bodySha256: string;
    }
  | {
      kind: "saved_upload_committed";
      subsetThrough: string;
      selectedTarget: SourceMessageRef | null;
      batchId: string;
      bodySha256: string;
    }
  | { kind: "empty" | "unreplayable"; pending: number; deferred: number }
  | {
      kind: "saved_upload_unresolved";
      reason: "pending_receipt" | "source_changed";
    }
  | IngestDenial
  | { kind: Exclude<ReserveIngestResult["kind"], "reserved"> };

function uploadScopeIdentity(scope: r<IngestScope>): string {
  return JSON.stringify([
    scope.actorId,
    scope.sessionId,
    scope.registrationId,
    scope.sourceLinkId,
    scope.ownerConnectionId,
    scope.connectionId,
    scope.connectionGeneration,
    scope.linkEpoch,
    scope.groupId,
    canonicalChatKey(scope.chat),
    scope.accessRevision,
    scope.ruleRevision,
    scope.assignmentId,
    scope.assignmentEpoch,
  ]);
}

export async function uploadPaidChat(
  client: r<CookieClient>,
  proposed: r<{
    sessionId: string;
    preparation: Exclude<LocalPaidPreparationResult, { kind: "empty" }>;
    subsetAfter: string;
  }>,
  owned: wr<{ current: PaidChatUploadRecovery | null }>,
  signal: r<AbortSignal>,
  isCurrent: r<() => boolean>,
): Promise<PaidChatUploadResult> {
  if (signal.aborted || !isCurrent()) throw new Error("Upload cancelled");
  const parsed = PreparationResult.assert(proposed.preparation);
  if (parsed.kind === "empty") throw new Error("No prepared upload window");
  const preparation = {
    ...parsed,
    scope: { ...parsed.scope },
    window: { ...parsed.window },
  };
  const sessionId = OpaqueId.assert(proposed.sessionId);
  const subsetAfter = LocalPreparationCursor.assert(proposed.subsetAfter);
  const local = preparation.scope;
  const scope = IngestScope.assert({
    actorId: local.actorId,
    sessionId,
    registrationId: local.registrationId,
    sourceLinkId: local.sourceLinkId,
    ownerConnectionId: local.ownerConnectionId,
    connectionId: local.connectionId,
    connectionGeneration: preparation.generation,
    linkEpoch: local.linkEpoch,
    groupId: local.groupId,
    chat: {
      network: "whatsapp",
      accountId: local.accountId,
      conversationId: local.portalId,
    },
    accessRevision: local.accessRevision,
    ruleRevision: local.ruleRevision,
    assignmentId: local.assignmentId,
    assignmentEpoch: local.assignmentEpoch,
  });
  const expectedScope = uploadScopeIdentity(scope);
  const identity = JSON.stringify([
    local.controlOrigin,
    local.installationId,
    local.selectionMode,
    expectedScope,
  ]);
  if (
    owned.current?.identity !== identity ||
    (owned.current.reservation !== null &&
      performance.now() >= owned.current.reservationDeadline)
  )
    owned.current = {
      identity,
      reservationOperationId: Crypto.randomUUID(),
      leaseOperationId: Crypto.randomUUID(),
      reservation: null,
      reservationDeadline: 0,
      lease: null,
      leaseDeadline: 0,
    };
  const recovery = owned.current;
  if (recovery.lease !== null && performance.now() >= recovery.leaseDeadline) {
    recovery.lease = null;
    recovery.leaseDeadline = 0;
    recovery.leaseOperationId = Crypto.randomUUID();
  }
  const controller = new AbortController();
  let protocolFailure: Error | null = null;
  const abort = (): void => controller.abort(signal.reason);
  signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) abort();
  const timer = setTimeout(() => controller.abort("deadline"), 90_000);
  const current = (): boolean =>
    !controller.signal.aborted && isCurrent() && owned.current === recovery;
  const check = (): void => {
    if (protocolFailure !== null) throw protocolFailure;
    if (!current()) throw new Error("Upload cancelled");
  };
  const active: { socket: WebSocket | null; grant: IngestSocketGrant | null } =
    { socket: null, grant: null };
  let socketDeadline = 0;
  const connection = {
    version: 1,
    network: "whatsapp",
    connectionId: preparation.connectionId,
    generation: preparation.generation,
  } as const;
  let responder: Promise<void> | null = null;

  let queued: IngestServerFrame | null = null;
  let failed = false;
  let transportLost = false;
  let completionTimer: ReturnType<typeof setTimeout> | undefined;
  let responsePhase:
    | "connected"
    | "lease"
    | "ready_for_body"
    | "ready_for_saved_body"
    | "received"
    | "terminal_ready"
    | null = "connected";
  let expectedReceipt: { batchId: string; bodySha256: string } | null = null;
  let waiting: {
    resolve(value: r<IngestServerFrame>): void;
    reject(reason: r<Error>): void;
  } | null = null;
  const stop = (): void => {
    failed = true;
    queued = null;
    waiting?.reject(
      protocolFailure ?? new Error("Upload transport unavailable"),
    );
    waiting = null;
  };
  controller.signal.addEventListener("abort", stop, { once: true });
  const next = (): Promise<IngestServerFrame> => {
    check();
    if (failed)
      return Promise.reject(new Error("Upload transport unavailable"));
    if (queued !== null) {
      const frame = queued;
      queued = null;
      return Promise.resolve(frame);
    }
    if (waiting !== null)
      return Promise.reject(new Error("Upload already awaiting response"));
    return new Promise<IngestServerFrame>(
      (
        resolve: r<
          (value: r<IngestServerFrame | PromiseLike<IngestServerFrame>>) => void
        >,
        reject: r<(reason: r<Error>) => void>,
      ) => {
        waiting = { resolve, reject };
      },
    );
  };
  const send = (
    frame: r<
      | StageDeclaration
      | ContinueAdmittedBatch
      | { kind: "lease"; operationId: string }
    >,
  ): void => {
    check();
    if (
      active.socket === null ||
      active.socket.readyState !== WebSocket.OPEN ||
      performance.now() >= socketDeadline
    )
      throw new Error("Upload socket expired");
    const encoded = JSON.stringify(frame);
    if (new TextEncoder().encode(encoded).byteLength > 16384)
      throw new Error("Upload frame exceeds bound");
    active.socket.send(encoded);
  };
  const stopped = new Promise<never>(
    (
      _resolve: r<(value: never) => void>,
      reject: r<(reason: r<Error>) => void>,
    ) => {
      if (controller.signal.aborted) reject(new Error("Upload cancelled"));
      else
        controller.signal.addEventListener(
          "abort",
          () => reject(new Error("Upload cancelled")),
          { once: true },
        );
    },
  );
  const work = (async (): Promise<PaidChatUploadResult> => {
    check();
    const installationId = await getInstallationId();
    check();
    if (installationId !== local.installationId)
      throw new Error("Upload installation changed");
    const request = {
      operationId: recovery.reservationOperationId,
      registrationId: scope.registrationId,
      sourceLinkId: scope.sourceLinkId,
      groupId: scope.groupId,
      chat: { ...scope.chat },
      connectionGeneration: scope.connectionGeneration,
      expectedAccessRevision: scope.accessRevision,
      expectedRuleRevision: scope.ruleRevision,
      assignmentId: scope.assignmentId,
      assignmentEpoch: scope.assignmentEpoch,
    };
    const reserveBefore = performance.now();
    const reserved = await reservePaidChatUpload(
      client,
      local.controlOrigin,
      request,
      controller.signal,
      current,
    );
    check();
    if (reserved.kind !== "reserved") return reserved;
    if (
      uploadScopeIdentity(reserved.scope) !== expectedScope ||
      (recovery.reservation !== null &&
        (reserved.reservationId !== recovery.reservation.reservationId ||
          reserved.workerFence !== recovery.reservation.workerFence ||
          reserved.reservationUntil !== recovery.reservation.reservationUntil ||
          reserved.workerURL !== recovery.reservation.workerURL ||
          ingestResourceKey(reserved.resource) !==
            ingestResourceKey(recovery.reservation.resource)))
    )
      throw new Error("Reservation scope changed");
    const worker = new URL(reserved.workerURL);
    if (
      worker.protocol !== "wss:" ||
      worker.href !== reserved.workerURL ||
      worker.username !== "" ||
      worker.password !== "" ||
      worker.search !== "" ||
      worker.hash !== "" ||
      worker.hostname === new URL(local.controlOrigin).hostname ||
      !/^\/[a-zA-Z0-9/_-]{1,255}$/.test(worker.pathname)
    )
      throw new Error("Invalid upload worker URL");
    if (recovery.reservation === null) {
      recovery.reservation = reserved;
      recovery.reservationDeadline =
        reserveBefore +
        Math.min(
          120_000,
          Math.max(0, Date.parse(reserved.reservationUntil) - Date.now()),
        );
    }
    if (performance.now() >= recovery.reservationDeadline)
      throw new Error("Reservation expired");
    responder = startOwnerContextResponder(
      client,
      {
        controlOrigin: local.controlOrigin,
        reservation: reserved,
        reservationOperationId: recovery.reservationOperationId,
        account: { connection, accountId: local.accountId },
      },
      controller.signal,
      current,
    ).catch(() => {});
    const ticket = await issuePaidChatUploadTicket(
      client,
      local.controlOrigin,
      {
        ...request,
        reservationId: reserved.reservationId,
      },
      controller.signal,
      current,
    );
    check();
    if (ticket.kind !== "ticket") return ticket;
    if (
      uploadScopeIdentity(ticket.scope) !== expectedScope ||
      ticket.reservationId !== reserved.reservationId ||
      ticket.workerFence !== reserved.workerFence ||
      ticket.reservationUntil !== reserved.reservationUntil ||
      ticket.workerURL !== reserved.workerURL ||
      ingestResourceKey(ticket.resource) !==
        ingestResourceKey(reserved.resource)
    )
      throw new Error("Ticket scope changed");
    socketDeadline = Math.min(
      performance.now() + 30_000,
      recovery.reservationDeadline,
    );
    const NativeWebSocket: {
      new (
        uri: string,
        protocols: undefined,
        options: r<{ headers: Record<string, string> }>,
      ): WebSocket;
    } = WebSocket;
    active.socket = new NativeWebSocket(worker.href, undefined, {
      headers: { Authorization: `Bearer ${ticket.ticket}` },
    });
    active.socket.onmessage = (event: r<{ data: unknown }>): void => {
      try {
        if (
          !current() ||
          failed ||
          typeof event.data !== "string" ||
          event.data.length > 32768 ||
          new TextEncoder().encode(event.data).byteLength > 32768
        )
          throw new Error("Upload response invalid");
        const frame = IngestServerFrame.assert(JSON.parse(event.data));
        switch (frame.kind) {
          case "attempts_exhausted":
          case "batch_conflict":
          case "not_authorized":
          case "access_changed":
          case "operation_conflict":
          case "reservation_unavailable":
          case "chat_upload_locked":
          case "lease_expired":
          case "invalid_payload":
          case "capacity_exhausted":
          case "reupload_required":
            break;
          case "connected":
          case "lease":
          case "ready_for_body":
          case "ready_for_saved_body":
          case "received":
          case "terminal_ready":
            if (frame.kind !== responsePhase)
              throw new Error("Unexpected upload response");
            break;
        }
        if (frame.kind === "received") {
          if (
            expectedReceipt === null ||
            active.grant === null ||
            frame.batchId !== expectedReceipt.batchId ||
            frame.workerFence !== active.grant.workerFence ||
            frame.reservationUntil !== active.grant.reservationUntil
          )
            throw new Error("Upload receipt mismatch");
          responsePhase = "terminal_ready";
        } else {
          if (
            frame.kind === "terminal_ready" &&
            (expectedReceipt === null ||
              frame.batchId !== expectedReceipt.batchId ||
              frame.bodySha256 !== expectedReceipt.bodySha256)
          )
            throw new Error("Upload completion mismatch");
          responsePhase = null;
        }
        if (waiting !== null) {
          const pending = waiting;
          waiting = null;
          pending.resolve(frame);
        } else if (queued === null) queued = frame;
        else throw new Error("Unexpected upload response");
      } catch {
        protocolFailure = new Error("Upload response invalid");
        stop();
        active.socket?.close();
      }
    };
    active.socket.onerror = (): void => {
      transportLost = true;
      stop();
    };
    active.socket.onclose = (): void => {
      transportLost = true;
      stop();
    };
    const connected = await next();
    check();
    if (connected.kind !== "connected") {
      if (
        connected.kind === "lease" ||
        connected.kind === "ready_for_body" ||
        connected.kind === "received" ||
        connected.kind === "terminal_ready" ||
        connected.kind === "ready_for_saved_body"
      )
        throw new Error("Unexpected upload response");
      return connected;
    }
    active.grant = connected.grant;
    if (
      uploadScopeIdentity(active.grant.scope) !== expectedScope ||
      active.grant.grantId !== ticket.grantId ||
      active.grant.reservationId !== reserved.reservationId ||
      active.grant.workerFence !== reserved.workerFence ||
      active.grant.reservationUntil !== reserved.reservationUntil ||
      ingestResourceKey(active.grant.resource) !==
        ingestResourceKey(reserved.resource)
    )
      throw new Error("Socket scope changed");
    const acquiredBefore = performance.now();
    responsePhase = "lease";
    send({ kind: "lease", operationId: recovery.leaseOperationId });
    const acquired = await next();
    check();
    if (acquired.kind !== "lease") {
      if (
        acquired.kind === "connected" ||
        acquired.kind === "ready_for_body" ||
        acquired.kind === "received" ||
        acquired.kind === "terminal_ready" ||
        acquired.kind === "ready_for_saved_body"
      )
        throw new Error("Unexpected upload response");
      if (acquired.kind === "lease_expired") {
        recovery.lease = null;
        recovery.leaseDeadline = 0;
        recovery.leaseOperationId = Crypto.randomUUID();
      }
      return acquired;
    }
    if (
      recovery.lease !== null &&
      (recovery.lease.leaseId !== acquired.lease.leaseId ||
        recovery.lease.generation !== acquired.lease.generation)
    )
      throw new Error("Lease changed");
    recovery.lease = acquired.lease;
    recovery.leaseDeadline = Math.min(
      recovery.leaseDeadline || Infinity,
      acquiredBefore + acquired.lease.remainingMs,
      socketDeadline,
    );
    const transport = LocalPaidUploadTransport.assert({
      version: 1,
      sessionId,
      reservationId: active.grant.reservationId,
      grantId: active.grant.grantId,
      socketId: active.grant.socketId,
      leaseId: acquired.lease.leaseId,
      leaseGeneration: acquired.lease.generation,
      workerFence: active.grant.workerFence,
    });
    let native: LocalPaidUploadResult | LocalSavedPaidUploadReady =
      await readPaidChatUpload(connection, preparation, subsetAfter, transport);
    check();
    if (native.kind === "attempts_exhausted") return { kind: native.kind };
    if (native.kind === "saved_upload_unresolved") {
      if (native.reason !== "pending_receipt")
        return { kind: native.kind, reason: native.reason };
      const candidates: LookupIngestTerminal[] = [];
      let afterBatchId = "";
      let boundedComplete = false;
      for (let page = 0; page < 10; page++) {
        const items = await listPendingPaidChatTerminals(
          connection,
          {
            controlOrigin: local.controlOrigin,
            actorId: local.actorId,
            installationId,
          },
          afterBatchId,
          10,
        );
        check();
        for (const item of items)
          if (
            item.registrationId === local.registrationId &&
            item.sourceLinkId === local.sourceLinkId &&
            item.ownerConnectionId === local.ownerConnectionId &&
            item.localConnectionId === local.connectionId &&
            item.linkEpoch === local.linkEpoch &&
            item.windowId === preparation.window.windowId &&
            item.windowIdentityDigest === preparation.window.identityDigest
          )
            candidates.push(item);
        if (items.length < 10) {
          boundedComplete = true;
          break;
        }
        afterBatchId = items[items.length - 1]?.batchId ?? afterBatchId;
      }
      const lookup = candidates[0];
      if (!boundedComplete || candidates.length !== 1 || lookup === undefined)
        return { kind: "saved_upload_unresolved", reason: "pending_receipt" };
      const saved = await readSavedPaidChatUpload(
        connection,
        {
          controlOrigin: local.controlOrigin,
          actorId: local.actorId,
          installationId,
        },
        lookup,
      );
      check();
      if (saved.kind !== "saved_ready")
        return {
          kind: "saved_upload_unresolved",
          reason:
            saved.reason === "source_changed"
              ? "source_changed"
              : "pending_receipt",
        };
      for (const key of [
        "controlOrigin",
        "actorId",
        "installationId",
        "registrationId",
        "sourceLinkId",
        "ownerConnectionId",
        "connectionId",
        "network",
        "accountId",
        "linkEpoch",
        "groupId",
        "portalId",
        "accessRevision",
        "ruleRevision",
        "selectionMode",
        "assignmentId",
        "assignmentEpoch",
      ] as const)
        if (saved.scope[key] !== local[key])
          throw new Error("Saved upload scope changed");
      if (
        saved.scopeId !== preparation.scopeId ||
        saved.windowId !== preparation.window.windowId ||
        saved.windowAfter !== preparation.window.afterSequence ||
        saved.windowThrough !== preparation.window.throughSequence ||
        saved.windowIdentityDigest !== preparation.window.identityDigest ||
        saved.subsetAfter !== subsetAfter
      )
        throw new Error("Saved upload window changed");
      native = saved;
    }
    if (native.kind !== "ready" && native.kind !== "saved_ready")
      return {
        kind: native.kind,
        pending: native.pending,
        deferred: native.deferred,
      };
    const bytes = new TextEncoder().encode(native.bodyJson);
    let body: UploadObservationBody;
    try {
      body = UploadObservationBody.assert(JSON.parse(native.bodyJson));
    } catch {
      throw new Error("Native upload body invalid");
    }
    if (
      bytes.byteLength !== native.bodyBytes ||
      body.connectionId !== scope.connectionId ||
      body.connectionGeneration !==
        (native.kind === "saved_ready"
          ? native.originalGeneration
          : scope.connectionGeneration) ||
      canonicalChatKey(body.chat) !== canonicalChatKey(scope.chat) ||
      body.after !== subsetAfter ||
      body.through !== native.subsetThrough ||
      body.observations.length !== native.observationCount ||
      (native.kind === "ready" &&
        native.observationCount + native.pending + native.deferred >
          preparation.window.count)
    )
      throw new Error("Native upload body mismatch");
    let previous = BigInt(body.after);
    const identities = new Set<string>();
    for (const observation of body.observations) {
      const sequence = BigInt(observation.sequence);
      const key = JSON.stringify([observation.kind, observation.eventId]);
      if (
        sequence <= previous ||
        sequence > BigInt(body.through) ||
        identities.has(key) ||
        canonicalChatKey(observation.source.chat) !==
          canonicalChatKey(scope.chat)
      )
        throw new Error("Native upload observation mismatch");
      identities.add(key);
      previous = sequence;
    }
    if (previous !== BigInt(body.through))
      throw new Error("Native upload range mismatch");
    const digest = await Crypto.digestStringAsync(
      Crypto.CryptoDigestAlgorithm.SHA256,
      native.bodyJson,
    );
    check();
    if (
      digest !== native.bodySha256 ||
      performance.now() >= recovery.leaseDeadline
    )
      throw new Error("Native upload digest or lease mismatch");
    const selected = body.observations.find(isOrdinaryOriginal);
    const selectedTarget =
      selected === undefined
        ? null
        : { ...selected.source, chat: { ...selected.source.chat } };
    expectedReceipt = {
      batchId: native.batchId,
      bodySha256: native.bodySha256,
    };
    if (native.kind === "saved_ready") {
      let terminal = await lookupIngestTerminal(
        client,
        local.controlOrigin,
        native.lookup,
        controller.signal,
        current,
      );
      check();
      const claim =
        terminal.kind === "pending"
          ? await claimAdmittedUploadContinuation(
              client,
              local.controlOrigin,
              {
                version: 1,
                operationId: recovery.reservationOperationId,
                batchId: native.batchId,
                windowId: native.windowId,
                windowIdentityDigest: native.windowIdentityDigest,
                bodySha256: native.bodySha256,
                reservationId: active.grant.reservationId,
              },
              controller.signal,
              current,
            )
          : null;
      check();
      if (claim?.kind === "already_terminal") {
        terminal = await lookupIngestTerminal(
          client,
          local.controlOrigin,
          native.lookup,
          controller.signal,
          current,
        );
        check();
      }
      if (terminal.kind === "committed") {
        await recordPaidChatTerminal(
          connection,
          {
            controlOrigin: local.controlOrigin,
            actorId: scope.actorId,
            installationId,
          },
          native.lookup,
          terminal,
        );
        check();
        return {
          kind: "saved_upload_committed",
          subsetThrough: native.subsetThrough,
          selectedTarget,
          batchId: native.batchId,
          bodySha256: native.bodySha256,
        };
      }
      if (claim?.kind !== "claimed")
        return {
          kind: "saved_upload_unresolved",
          reason:
            claim?.kind === "source_changed"
              ? "source_changed"
              : "pending_receipt",
        };
      for (const key of [
        "batchId",
        "scopeId",
        "windowId",
        "windowAfter",
        "windowThrough",
        "windowIdentityDigest",
        "subsetAfter",
        "subsetThrough",
        "encoderVersion",
        "bodySha256",
        "bodyBytes",
        "observationCount",
      ] as const)
        if (claim[key] !== native[key])
          throw new Error("Continuation claim changed saved batch");
      if (
        claim.workerFence !== active.grant.workerFence ||
        claim.reservationUntil !== active.grant.reservationUntil ||
        ingestResourceKey(claim.resource) !==
          ingestResourceKey(active.grant.resource)
      )
        throw new Error("Continuation execution changed");
      responsePhase = "ready_for_saved_body";
      send({
        version: 1,
        kind: "continue_admitted_batch",
        operationId: recovery.reservationOperationId,
        continuationId: claim.continuationId,
        batchId: native.batchId,
        bodySha256: native.bodySha256,
        leaseId: transport.leaseId,
        leaseGeneration: transport.leaseGeneration,
      });
      const ready = await next();
      check();
      if (ready.kind !== "ready_for_saved_body")
        return { kind: "saved_upload_unresolved", reason: "pending_receipt" };
      for (const key of [
        "batchId",
        "scopeId",
        "windowId",
        "windowAfter",
        "windowThrough",
        "windowIdentityDigest",
        "subsetAfter",
        "subsetThrough",
        "encoderVersion",
        "bodySha256",
        "bodyBytes",
        "observationCount",
        "lookupDigest",
        "bindingDigest",
        "memberDigest",
      ] as const)
        if (ready[key] !== native[key])
          throw new Error("Continuation body authority changed");
      const executionDigest = await Crypto.digestStringAsync(
        Crypto.CryptoDigestAlgorithm.SHA256,
        "telephone.continuation-execution.v1\0" +
          JSON.stringify([
            claim.continuationId,
            receivedGrantKey(active.grant),
            transport.leaseId,
            transport.leaseGeneration,
          ]),
      );
      check();
      if (
        ready.continuationId !== claim.continuationId ||
        ready.executionDigest !== executionDigest ||
        performance.now() >= recovery.leaseDeadline
      )
        throw new Error("Continuation execution authority changed");
    } else {
      const declaration = StageDeclaration.assert({
        version: 1,
        kind: "declare",
        operationId: Crypto.randomUUID(),
        batchId: native.batchId,
        leaseId: transport.leaseId,
        leaseGeneration: transport.leaseGeneration,
        scopeId: native.scopeId,
        windowId: native.windowId,
        windowAfter: native.windowAfter,
        windowThrough: native.windowThrough,
        windowIdentityDigest: native.windowIdentityDigest,
        subsetAfter: native.subsetAfter,
        subsetThrough: native.subsetThrough,
        encoderVersion: native.encoderVersion,
        bodySha256: native.bodySha256,
        bodyBytes: native.bodyBytes,
        observationCount: native.observationCount,
      });
      const declaredBefore = performance.now();
      expectedReceipt = {
        batchId: native.batchId,
        bodySha256: native.bodySha256,
      };
      responsePhase = "ready_for_body";
      send(declaration);
      const ready = await next();
      check();
      if (ready.kind !== "ready_for_body") {
        if (
          ready.kind === "connected" ||
          ready.kind === "lease" ||
          ready.kind === "received" ||
          ready.kind === "terminal_ready" ||
          ready.kind === "ready_for_saved_body"
        )
          throw new Error("Unexpected upload response");
        return ready;
      }
      for (const key of [
        "version",
        "kind",
        "operationId",
        "batchId",
        "leaseId",
        "leaseGeneration",
        "scopeId",
        "windowId",
        "windowAfter",
        "windowThrough",
        "windowIdentityDigest",
        "subsetAfter",
        "subsetThrough",
        "encoderVersion",
        "bodySha256",
        "bodyBytes",
        "observationCount",
      ] as const)
        if (ready.admission.declaration[key] !== declaration[key])
          throw new Error("Stage declaration mismatch");
      const echo = ready.admission.grant;
      if (
        uploadScopeIdentity(echo.scope) !== expectedScope ||
        echo.grantId !== active.grant.grantId ||
        echo.socketId !== active.grant.socketId ||
        echo.socketUntil !== active.grant.socketUntil ||
        echo.reservationId !== active.grant.reservationId ||
        echo.reservationUntil !== active.grant.reservationUntil ||
        echo.workerFence !== active.grant.workerFence ||
        ingestResourceKey(echo.resource) !==
          ingestResourceKey(active.grant.resource) ||
        performance.now() >=
          Math.min(
            declaredBefore + ready.admission.remainingMs,
            recovery.leaseDeadline,
            socketDeadline,
          )
      )
        throw new Error("Stage admission mismatch or expired");
    }
    check();
    if (active.socket.readyState !== WebSocket.OPEN || failed)
      throw new Error("Upload socket unavailable");
    responsePhase = "received";
    active.socket.send(bytes);
    const received = await next();
    check();
    if (received.kind !== "received") {
      if (
        received.kind === "connected" ||
        received.kind === "lease" ||
        received.kind === "ready_for_body" ||
        received.kind === "terminal_ready" ||
        received.kind === "ready_for_saved_body"
      )
        throw new Error("Unexpected upload response");
      return received;
    }
    if (
      received.batchId !== native.batchId ||
      received.workerFence !== active.grant.workerFence ||
      received.reservationUntil !== active.grant.reservationUntil
    )
      throw new Error("Upload receipt mismatch");
    if (native.kind === "ready") {
      await recordPaidChatUploadResult(
        connection,
        local,
        native.batchId,
        native.bodySha256,
        transport,
        { kind: "received" },
      );
    }
    check();
    const lookup =
      native.kind === "saved_ready"
        ? native.lookup
        : LookupIngestTerminal.assert({
            registrationId: scope.registrationId,
            sourceLinkId: scope.sourceLinkId,
            ownerConnectionId: scope.ownerConnectionId,
            localConnectionId: scope.connectionId,
            connectionGeneration: scope.connectionGeneration,
            linkEpoch: scope.linkEpoch,
            batchId: native.batchId,
            windowId: native.windowId,
            windowIdentityDigest: native.windowIdentityDigest,
            bodySha256: native.bodySha256,
          });
    let result = await lookupIngestTerminal(
      client,
      local.controlOrigin,
      lookup,
      controller.signal,
      current,
    );
    check();
    if (result.kind === "pending") {
      const deadline = Math.min(socketDeadline, recovery.reservationDeadline);
      let expired = performance.now() >= deadline;
      let hint: IngestServerFrame | null = null;
      if (!expired && !transportLost) {
        completionTimer = setTimeout(
          () => {
            expired = true;
            stop();
          },
          Math.max(1, deadline - performance.now()),
        );
        try {
          hint = await next();
          check();
        } catch (error) {
          check();
          if (!expired && !transportLost) throw error;
        } finally {
          clearTimeout(completionTimer);
          completionTimer = undefined;
        }
      }
      check();
      if (hint?.kind === "terminal_ready")
        result = await lookupIngestTerminal(
          client,
          local.controlOrigin,
          lookup,
          controller.signal,
          current,
        );
    }
    check();
    if (result.kind === "committed") {
      await recordPaidChatTerminal(
        connection,
        {
          controlOrigin: local.controlOrigin,
          actorId: scope.actorId,
          installationId,
        },
        lookup,
        result,
      );
      check();
      if (native.kind === "saved_ready")
        return {
          kind: "saved_upload_committed",
          subsetThrough: native.subsetThrough,
          selectedTarget,
          batchId: native.batchId,
          bodySha256: native.bodySha256,
        };
      return {
        kind: "committed",
        subsetThrough: native.subsetThrough,
        pending: native.pending,
        deferred: native.deferred,
        selectedTarget,
        batchId: native.batchId,
        bodySha256: native.bodySha256,
      };
    }
    if (native.kind === "saved_ready")
      return { kind: "saved_upload_unresolved", reason: "pending_receipt" };
    return {
      kind: "received",
      subsetThrough: native.subsetThrough,
      pending: native.pending,
      deferred: native.deferred,
      selectedTarget,
      batchId: native.batchId,
      bodySha256: native.bodySha256,
    };
  })();
  try {
    return await Promise.race([work, stopped]);
  } finally {
    clearTimeout(timer);
    clearTimeout(completionTimer);
    signal.removeEventListener("abort", abort);
    try {
      if (
        signal.aborted &&
        signal.reason === "cancel" &&
        active.socket?.readyState === WebSocket.OPEN &&
        active.grant !== null &&
        recovery.lease !== null
      ) {
        active.socket.send(
          JSON.stringify({
            kind: "release",
            leaseId: recovery.lease.leaseId,
            leaseGeneration: recovery.lease.generation,
          }),
        );
        recovery.lease = null;
        recovery.leaseDeadline = 0;
        recovery.leaseOperationId = Crypto.randomUUID();
      }
    } finally {
      stop();
      try {
        if (active.socket !== null) {
          active.socket.onmessage = null;
          active.socket.onclose = null;
          active.socket.onerror = null;
          active.socket.close();
        }
      } finally {
        active.socket = null;
        active.grant = null;
        controller.abort("finished");
        await work.catch(() => {});
        if (responder !== null) await responder;
      }
    }
  }
}

export async function recoverPaidChatTerminals(
  client: r<CookieClient>,
  origin: string,
  actorId: string,
  account: r<LinkedLocalAccount>,
  signal: r<AbortSignal>,
  isCurrent: r<() => boolean>,
): Promise<{ recorded: number; pending: number }> {
  const controller = new AbortController();
  const abort = (): void => controller.abort();
  signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) abort();
  const deadline = performance.now() + 30_000;
  const timer = setTimeout(abort, 30_000);
  const current = (): boolean =>
    !controller.signal.aborted && isCurrent() && performance.now() < deadline;
  const check = (): void => {
    if (!current()) throw new Error("Terminal recovery cancelled");
  };
  let recorded = 0;
  try {
    check();
    const installationId = await getInstallationId();
    check();
    const me = await readControlMe(client, origin, controller.signal, current);
    check();
    if (me?.id !== actorId) throw new Error("Terminal recovery actor changed");
    const scope = { controlOrigin: origin, actorId, installationId };
    const items = await listPendingPaidChatTerminals(
      account.connection,
      scope,
      "",
      10,
    );
    check();
    for (const lookup of items) {
      check();
      const result = await lookupIngestTerminal(
        client,
        origin,
        lookup,
        controller.signal,
        current,
      );
      check();
      if (result.kind === "committed") {
        await recordPaidChatTerminal(account.connection, scope, lookup, result);
        check();
        recorded++;
      }
    }
    return { recorded, pending: items.length - recorded };
  } finally {
    controller.abort();
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
  }
}

export interface PaidChatPreparationInput {
  origin: string;
  actorId: string;
  sessionId: string;
  account: LinkedLocalAccount;
  chat: CanonicalChatRef;
  groupId: string;
  expectedAccessRevision: number;
  expectedRuleRevision: number;
  selectionMode: "all" | "explicit";
  expectedAfterSequence: string;
}

export async function preparePaidChat(
  client: r<CookieClient>,
  proposed: r<PaidChatPreparationInput>,
  signal: r<AbortSignal>,
  isCurrent: r<() => boolean>,
): Promise<LocalPaidPreparationResult> {
  const input = {
    ...proposed,
    chat: { ...CanonicalChatRef.assert(proposed.chat) },
    account: {
      accountId: proposed.account.accountId,
      connection: { ...proposed.account.connection },
    },
  };
  OpaqueId.assert(input.actorId);
  OpaqueId.assert(input.sessionId);
  OpaqueId.assert(input.groupId);
  SafeNonnegativeRevision.assert(input.expectedAccessRevision);
  SafeNonnegativeRevision.assert(input.expectedRuleRevision);
  LocalPreparationCursor.assert(input.expectedAfterSequence);
  const origin = new URL(input.origin);
  if (
    origin.origin !== input.origin ||
    origin.username !== "" ||
    origin.password !== "" ||
    (origin.protocol !== "https:" &&
      !(
        origin.protocol === "http:" &&
        (origin.hostname === "localhost" || origin.hostname === "127.0.0.1")
      ))
  )
    throw new Error("Invalid control origin");
  if (
    input.chat.network !== "whatsapp" ||
    input.chat.realmId !== undefined ||
    input.account.connection.network !== "whatsapp" ||
    input.chat.accountId !== input.account.accountId
  )
    throw new Error("Chat unavailable for preparation");
  const controller = new AbortController();
  const abort = (): void => controller.abort();
  signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) controller.abort();
  const deadline = setTimeout(abort, 30_000);
  const current = (): boolean => !controller.signal.aborted && isCurrent();
  const stopped = new Promise<never>(
    (
      _resolve: r<(value: r<never | PromiseLike<never>>) => void>,
      reject: r<(reason?: unknown) => void>,
    ) => {
      if (controller.signal.aborted) reject(new Error("Preparation cancelled"));
      else
        controller.signal.addEventListener(
          "abort",
          () => reject(new Error("Preparation cancelled")),
          { once: true },
        );
    },
  );
  const operation = (async (): Promise<LocalPaidPreparationResult> => {
    if (!current()) throw new Error("Preparation cancelled");
    const link = await readWhatsAppPreparationLink(input.account);
    if (!current()) throw new Error("Preparation cancelled");
    const installationId = await getInstallationId();
    if (!current()) throw new Error("Preparation cancelled");
    const cookie = await client.getCookie();
    if (!current()) throw new Error("Preparation cancelled");
    const snapshot: CookieClient = {
      getCookie: async (): Promise<string> => cookie,
    };
    const me = await readControlMe(
      snapshot,
      input.origin,
      controller.signal,
      current,
    );
    if (!current()) throw new Error("Preparation cancelled");
    if (me?.id !== input.actorId) throw new Error("Account session changed");
    const device = await registerIngestDevice(
      snapshot,
      input.origin,
      { installationId },
      controller.signal,
      current,
    );
    if (!current()) throw new Error("Preparation cancelled");
    if (device.kind !== "registered")
      throw new Error("Device registration unavailable");
    const source = await registerIngestSourceLink(
      snapshot,
      input.origin,
      input.actorId,
      {
        registrationId: device.registrationId,
        localConnectionId: link.connectionId,
        linkEpoch: link.linkEpoch,
        groupId: input.groupId,
        chat: input.chat,
        expectedAccessRevision: input.expectedAccessRevision,
        expectedRuleRevision: input.expectedRuleRevision,
      },
      controller.signal,
      current,
    );
    if (!current()) throw new Error("Preparation cancelled");
    if (
      source.kind !== "registered" ||
      source.selectionMode !== input.selectionMode ||
      canonicalChatKey(source.chat) !== canonicalChatKey(input.chat)
    )
      throw new Error("Group preparation access changed");
    const scope: LocalPaidPreparationScope = {
      version: 1,
      controlOrigin: input.origin,
      actorId: input.actorId,
      installationId,
      registrationId: device.registrationId,
      sourceLinkId: source.sourceLinkId,
      ownerConnectionId: source.ownerConnectionId,
      connectionId: link.connectionId,
      network: "whatsapp",
      accountId: link.accountId,
      linkEpoch: link.linkEpoch,
      groupId: input.groupId,
      portalId: input.chat.conversationId,
      accessRevision: source.accessRevision,
      ruleRevision: source.ruleRevision,
      selectionMode: source.selectionMode,
      assignmentId: source.assignmentId,
      assignmentEpoch: source.assignmentEpoch,
    };
    let afterSequence = input.expectedAfterSequence;
    let saved: LocalSavedPaidUploadReady | null = null;
    if (afterSequence === "0") {
      let candidate: LookupIngestTerminal | null = null;
      let ambiguous = false;
      let afterBatchId = "";
      let complete = false;
      for (let page = 0; page < 10; page++) {
        const items = await listPendingPaidChatTerminals(
          input.account.connection,
          scope,
          afterBatchId,
          10,
        );
        if (!current()) throw new Error("Preparation cancelled");
        for (const item of items) {
          if (
            item.registrationId !== scope.registrationId ||
            item.sourceLinkId !== scope.sourceLinkId ||
            item.ownerConnectionId !== scope.ownerConnectionId ||
            item.localConnectionId !== scope.connectionId ||
            item.linkEpoch !== scope.linkEpoch
          )
            continue;
          if (candidate !== null) ambiguous = true;
          else candidate = item;
        }
        if (items.length < 10) {
          complete = true;
          break;
        }
        afterBatchId = items[items.length - 1]!.batchId;
      }
      if (!complete || ambiguous)
        throw new Error("Saved preparation selection unavailable");
      if (candidate !== null) {
        const restored = await readSavedPaidChatUpload(
          input.account.connection,
          scope,
          candidate,
        );
        if (!current()) throw new Error("Preparation cancelled");
        if (restored.kind !== "saved_ready")
          throw new Error("Saved preparation source unavailable");
        for (const key of [
          "version",
          "controlOrigin",
          "actorId",
          "installationId",
          "registrationId",
          "sourceLinkId",
          "ownerConnectionId",
          "connectionId",
          "network",
          "accountId",
          "linkEpoch",
          "groupId",
          "portalId",
          "accessRevision",
          "ruleRevision",
          "selectionMode",
          "assignmentId",
          "assignmentEpoch",
        ] as const)
          if (restored.scope[key] !== scope[key])
            throw new Error("Saved preparation scope changed");
        saved = restored;
        afterSequence = saved.windowAfter;
      }
    }
    const result = await preparePaidChatWindow(
      input.account.connection,
      scope,
      afterSequence,
    );
    if (!current()) throw new Error("Preparation cancelled");
    if (
      saved !== null &&
      (result.kind !== "replayed" ||
        result.scopeId !== saved.scopeId ||
        result.window.windowId !== saved.windowId ||
        result.window.identityDigest !== saved.windowIdentityDigest ||
        result.window.afterSequence !== saved.windowAfter ||
        result.window.throughSequence !== saved.windowThrough ||
        result.continuation.kind !== "blocked" ||
        result.continuation.reason !== "pending_receipt" ||
        !result.continuation.unresolvedReceipts ||
        result.continuation.subsetAfter !== saved.subsetAfter)
    )
      throw new Error("Saved preparation window changed");
    return result;
  })();
  try {
    return await Promise.race([operation, stopped]);
  } finally {
    clearTimeout(deadline);
    signal.removeEventListener("abort", abort);
  }
}
