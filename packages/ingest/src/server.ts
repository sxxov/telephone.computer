import {
  CheckIngestActivation,
  IngestActivation,
  IngestActivationReceipt,
  IngestClientFrame,
  IngestDenial,
  IngestServerFrame,
  IngestSocketGrant,
  MAX_UPLOAD_BATCH_BYTES,
  StageAdmission,
  RecordedReceivedManifest,
  MAX_RECEIVED_METADATA_BYTES,
  MAX_SOURCE_ORIGINAL_REQUEST_BYTES,
  MAX_SOURCE_ORIGINAL_RESULT_BYTES,
  OriginalMemberResult,
  receivedGrantKey,
  receivedScopeKey,
  receivedDeclarationKey,
  AdmittedContinuationAuthority,
  AdmitSavedUploadContinuationResult,
  MAX_ADMITTED_CONTINUATION_BYTES,
  UploadObservationBody,
  type ContinueAdmittedBatch,
} from "@telephone/contracts/ingest";
import {
  ContextSocketAuthority,
  ContextCallAuthorization,
  ContextCallSettlement,
  ContextClientFrame,
  ContextServerFrame,
  ContextSocketSelection,
  LocalOwnerContextQuery,
  assertLocalContextResult,
  sameLocalContextChat,
  MAX_CONTEXT_CALL_BYTES,
  MAX_CONTEXT_RESULT_BYTES,
  MAX_CONTEXT_CALL_MS,
  MAX_CONTEXT_CALLS,
  type ContextSocketGrant,
  type LocalOwnerContextResult,
  type LocalContextSource,
} from "@telephone/contracts/context";
import { ingestResourceKey } from "@telephone/contracts/control";
import type { Database } from "bun:sqlite";
import type { ServerWebSocket } from "bun";
import { lstatSync, readdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { timingSafeEqual, createHash } from "node:crypto";

import { decodeStagingBody } from "./admission.js";
import type { IngestConfig } from "./config.js";
import { AuthenticatedScratch } from "./chat-leases.js";
import { openScratchDatabase } from "./scratch.js";
import {
  firstOriginalIdentity,
  firstOriginalSemanticDigest,
} from "../../storage/src/source-original-identity.js";
import {
  processObservedWork,
  processContinuedObservedWork,
} from "./observed-work.js";
import type { OpenAIRequest } from "../../suggest/src/openai-responses.js";
import {
  MAX_OBSERVED_STEP_BYTES,
  MAX_OBSERVED_READ_BYTES,
  MAX_OBSERVED_GROUP_MATERIAL_BYTES,
} from "@telephone/contracts/observed-work";
import {
  terminalLookupBytes,
  terminalBindingBytes,
  terminalMemberBytes,
} from "../../contracts/src/terminal-binding.js";

export type IngestRequest = (
  url: string,
  options: re<RequestInit>,
) => Promise<Response>;

interface UploadSocketState {
  purpose: "upload";
  grant: IngestSocketGrant;
  deadline: number;
  timer: ReturnType<typeof setTimeout> | null;
  bodyTimer: ReturnType<typeof setTimeout> | null;
  busy: boolean;
  admission: StageAdmission | null;
  continuation: {
    authority: AdmittedContinuationAuthority;
    frame: ContinueAdmittedBatch;
    bodyPending: boolean;
    hintSent: boolean;
  } | null;
  stageDeadline: number;
  received: {
    claimId: string;
    declarationKey: string;
    hintSent: boolean;
  } | null;
}

interface ContextPending {
  callId: string;
  ordinal: number | null;
  deadline: number;
  deadlineToken: string;
  requestDigest: string;
  controller: AbortController;
  reply: ReturnType<typeof Promise.withResolvers<ContextClientFrame>>;
  responded: boolean;
  tasks: Set<Promise<void>>;
}
interface ContextSocketState {
  purpose: "context";
  grant: ContextSocketGrant;
  deadline: number;
  timer: ReturnType<typeof setTimeout> | null;
  ready: boolean;
  readiness: ReturnType<typeof Promise.withResolvers<void>>;
  ending: boolean;
  pending: ContextPending | null;
  shutdown: Promise<void> | null;
  tasks: Set<Promise<void>>;
}
type SocketState = UploadSocketState | ContextSocketState;
export type ContextOwnedResult =
  | {
      kind: "local_partial";
      result: Extract<LocalOwnerContextResult, { status: "ok" }>;
      proof: import("../../storage/src/observed-work.js").ObservedContextProof;
    }
  | { kind: "unavailable" | "cancelled" };

async function readJSON(
  source: re<Request | Response>,
  limit: number,
): Promise<unknown> {
  const reader = source.body?.getReader();
  if (reader === undefined) throw new Error("Missing ingest metadata");
  const bytes = new Uint8Array(limit);
  let length = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const work = async (): Promise<unknown> => {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      if (part.value.byteLength > limit - length)
        throw new Error("Ingest metadata exceeds limit");
      bytes.set(part.value, length);
      length += part.value.byteLength;
    }
    return JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(
        bytes.subarray(0, length),
      ),
    );
  };
  try {
    return await Promise.race([
      work(),
      new Promise<never>(
        (
          _resolve: r<(value: never) => void>,
          reject: r<(reason: unknown) => void>,
        ) => {
          timer = setTimeout(
            () => reject(new Error("Ingest metadata expired")),
            5000,
          );
        },
      ),
    ]);
  } finally {
    clearTimeout(timer);
    void reader.cancel().catch(() => {});
  }
}

export function createIngestServer(
  config: r<IngestConfig>,
  request: r<IngestRequest>,
  providerRequest: r<OpenAIRequest> = fetch,
) {
  const fixed = { ...config, resource: { ...config.resource } };
  const resourcePayload = ingestResourceKey(fixed.resource);
  const sockets = new Set<ServerWebSocket<SocketState>>();
  let closed = false;
  let closeFailure: Error | null = null;
  let closing: Promise<void> | null = null;
  const sourceTasks = new Map<string, Promise<void>>();
  const providerTasks = new Set<Promise<void>>();
  let db: Database | null = null;
  let scratch: AuthenticatedScratch | null = null;
  let activation: IngestActivation | null = null;
  let receipt: IngestActivationReceipt | null = null;
  let reservationDeadline = 0;
  let expiryTimer: ReturnType<typeof setTimeout> | null = null;
  let activating: {
    payload: string;
    work: Promise<IngestActivationReceipt | IngestDenial>;
  } | null = null;

  const denial = (kind: IngestDenial["kind"], status: number): Response =>
    Response.json(
      { kind },
      { status, headers: { "Cache-Control": "no-store" } },
    );

  const rpc = async (
    path: string,
    body: re<Record<string, unknown>>,
  ): Promise<unknown> => contextRPC(path, body, performance.now() + 5000);

  const matchesActivation = (grant: r<IngestSocketGrant>): boolean =>
    activation !== null &&
    grant.reservationId === activation.reservationId &&
    grant.scope.actorId === activation.tenantId &&
    grant.workerFence === activation.workerFence &&
    grant.reservationUntil === activation.reservationUntil &&
    ingestResourceKey(grant.resource) === resourcePayload;

  const live = (state: r<SocketState>): boolean =>
    !closed &&
    scratch !== null &&
    matchesActivation(state.grant) &&
    performance.now() < Math.min(state.deadline, reservationDeadline);

  const send = (
    socket: wr<ServerWebSocket<SocketState>>,
    frame: r<IngestServerFrame>,
  ): void => {
    if (closed) return;
    if (socket.send(JSON.stringify(IngestServerFrame.assert(frame))) <= 0)
      socket.close(1013);
  };

  const checkSocket = async (state: r<UploadSocketState>): Promise<boolean> => {
    if (!live(state)) return false;
    const result = IngestSocketGrant.or(IngestDenial).assert(
      await rpc("socket", {
        grantId: state.grant.grantId,
        socketId: state.grant.socketId,
      }),
    );
    return (
      !("kind" in result) &&
      live(state) &&
      JSON.stringify(result) === JSON.stringify(state.grant)
    );
  };

  const activate = async (
    input: r<typeof CheckIngestActivation.infer>,
  ): Promise<IngestActivationReceipt | IngestDenial> => {
    if (closed) return { kind: "reservation_unavailable" };
    if (receipt !== null)
      return activation?.reservationId === input.reservationId &&
        activation.workerFence === input.workerFence &&
        performance.now() < reservationDeadline
        ? receipt
        : { kind: "reservation_unavailable" };
    const before = performance.now();
    const result = IngestActivation.or(IngestDenial).assert(
      await rpc("activation", input),
    );
    if (result.kind !== "activation") return result;
    const deadline = before + result.remainingMs;
    if (
      closed ||
      performance.now() >= deadline ||
      result.reservationId !== input.reservationId ||
      result.workerFence !== input.workerFence ||
      ingestResourceKey(result.resource) !== resourcePayload
    )
      return { kind: "reservation_unavailable" };
    const root = lstatSync(fixed.scratchDirectory);
    if (
      !root.isDirectory() ||
      root.isSymbolicLink() ||
      realpathSync(fixed.scratchDirectory) !== fixed.scratchDirectory ||
      readdirSync(fixed.scratchDirectory).length !== 0
    )
      return { kind: "reservation_unavailable" };
    try {
      db = openScratchDatabase(
        join(fixed.scratchDirectory, "scratch.sqlite"),
        result.tenantId,
        result.workerFence,
      );
      scratch = new AuthenticatedScratch(db, result, deadline, {
        wallNow: Date.now,
        monotonicNow: () => performance.now(),
      });
      if (closed || performance.now() >= deadline)
        throw new Error("Ingest activation expired");
      activation = result;
      reservationDeadline = deadline;
      const { remainingMs, kind, ...identity } = result;
      void remainingMs;
      void kind;
      receipt = IngestActivationReceipt.assert({
        ...identity,
        kind: "activated",
        receiptId: crypto.randomUUID(),
      });
      expiryTimer = setTimeout(
        () => {
          void close().catch(() => {
            console.error("Ingest local shutdown failed");
            process.exitCode = 1;
          });
        },
        Math.max(1, deadline - performance.now()),
      );
      return receipt;
    } catch {
      await close();
      return { kind: "reservation_unavailable" };
    }
  };

  const startOriginals = (
    claimId: string,
    expected: r<import("@telephone/contracts/ingest").RecordReceivedManifest>,
    socket: wr<ServerWebSocket<SocketState>>,
  ): void => {
    const state = socket.data;
    if (state.purpose !== "upload" || state.received === null) return;
    const received = state.received;
    const socketDeadline = state.deadline;
    if (
      closed ||
      scratch === null ||
      performance.now() >= Math.min(reservationDeadline, socketDeadline)
    )
      return;
    const key = JSON.stringify([
      expected.declaration.batchId,
      expected.grant.reservationId,
      resourcePayload,
      expected.grant.workerFence,
    ]);
    if (sourceTasks.has(key) || sourceTasks.size >= 4) return;
    const task = Promise.withResolvers<void>();
    sourceTasks.set(key, task.promise);
    const captured = scratch;
    const deadline = Math.min(reservationDeadline, socketDeadline);
    const run = async (): Promise<void> => {
      try {
        if (closed || performance.now() >= deadline) return;
        const owned = captured.readCommittedOriginals(claimId);
        if (
          owned === null ||
          owned.manifest.claimId !== claimId ||
          receivedGrantKey(owned.manifest.grant) !==
            receivedGrantKey(expected.grant) ||
          receivedDeclarationKey(owned.manifest.declaration) !==
            receivedDeclarationKey(expected.declaration)
        )
          return;
        const { manifest, body } = owned;
        for (
          let memberIndex = 0;
          memberIndex < body.observations.length;
          memberIndex++
        ) {
          if (closed || performance.now() >= deadline) return;
          const member = body.observations[memberIndex];
          if (member === undefined) return;
          const semanticDigest = firstOriginalSemanticDigest(
            manifest.grant.scope.ownerConnectionId,
            member,
          );
          if (semanticDigest === null) continue;
          const identity = firstOriginalIdentity(
            manifest.grant.scope.ownerConnectionId,
            member.source,
            manifest.declaration.batchId,
            memberIndex,
          );
          const result = OriginalMemberResult.or(IngestDenial).assert(
            await rpc("source-original", {
              reservationId: manifest.grant.reservationId,
              grantId: manifest.grant.grantId,
              socketId: manifest.grant.socketId,
              claimId,
              batchId: manifest.declaration.batchId,
              memberIndex,
              digestVersion: 1,
              semanticDigest,
            }),
          );
          if (closed || performance.now() >= deadline || !("batchId" in result))
            return;
          if (
            result.batchId !== manifest.declaration.batchId ||
            result.memberIndex !== memberIndex ||
            result.stageClaimId !== claimId ||
            result.operationId !== identity.operationId ||
            result.workerFence !== manifest.grant.workerFence ||
            result.digestVersion !== 1 ||
            result.semanticDigest !== semanticDigest
          )
            return;
          if (
            result.kind === "source_pending" ||
            result.kind === "source_rejected"
          )
            return;
          if (
            result.kind === "historical_admitted" ||
            result.kind === "historical_replay"
          ) {
            if (
              result.sourceClaimId !== identity.claimId ||
              result.sourceRefId !== identity.sourceRefId
            )
              return;
          }
        }
        if (fixed.openAIKey === undefined) return;
        const eligibleMemberIndices: number[] = [];
        for (const [index, member] of body.observations.entries())
          if (
            firstOriginalSemanticDigest(
              manifest.grant.scope.ownerConnectionId,
              member,
            ) !== null
          )
            eligibleMemberIndices.push(index);
        const memberIndex = eligibleMemberIndices[0];
        const member =
          memberIndex === undefined
            ? undefined
            : body.observations[memberIndex];
        if (member === undefined) return;
        const current = (): boolean => !closed && performance.now() < deadline;
        const contextCurrent = (): boolean =>
          current() &&
          captured.leaseRemaining(
            manifest.grant,
            manifest.declaration.leaseId,
            manifest.declaration.leaseGeneration,
            socketDeadline,
          ) > 0;
        const readyUntil = Math.min(deadline, performance.now() + 5000);
        let selection: ContextSocketSelection | null = null;
        while (contextCurrent() && performance.now() < readyUntil) {
          for (const socket of contextSockets.values()) {
            if (
              socket.data.purpose === "context" &&
              !socket.data.ending &&
              receivedScopeKey(socket.data.grant.scope) ===
                receivedScopeKey(manifest.grant.scope)
            ) {
              selection = {
                grantId: socket.data.grant.grantId,
                socketId: socket.data.grant.socketId,
                scope: socket.data.grant.scope,
              };
              break;
            }
          }
          if (selection !== null) break;
          await new Promise<void>((resolve: r<() => void>) =>
            setTimeout(resolve, 10),
          );
        }
        if (selection === null || !contextCurrent()) return;
        const selected = selection;
        const controller = new AbortController();
        const terminal = await processObservedWork(
          { manifest, body, eligibleMemberIndices, deadline },
          fixed.openAIKey,
          providerRequest,
          providerTasks,
          async (
            step: r<
              import("@telephone/contracts/observed-work").ObservedWorkStep
            >,
          ) =>
            contextRPC(
              "observed-work",
              step,
              Math.min(deadline, performance.now() + 5000),
            ),
          async (
            source: r<import("@telephone/contracts/source").SourceMessageRef>,
          ): Promise<ContextOwnedResult> => {
            if (!contextCurrent()) return { kind: "unavailable" };
            const result = await requestOwnerContext(
              selected,
              LocalOwnerContextQuery.assert({
                version: 1,
                kind: "ids",
                connectionId: manifest.grant.scope.connectionId,
                generation: manifest.grant.scope.connectionGeneration,
                accountId: manifest.grant.scope.chat.accountId,
                chat: manifest.grant.scope.chat,
                throughSequence: null,
                sources: [source],
              }),
              controller.signal,
            );
            return contextCurrent() ? result : { kind: "unavailable" };
          },
          current,
        );
        if (
          terminal === null ||
          !current() ||
          !sockets.has(socket) ||
          socket.readyState !== WebSocket.OPEN ||
          !live(state) ||
          state.received !== received ||
          received.hintSent ||
          received.claimId !== manifest.claimId ||
          received.declarationKey !==
            receivedDeclarationKey(manifest.declaration) ||
          receivedGrantKey(state.grant) !== receivedGrantKey(manifest.grant) ||
          terminal.observationCount !== manifest.declaration.observationCount
        )
          return;
        const { grant, declaration } = manifest;
        const lookupDigest = createHash("sha256")
          .update(
            terminalLookupBytes({
              registrationId: grant.scope.registrationId,
              sourceLinkId: grant.scope.sourceLinkId,
              ownerConnectionId: grant.scope.ownerConnectionId,
              localConnectionId: grant.scope.connectionId,
              connectionGeneration: grant.scope.connectionGeneration,
              linkEpoch: grant.scope.linkEpoch,
              batchId: declaration.batchId,
              windowId: declaration.windowId,
              windowIdentityDigest: declaration.windowIdentityDigest,
              bodySha256: declaration.bodySha256,
            }),
          )
          .digest("hex");
        const bindingDigest = createHash("sha256")
          .update(
            terminalBindingBytes({
              scope: grant.scope,
              reservationId: grant.reservationId,
              workerFence: grant.workerFence,
              declaration: {
                scopeId: declaration.scopeId,
                batchId: declaration.batchId,
                windowId: declaration.windowId,
                windowAfter: declaration.windowAfter,
                windowThrough: declaration.windowThrough,
                windowIdentityDigest: declaration.windowIdentityDigest,
                subsetAfter: declaration.subsetAfter,
                subsetThrough: declaration.subsetThrough,
                encoderVersion: declaration.encoderVersion,
                bodySha256: declaration.bodySha256,
                bodyBytes: declaration.bodyBytes,
                observationCount: declaration.observationCount,
                leaseId: declaration.leaseId,
                leaseGeneration: declaration.leaseGeneration,
              },
            }),
          )
          .digest("hex");
        if (
          terminal.lookupDigest !== lookupDigest ||
          terminal.bindingDigest !== bindingDigest ||
          !current() ||
          state.received !== received
        )
          return;
        received.hintSent = true;
        send(socket, {
          kind: "terminal_ready",
          batchId: declaration.batchId,
          bodySha256: declaration.bodySha256,
        });
      } catch {
        console.error("Ingest source admission failed");
      } finally {
        if (sourceTasks.get(key) === task.promise) sourceTasks.delete(key);
      }
    };
    void run().then(task.resolve, task.reject);
  };

  const startContinuation = (
    socket: wr<ServerWebSocket<SocketState>>,
    body: r<UploadObservationBody>,
  ): void => {
    const state = socket.data;
    if (
      state.purpose !== "upload" ||
      state.continuation === null ||
      scratch === null ||
      fixed.openAIKey === undefined
    )
      return;
    const continuation = state.continuation;
    const captured = scratch;
    const { grant } = state;
    const key = JSON.stringify([
      continuation.authority.continuationId,
      grant.reservationId,
      resourcePayload,
      grant.workerFence,
    ]);
    if (sourceTasks.has(key) || sourceTasks.size >= 4) return;
    const task = Promise.withResolvers<void>();
    sourceTasks.set(key, task.promise);
    const deadline = Math.min(
      reservationDeadline,
      state.deadline,
      state.stageDeadline,
    );
    const current = (): boolean => !closed && performance.now() < deadline;
    const contextCurrent = (): boolean =>
      current() &&
      captured.leaseRemaining(
        grant,
        continuation.frame.leaseId,
        continuation.frame.leaseGeneration,
        state.deadline,
      ) > 0;
    const run = async (): Promise<void> => {
      try {
        const selected = [...contextSockets.values()].find(
          (candidate: r<ServerWebSocket<SocketState>>) =>
            candidate.data.purpose === "context" &&
            !candidate.data.ending &&
            receivedScopeKey(candidate.data.grant.scope) ===
              receivedScopeKey(grant.scope),
        );
        if (selected?.data.purpose !== "context" || !contextCurrent()) return;
        const selection = {
          grantId: selected.data.grant.grantId,
          socketId: selected.data.grant.socketId,
          scope: selected.data.grant.scope,
        };
        const controller = new AbortController();
        const terminal = await processContinuedObservedWork(
          {
            grant,
            continuationId: continuation.authority.continuationId,
            batchId: continuation.authority.batchId,
            leaseId: continuation.frame.leaseId,
            leaseGeneration: continuation.frame.leaseGeneration,
            body,
            deadline,
          },
          fixed.openAIKey ?? "",
          providerRequest,
          providerTasks,
          (
            step: r<
              import("@telephone/contracts/observed-work").ObservedContinuationStep
            >,
          ) =>
            contextRPC(
              "observed-work",
              step,
              Math.min(deadline, performance.now() + 5000),
            ),
          async (
            source: r<import("@telephone/contracts/source").SourceMessageRef>,
          ): Promise<ContextOwnedResult> => {
            if (!contextCurrent()) return { kind: "unavailable" };
            const result = await requestOwnerContext(
              selection,
              LocalOwnerContextQuery.assert({
                version: 1,
                kind: "ids",
                connectionId: grant.scope.connectionId,
                generation: grant.scope.connectionGeneration,
                accountId: grant.scope.chat.accountId,
                chat: grant.scope.chat,
                throughSequence: null,
                sources: [source],
              }),
              controller.signal,
            );
            return contextCurrent() ? result : { kind: "unavailable" };
          },
          current,
        );
        if (
          terminal === null ||
          !current() ||
          !sockets.has(socket) ||
          socket.readyState !== WebSocket.OPEN ||
          !live(state) ||
          state.continuation !== continuation ||
          continuation.hintSent ||
          terminal.lookupDigest !== continuation.authority.lookupDigest ||
          terminal.bindingDigest !== continuation.authority.bindingDigest ||
          terminal.memberDigest !== continuation.authority.memberDigest ||
          terminal.observationCount !== continuation.authority.observationCount
        )
          return;
        continuation.hintSent = true;
        send(socket, {
          kind: "terminal_ready",
          batchId: continuation.authority.batchId,
          bodySha256: continuation.authority.bodySha256,
        });
      } catch {
        console.error("Ingest continuation failed");
      } finally {
        if (sourceTasks.get(key) === task.promise) sourceTasks.delete(key);
      }
    };
    void run().then(task.resolve, task.reject);
  };

  const contextTasks = new Set<Promise<void>>();
  const contextControllers = new Set<AbortController>();
  const contextSockets = new Map<string, ServerWebSocket<SocketState>>();
  const contextRequests = new Set<Promise<void>>();

  const contextRPC = async (
    path: string,
    body: re<Record<string, unknown>>,
    deadline: number,
    signal?: r<AbortSignal>,
    owned?: wr<Set<Promise<void>>>,
  ): Promise<unknown> => {
    if (closed) throw new Error("Ingest control closed");
    const encoded = JSON.stringify(body);
    const requestLimit =
      path === "observed-work"
        ? MAX_OBSERVED_STEP_BYTES
        : path === "received"
          ? MAX_RECEIVED_METADATA_BYTES
          : path === "continuation"
            ? MAX_ADMITTED_CONTINUATION_BYTES
            : path === "source-original"
              ? MAX_SOURCE_ORIGINAL_REQUEST_BYTES
              : path.startsWith("context-")
                ? 4096
                : 32768;
    if (Buffer.byteLength(encoded, "utf8") > requestLimit)
      throw new Error("Context control metadata exceeds limit");
    const drain = Promise.withResolvers<void>();
    contextTasks.add(drain.promise);
    owned?.add(drain.promise);
    const controller = new AbortController();
    contextControllers.add(controller);
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    const abort = (): void => {
      controller.abort();
      void reader?.cancel().catch(() => {});
    };
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
    const run = async (): Promise<unknown> => {
      try {
        if (controller.signal.aborted || performance.now() >= deadline)
          throw new Error("Context control expired");
        const response = await request(
          `${fixed.controlOrigin}/internal/ingest/${path}`,
          {
            method: "POST",
            redirect: "error",
            cache: "no-store",
            signal: controller.signal,
            headers: {
              Authorization: `Bearer ${fixed.credential}`,
              "Content-Type": "application/json",
            },
            body: encoded,
          },
        );
        reader = response.body?.getReader();
        if (reader === undefined) throw new Error("Missing context metadata");
        const responseLimit =
          path === "observed-work"
            ? body.kind === "prior_heads"
              ? 256 * 1024
              : body.kind === "group_material" ||
                  body.kind === "continue_group_material"
                ? MAX_OBSERVED_GROUP_MATERIAL_BYTES
                : MAX_OBSERVED_READ_BYTES
            : path === "continuation"
              ? MAX_ADMITTED_CONTINUATION_BYTES
              : path === "source-original"
                ? MAX_SOURCE_ORIGINAL_RESULT_BYTES
                : path.startsWith("context-")
                  ? 16384
                  : 32768;
        const bytes = new Uint8Array(responseLimit);
        let length = 0;
        while (true) {
          if (controller.signal.aborted || performance.now() >= deadline)
            throw new Error("Context control expired");
          const part = await reader.read();
          if (part.done) break;
          if (part.value.byteLength > bytes.byteLength - length)
            throw new Error("Context metadata exceeds limit");
          bytes.set(part.value, length);
          length += part.value.byteLength;
        }
        if (controller.signal.aborted || performance.now() >= deadline)
          throw new Error("Context control expired");
        const decoded: unknown = JSON.parse(
          new TextDecoder("utf-8", { fatal: true }).decode(
            bytes.subarray(0, length),
          ),
        );
        return response.status === 200 ? decoded : IngestDenial.assert(decoded);
      } finally {
        try {
          await reader?.cancel();
        } finally {
          reader?.releaseLock();
          signal?.removeEventListener("abort", abort);
          contextControllers.delete(controller);
          contextTasks.delete(drain.promise);
          owned?.delete(drain.promise);
          drain.resolve();
        }
      }
    };
    const work = run();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let rejectAbort: (() => void) | undefined;
    const expired = new Promise<never>(
      (
        _resolve: r<(value: never) => void>,
        reject: r<(reason: unknown) => void>,
      ) => {
        rejectAbort = (): void => {
          abort();
          reject(new Error("Context control expired"));
        };
        controller.signal.addEventListener(
          "abort",
          () => reject(new Error("Context control cancelled")),
          { once: true },
        );
        timer = setTimeout(
          rejectAbort,
          Math.max(1, deadline - performance.now()),
        );
      },
    );
    try {
      return await Promise.race([work, expired]);
    } finally {
      clearTimeout(timer);
      if (performance.now() >= deadline || signal?.aborted) abort();
    }
  };

  const contextKey = (grantId: string, socketId: string): string =>
    JSON.stringify([grantId, socketId]);
  const contextSend = (
    socket: wr<ServerWebSocket<SocketState>>,
    frame: r<ContextServerFrame>,
  ): boolean => {
    if (closed || socket.data.purpose !== "context" || socket.data.ending)
      return false;
    const encoded = JSON.stringify(ContextServerFrame.assert(frame));
    if (Buffer.byteLength(encoded, "utf8") > MAX_CONTEXT_CALL_BYTES)
      return false;
    return socket.send(encoded) > 0;
  };

  const endContext = (
    socket: wr<ServerWebSocket<SocketState>>,
  ): Promise<void> => {
    const state = socket.data;
    if (state.purpose !== "context") return Promise.resolve();
    if (state.shutdown !== null) return state.shutdown;
    state.ending = true;
    state.ready = false;
    state.pending?.controller.abort();
    contextSockets.delete(
      contextKey(state.grant.grantId, state.grant.socketId),
    );
    state.shutdown = (async (): Promise<void> => {
      try {
        await contextRPC(
          "context-close",
          {
            kind: "close_socket",
            grantId: state.grant.grantId,
            socketId: state.grant.socketId,
          },
          performance.now() + MAX_CONTEXT_CALL_MS,
          undefined,
          state.tasks,
        );
      } catch {
        /* Exact authority remains fail-closed until its persisted expiry. */
      }
    })();
    return state.shutdown;
  };

  const requestOwnerContext = async (
    proposed: r<ContextSocketSelection>,
    supplied: r<LocalOwnerContextQuery>,
    signal: r<AbortSignal>,
  ): Promise<ContextOwnedResult> => {
    const selected = ContextSocketSelection.assert(
      JSON.parse(JSON.stringify(proposed)),
    );
    const query = LocalOwnerContextQuery.assert(
      JSON.parse(JSON.stringify(supplied)),
    );
    const socket = contextSockets.get(
      contextKey(selected.grantId, selected.socketId),
    );
    if (socket === undefined || socket.data.purpose !== "context")
      return { kind: "unavailable" };
    const state = socket.data;
    const scope = state.grant.scope;
    if (
      !live(state) ||
      state.ending ||
      state.pending !== null ||
      signal.aborted ||
      receivedScopeKey(scope) !== receivedScopeKey(selected.scope) ||
      scope.chat.network !== "whatsapp" ||
      query.connectionId !== scope.connectionId ||
      query.generation !== scope.connectionGeneration ||
      query.accountId !== scope.chat.accountId ||
      !sameLocalContextChat(query.chat, scope.chat) ||
      (query.kind === "ids"
        ? query.sources.some(
            (source: r<LocalContextSource>) =>
              !sameLocalContextChat(source.chat, scope.chat),
          )
        : (query.kind === "local_neighbors" || query.kind === "local_offset") &&
          !sameLocalContextChat(query.anchor.chat, scope.chat))
    )
      return { kind: signal.aborted ? "cancelled" : "unavailable" };
    const drain = Promise.withResolvers<void>();
    contextRequests.add(drain.promise);
    const reply = Promise.withResolvers<ContextClientFrame>();
    const pending: ContextPending = {
      callId: crypto.randomUUID(),
      ordinal: null,
      deadline: Math.min(
        performance.now() + MAX_CONTEXT_CALL_MS,
        state.deadline,
        reservationDeadline,
      ),
      deadlineToken: crypto.randomUUID(),
      requestDigest: createHash("sha256")
        .update(JSON.stringify(query))
        .digest("hex"),
      controller: new AbortController(),
      reply,
      responded: false,
      tasks: new Set<Promise<void>>(),
    };
    state.pending = pending;
    const abort = (): void => pending.controller.abort();
    signal.addEventListener("abort", abort, { once: true });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const interrupted = new Promise<never>(
      (
        _resolve: r<(value: never) => void>,
        reject: r<(reason: unknown) => void>,
      ) => {
        pending.controller.signal.addEventListener(
          "abort",
          () => reject(new Error("Context read cancelled")),
          { once: true },
        );
      },
    );
    // Attach the rejection handler before an already-aborted caller can interrupt the operation.
    void interrupted.catch(() => {});
    const armExpiry = (): void => {
      clearTimeout(timer);
      timer = setTimeout(
        () => pending.controller.abort(),
        Math.max(1, pending.deadline - performance.now()),
      );
    };
    armExpiry();
    let accepted = false;
    const current = (): boolean =>
      live(state) &&
      !state.ending &&
      state.pending === pending &&
      !pending.controller.signal.aborted &&
      performance.now() < pending.deadline;
    const identity = {
      grantId: state.grant.grantId,
      socketId: state.grant.socketId,
      callId: pending.callId,
    };
    try {
      if (!state.ready)
        await Promise.race([state.readiness.promise, interrupted]);
      if (!current() || !state.ready) return { kind: "unavailable" };
      const socketStart = performance.now();
      const socketAuthority = ContextSocketAuthority.or(IngestDenial).assert(
        await contextRPC(
          "context-socket",
          { grantId: identity.grantId, socketId: identity.socketId },
          pending.deadline,
          pending.controller.signal,
          pending.tasks,
        ),
      );
      if (
        socketAuthority.kind !== "context_authorized" ||
        receivedGrantKey(socketAuthority.grant) !==
          receivedGrantKey(state.grant)
      )
        return { kind: "unavailable" };
      pending.deadline = Math.min(
        pending.deadline,
        socketStart + socketAuthority.remainingMs,
      );
      state.deadline = Math.min(
        state.deadline,
        socketStart + socketAuthority.remainingMs,
      );
      armExpiry();
      if (!current()) return { kind: "unavailable" };
      const provisional: Extract<ContextServerFrame, { kind: "context_call" }> =
        {
          version: 1,
          kind: "context_call",
          ...identity,
          ordinal: MAX_CONTEXT_CALLS,
          requestDigest: pending.requestDigest,
          deadlineToken: pending.deadlineToken,
          remainingMs: MAX_CONTEXT_CALL_MS,
          query,
        };
      const requestEnvelopeBytes = Buffer.byteLength(
        JSON.stringify(provisional),
        "utf8",
      );
      if (requestEnvelopeBytes > MAX_CONTEXT_CALL_BYTES)
        return { kind: "unavailable" };
      const authorizationStart = performance.now();
      const authorization = ContextCallAuthorization.or(IngestDenial).assert(
        await contextRPC(
          "context-call",
          { ...identity, requestEnvelopeBytes },
          pending.deadline,
          pending.controller.signal,
          pending.tasks,
        ),
      );
      if (
        authorization.kind !== "context_call_authorized" ||
        authorization.grantId !== identity.grantId ||
        authorization.socketId !== identity.socketId ||
        authorization.callId !== identity.callId ||
        receivedGrantKey(authorization.grant) !== receivedGrantKey(state.grant)
      )
        return { kind: "unavailable" };
      pending.ordinal = authorization.ordinal;
      pending.deadline = Math.min(
        pending.deadline,
        authorizationStart + authorization.remainingMs,
      );
      const remainingMs = Math.floor(pending.deadline - performance.now());
      if (
        !current() ||
        remainingMs <= 0 ||
        !contextSend(socket, {
          ...provisional,
          kind: "context_call",
          ordinal: authorization.ordinal,
          remainingMs,
        })
      )
        return { kind: "unavailable" };
      armExpiry();
      const frame = await Promise.race([reply.promise, interrupted]);
      if (!current() || frame.kind !== "context_result")
        return { kind: "unavailable" };
      const result = assertLocalContextResult(
        scope.chat.network,
        query,
        frame.result,
      );
      if (result.status !== "ok") return { kind: "unavailable" };
      const settleStart = performance.now();
      const settlement = ContextCallSettlement.or(IngestDenial).assert(
        await contextRPC(
          "context-recheck",
          { ...identity, ordinal: pending.ordinal },
          pending.deadline,
          pending.controller.signal,
          pending.tasks,
        ),
      );
      if (
        settlement.kind !== "context_settled" ||
        settlement.grantId !== identity.grantId ||
        settlement.socketId !== identity.socketId ||
        settlement.callId !== identity.callId ||
        settlement.ordinal !== pending.ordinal ||
        receivedGrantKey(settlement.grant) !== receivedGrantKey(state.grant)
      )
        return { kind: "unavailable" };
      pending.deadline = Math.min(
        pending.deadline,
        settleStart + settlement.remainingMs,
      );
      if (!current()) return { kind: "unavailable" };
      accepted = true;
      return {
        kind: "local_partial",
        result,
        proof: {
          ...identity,
          ordinal: pending.ordinal,
          requestDigest: pending.requestDigest,
          resultDigest: createHash("sha256")
            .update(JSON.stringify(result))
            .digest("hex"),
        },
      };
    } catch {
      return { kind: signal.aborted ? "cancelled" : "unavailable" };
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      if (!accepted) {
        if (pending.ordinal !== null && !closed && !state.ending)
          contextSend(socket, {
            version: 1,
            kind: "context_cancel",
            ...identity,
            ordinal: pending.ordinal,
          });
        pending.controller.abort();
        socket.close(1000);
        await endContext(socket);
      }
      // Wrapper timeouts do not release the slot while an actual RPC/reader is unsettled.
      await Promise.allSettled([...pending.tasks, ...state.tasks]);
      if (state.pending === pending) state.pending = null;
      contextRequests.delete(drain.promise);
      drain.resolve();
    }
  };

  const server = Bun.serve<SocketState>({
    hostname: fixed.bindHost,
    port: fixed.port,
    tls: { cert: Bun.file(fixed.tlsCertPath), key: Bun.file(fixed.tlsKeyPath) },
    async fetch(
      incoming: re<Request>,
      running: wr<Bun.Server<SocketState>>,
    ): Promise<Response | undefined> {
      const url = new URL(incoming.url);
      if (
        closed ||
        url.protocol !== "https:" ||
        url.origin !== fixed.workerOrigin ||
        incoming.headers.has("Cookie") ||
        url.search !== "" ||
        url.hash !== ""
      )
        return denial("not_authorized", 401);
      try {
        if (
          incoming.method === "POST" &&
          url.pathname === "/internal/activate"
        ) {
          const authorization = incoming.headers.get("Authorization");
          if (
            authorization?.length !== 71 ||
            !authorization.startsWith("Bearer ") ||
            !timingSafeEqual(
              Buffer.from(authorization.slice(7)),
              Buffer.from(fixed.credential),
            )
          )
            return denial("not_authorized", 401);
          const input = CheckIngestActivation.assert(
            await readJSON(incoming, 16384),
          );
          if (closed) return denial("reservation_unavailable", 409);
          const payload = JSON.stringify([
            input.reservationId,
            input.workerFence,
          ]);
          if (activating !== null && activating.payload !== payload)
            return denial("reservation_unavailable", 409);
          if (activating === null) {
            const work = activate(input);
            activating = { payload, work };
            const settle = (): void => {
              if (activating?.work === work) activating = null;
            };
            void work.then(settle, settle);
          }
          const result = await activating.work;
          if (closed) return denial("reservation_unavailable", 409);
          return Response.json(result, {
            status: result.kind === "activated" ? 200 : 409,
            headers: { "Cache-Control": "no-store" },
          });
        }
        if (
          incoming.method !== "GET" ||
          (url.pathname !== fixed.wssPath &&
            url.pathname !== `${fixed.wssPath}/context`) ||
          activation === null ||
          scratch === null ||
          sockets.size >= 4 ||
          performance.now() >= reservationDeadline ||
          incoming.headers.get("Upgrade")?.toLowerCase() !== "websocket" ||
          incoming.headers.get("Sec-WebSocket-Version") !== "13" ||
          !incoming.headers
            .get("Connection")
            ?.toLowerCase()
            .split(",")
            .some((token: string) => token.trim() === "upgrade")
        )
          return denial("reservation_unavailable", 409);
        const authorization = incoming.headers.get("Authorization");
        if (
          authorization?.length !== 71 ||
          !/^Bearer [0-9a-f]{64}$/u.test(authorization)
        )
          return denial("not_authorized", 401);
        if (url.pathname === `${fixed.wssPath}/context`) {
          const before = performance.now();
          const authority = ContextSocketAuthority.or(IngestDenial).assert(
            await contextRPC(
              "context-redeem",
              { ticket: authorization.slice(7) },
              Math.min(before + MAX_CONTEXT_CALL_MS, reservationDeadline),
            ),
          );
          if (
            authority.kind !== "context_authorized" ||
            closed ||
            !matchesActivation(authority.grant) ||
            sockets.size >= 4
          )
            return denial("not_authorized", 401);
          const deadline = Math.min(
            before + authority.remainingMs,
            reservationDeadline,
          );
          if (
            performance.now() >= deadline ||
            !running.upgrade(incoming, {
              data: {
                purpose: "context",
                grant: authority.grant,
                deadline,
                timer: null,
                ready: false,
                readiness: Promise.withResolvers<void>(),
                ending: false,
                pending: null,
                shutdown: null,
                tasks: new Set<Promise<void>>(),
              },
            })
          ) {
            await contextRPC(
              "context-close",
              {
                kind: "close_socket",
                grantId: authority.grant.grantId,
                socketId: authority.grant.socketId,
              },
              performance.now() + MAX_CONTEXT_CALL_MS,
            );
            return denial("reservation_unavailable", 409);
          }
          return undefined;
        }
        const before = performance.now();
        const deadline = Math.min(before + 30_000, reservationDeadline);
        const grant = IngestSocketGrant.or(IngestDenial).assert(
          await rpc("redeem", { ticket: authorization.slice(7) }),
        );
        if (
          "kind" in grant ||
          closed ||
          !matchesActivation(grant) ||
          performance.now() >= deadline
        )
          return denial("not_authorized", 401);
        if (
          !running.upgrade(incoming, {
            data: {
              purpose: "upload",
              grant,
              deadline,
              timer: null,
              bodyTimer: null,
              busy: false,
              admission: null,
              continuation: null,
              stageDeadline: 0,
              received: null,
            },
          })
        )
          return denial("reservation_unavailable", 409);
        return undefined;
      } catch {
        return denial("reservation_unavailable", 409);
      }
    },
    websocket: {
      maxPayloadLength: MAX_UPLOAD_BATCH_BYTES,
      backpressureLimit: 32768,
      closeOnBackpressureLimit: true,
      idleTimeout: 30,
      perMessageDeflate: false,
      open(socket: wr<ServerWebSocket<SocketState>>): void {
        if (!live(socket.data) || sockets.size >= 4) {
          socket.close(1013);
          return;
        }
        sockets.add(socket);
        socket.data.timer = setTimeout(
          () => socket.close(1000),
          Math.max(1, socket.data.deadline - performance.now()),
        );
        if (socket.data.purpose === "context") {
          contextSockets.set(
            contextKey(socket.data.grant.grantId, socket.data.grant.socketId),
            socket,
          );
          const remainingMs = Math.floor(
            socket.data.deadline - performance.now(),
          );
          if (
            remainingMs <= 0 ||
            !contextSend(socket, {
              version: 1,
              kind: "context_connected",
              authority: {
                kind: "context_authorized",
                grant: socket.data.grant,
                remainingMs,
              },
            })
          )
            socket.close(1008);
          return;
        }
        send(socket, { kind: "connected", grant: socket.data.grant });
      },
      async message(
        socket: wr<ServerWebSocket<SocketState>>,
        message: r<string | Buffer<ArrayBuffer>>,
      ): Promise<void> {
        const state = socket.data;
        if (state.purpose === "context") {
          try {
            if (
              !live(state) ||
              state.ending ||
              typeof message !== "string" ||
              Buffer.byteLength(message, "utf8") > MAX_CONTEXT_RESULT_BYTES
            )
              throw new Error("Invalid context frame");
            const frame = ContextClientFrame.assert(JSON.parse(message));
            if (
              frame.grantId !== state.grant.grantId ||
              frame.socketId !== state.grant.socketId
            )
              throw new Error("Context socket mismatch");
            if (frame.kind === "context_ready") {
              if (state.ready) throw new Error("Duplicate context readiness");
              state.ready = true;
              state.readiness.resolve();
              return;
            }
            const pending = state.pending;
            if (
              pending === null ||
              pending.responded ||
              pending.ordinal === null ||
              pending.callId !== frame.callId ||
              pending.ordinal !== frame.ordinal ||
              pending.requestDigest !== frame.requestDigest ||
              pending.deadlineToken !== frame.deadlineToken ||
              pending.controller.signal.aborted ||
              performance.now() >= pending.deadline
            )
              throw new Error("Context call mismatch");
            pending.responded = true;
            pending.reply.resolve(frame);
          } catch {
            socket.close(1008);
            void endContext(socket);
          }
          return;
        }
        if (!live(state) || state.busy || scratch === null) {
          socket.close(1008);
          return;
        }
        state.busy = true;
        try {
          if (typeof message !== "string") {
            const continuation = state.continuation;
            if (continuation !== null) {
              if (
                !continuation.bodyPending ||
                message.byteLength < 1 ||
                message.byteLength > MAX_UPLOAD_BATCH_BYTES ||
                message.byteLength !== continuation.authority.bodyBytes ||
                performance.now() >= state.stageDeadline ||
                scratch.leaseRemaining(
                  state.grant,
                  continuation.frame.leaseId,
                  continuation.frame.leaseGeneration,
                  state.deadline,
                ) <= 0 ||
                createHash("sha256").update(message).digest("hex") !==
                  continuation.authority.bodySha256
              ) {
                socket.close(1008);
                return;
              }
              continuation.bodyPending = false;
              if (state.bodyTimer !== null) clearTimeout(state.bodyTimer);
              state.bodyTimer = null;
              const body = UploadObservationBody.assert(
                JSON.parse(
                  new TextDecoder("utf-8", { fatal: true }).decode(message),
                ),
              );
              const decoded = decodeStagingBody(message, {
                batchId: continuation.authority.batchId,
                connectionId: state.grant.scope.connectionId,
                connectionGeneration: body.connectionGeneration,
                chat: state.grant.scope.chat,
                leaseId: continuation.frame.leaseId,
                leaseGeneration: continuation.frame.leaseGeneration,
                workerFence: state.grant.workerFence,
                declaredBytes: continuation.authority.bodyBytes,
              });
              const member = body.observations[0];
              if (
                decoded === null ||
                body.observations.length !== 1 ||
                member?.kind !== "message" ||
                member.originalMessageAt === null ||
                body.after !== continuation.authority.subsetAfter ||
                body.through !== continuation.authority.subsetThrough ||
                body.observations.length !==
                  continuation.authority.observationCount ||
                BigInt(continuation.authority.windowAfter) >
                  BigInt(body.after) ||
                BigInt(body.after) >= BigInt(body.through) ||
                BigInt(body.through) >
                  BigInt(continuation.authority.windowThrough)
              ) {
                socket.close(1008);
                return;
              }
              const memberDigest = createHash("sha256")
                .update(terminalMemberBytes([member]))
                .digest("hex");
              if (memberDigest !== continuation.authority.memberDigest) {
                socket.close(1008);
                return;
              }
              const verified = AdmitSavedUploadContinuationResult.assert(
                await contextRPC(
                  "continuation",
                  {
                    kind: "verify_saved_body",
                    grantId: state.grant.grantId,
                    socketId: state.grant.socketId,
                    continuationId: continuation.authority.continuationId,
                    batchId: continuation.authority.batchId,
                    bodySha256: continuation.authority.bodySha256,
                    bodyBytes: message.byteLength,
                    observationCount: body.observations.length,
                    memberDigest,
                    leaseId: continuation.frame.leaseId,
                    leaseGeneration: continuation.frame.leaseGeneration,
                  },
                  Math.min(state.deadline, performance.now() + 5000),
                ),
              );
              if (
                verified.kind !== "saved_body_received" ||
                verified.continuationId !==
                  continuation.authority.continuationId ||
                verified.batchId !== continuation.authority.batchId ||
                verified.bodySha256 !== continuation.authority.bodySha256 ||
                verified.workerFence !== state.grant.workerFence ||
                !live(state) ||
                state.continuation !== continuation ||
                scratch.leaseRemaining(
                  state.grant,
                  continuation.frame.leaseId,
                  continuation.frame.leaseGeneration,
                  state.deadline,
                ) <= 0
              ) {
                socket.close(1008);
                return;
              }
              send(socket, {
                kind: "received",
                batchId: verified.batchId,
                workerFence: verified.workerFence,
                reservationUntil: state.grant.reservationUntil,
              });
              startContinuation(socket, body);
              return;
            }
            const admitted = state.admission;
            if (
              admitted === null ||
              message.byteLength > MAX_UPLOAD_BATCH_BYTES ||
              performance.now() >= state.stageDeadline
            ) {
              socket.close(1008);
              return;
            }
            state.admission = null;
            if (state.bodyTimer !== null) clearTimeout(state.bodyTimer);
            state.bodyTimer = null;
            const staged = scratch.stage(
              admitted,
              message,
              state.stageDeadline,
            );
            if (staged.kind !== "received") {
              send(socket, staged);
              return;
            }
            if (!live(state)) {
              socket.close(1008);
              return;
            }
            const manifest = scratch.readCommittedReceived(admitted.claimId);
            if (manifest === null || !live(state)) {
              socket.close(1008);
              return;
            }
            const recorded = RecordedReceivedManifest.or(IngestDenial).assert(
              await rpc("received", manifest),
            );
            if (!live(state)) {
              socket.close(1008);
              return;
            }
            if (!("batchId" in recorded)) {
              send(socket, recorded);
              socket.close(1008);
              return;
            }
            if (
              recorded.batchId !== manifest.declaration.batchId ||
              recorded.claimId !== manifest.claimId ||
              recorded.bodySha256 !== manifest.declaration.bodySha256 ||
              recorded.workerFence !== manifest.grant.workerFence
            ) {
              socket.close(1008);
              return;
            }
            state.received = {
              claimId: manifest.claimId,
              declarationKey: receivedDeclarationKey(manifest.declaration),
              hintSent: false,
            };
            send(socket, staged);
            startOriginals(manifest.claimId, manifest, socket);
            return;
          }
          if (
            state.admission !== null ||
            state.continuation !== null ||
            Buffer.byteLength(message, "utf8") > 16384
          ) {
            socket.close(1008);
            return;
          }
          const frame = IngestClientFrame.assert(JSON.parse(message));
          if (frame.kind === "continue_admitted_batch") {
            if (
              Buffer.byteLength(message, "utf8") >
                MAX_ADMITTED_CONTINUATION_BYTES ||
              state.received !== null ||
              sourceTasks.size >= 4
            ) {
              socket.close(1008);
              return;
            }
            const remaining = scratch.leaseRemaining(
              state.grant,
              frame.leaseId,
              frame.leaseGeneration,
              state.deadline,
            );
            if (remaining <= 0) {
              send(socket, { kind: "lease_expired" });
              return;
            }
            const before = performance.now();
            const authority = AdmitSavedUploadContinuationResult.assert(
              await contextRPC(
                "continuation",
                {
                  kind: "bind_saved_upload",
                  grantId: state.grant.grantId,
                  socketId: state.grant.socketId,
                  frame,
                  leaseRemainingMs: remaining,
                },
                Math.min(state.deadline, before + 5000),
              ),
            );
            if (authority.kind === "saved_body_received")
              throw new Error("Unexpected continuation binding result");
            if (authority.kind !== "continuation_ready") {
              send(socket, {
                kind:
                  authority.kind === "source_changed" ||
                  authority.kind === "pending_original" ||
                  authority.kind === "already_terminal"
                    ? "batch_conflict"
                    : authority.kind,
              });
              return;
            }
            const stageDeadline = Math.min(
              before + remaining,
              state.deadline,
              reservationDeadline,
            );
            if (
              !live(state) ||
              authority.continuationId !== frame.continuationId ||
              authority.batchId !== frame.batchId ||
              authority.bodySha256 !== frame.bodySha256 ||
              performance.now() >= stageDeadline ||
              scratch.leaseRemaining(
                state.grant,
                frame.leaseId,
                frame.leaseGeneration,
                state.deadline,
              ) <= 0
            ) {
              socket.close(1008);
              return;
            }
            const executionDigest = createHash("sha256")
              .update("telephone.continuation-execution.v1\0")
              .update(
                JSON.stringify([
                  authority.continuationId,
                  receivedGrantKey(state.grant),
                  frame.leaseId,
                  frame.leaseGeneration,
                ]),
              )
              .digest("hex");
            if (executionDigest !== authority.executionDigest) {
              socket.close(1008);
              return;
            }
            state.continuation = {
              authority,
              frame,
              bodyPending: true,
              hintSent: false,
            };
            state.stageDeadline = stageDeadline;
            state.bodyTimer = setTimeout(
              () => socket.close(1000),
              Math.max(1, stageDeadline - performance.now()),
            );
            send(socket, { ...authority, kind: "ready_for_saved_body" });
          } else if (frame.kind === "declare") {
            const remaining = scratch.leaseRemaining(
              state.grant,
              frame.leaseId,
              frame.leaseGeneration,
              state.deadline,
            );
            if (remaining <= 0) {
              send(socket, { kind: "lease_expired" });
              return;
            }
            const before = performance.now();
            const admitted = StageAdmission.or(IngestDenial).assert(
              await rpc("stage", {
                grantId: state.grant.grantId,
                socketId: state.grant.socketId,
                declaration: frame,
                leaseRemainingMs: remaining,
              }),
            );
            if ("kind" in admitted) {
              send(socket, admitted);
              return;
            }
            const stageDeadline = Math.min(
              before + admitted.remainingMs,
              state.deadline,
              reservationDeadline,
            );
            if (
              !live(state) ||
              performance.now() >= stageDeadline ||
              JSON.stringify(admitted.grant) !== JSON.stringify(state.grant) ||
              JSON.stringify(admitted.declaration) !== JSON.stringify(frame)
            ) {
              socket.close(1008);
              return;
            }
            state.received = null;
            state.admission = admitted;
            state.stageDeadline = stageDeadline;
            state.bodyTimer = setTimeout(
              () => socket.close(1000),
              Math.max(1, stageDeadline - performance.now()),
            );
            send(socket, { kind: "ready_for_body", admission: admitted });
          } else {
            if (!(await checkSocket(state)) || scratch === null) {
              send(socket, { kind: "not_authorized" });
              return;
            }
            if (frame.kind === "lease")
              send(
                socket,
                scratch.acquire(state.grant, frame.operationId, state.deadline),
              );
            else {
              state.received = null;
              if (
                !scratch.release(
                  state.grant,
                  frame.leaseId,
                  frame.leaseGeneration,
                  state.deadline,
                )
              )
                send(socket, { kind: "lease_expired" });
              socket.close(1000);
            }
          }
        } catch {
          send(socket, { kind: "invalid_payload" });
          socket.close(1008);
        } finally {
          state.busy = false;
        }
      },
      close(socket: wr<ServerWebSocket<SocketState>>): void {
        sockets.delete(socket);
        if (socket.data.timer !== null) clearTimeout(socket.data.timer);
        if (socket.data.purpose === "context") {
          void endContext(socket);
          return;
        }
        if (socket.data.bodyTimer !== null) clearTimeout(socket.data.bodyTimer);
        socket.data.admission = null;
        socket.data.received = null;
      },
    },
  });

  function close(): Promise<void> {
    if (closing !== null) return closing;
    closed = true;
    const completion = Promise.withResolvers<void>();
    closing = completion.promise;
    if (expiryTimer !== null) clearTimeout(expiryTimer);
    for (const controller of contextControllers) controller.abort();
    for (const socket of sockets) {
      if (socket.data.timer !== null) clearTimeout(socket.data.timer);
      socket.data.timer = null;
      if (socket.data.purpose === "context") {
        void endContext(socket);
      } else {
        if (socket.data.bodyTimer !== null) clearTimeout(socket.data.bodyTimer);
        socket.data.bodyTimer = null;
        socket.data.admission = null;
        socket.data.received = null;
      }
      try {
        socket.terminate();
      } catch {
        closeFailure = new Error("Ingest local shutdown failed");
      }
    }
    sockets.clear();
    let listenerStop: Promise<void> = Promise.resolve();
    try {
      listenerStop = server.stop(true).catch(() => {
        closeFailure = new Error("Ingest listener shutdown failed");
        console.error("Ingest listener shutdown failed");
        process.exitCode = 1;
      });
    } catch {
      closeFailure = new Error("Ingest listener shutdown failed");
    }
    const drain = async (): Promise<void> => {
      await Promise.allSettled([...sourceTasks.values(), ...contextRequests]);
      while (providerTasks.size !== 0)
        await Promise.allSettled([...providerTasks]);
      while (contextTasks.size !== 0)
        await Promise.allSettled([...contextTasks]);
      await listenerStop;
      const owned = db;
      db = null;
      scratch = null;
      try {
        if (owned !== null)
          owned
            .transaction((): void => {
              owned.exec(
                "UPDATE scratch_reservation SET state='terminal' WHERE id=1",
              );
            })
            .immediate();
      } catch {
        closeFailure = new Error("Ingest local shutdown failed");
      } finally {
        try {
          owned?.close();
        } catch {
          closeFailure = new Error("Ingest local shutdown failed");
        }
      }
      if (closeFailure !== null) throw closeFailure;
    };
    void drain().then(completion.resolve, completion.reject);
    return closing;
  }
  return { server, close, requestOwnerContext };
}
