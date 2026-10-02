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
  receivedDeclarationKey,
} from "@telephone/contracts/ingest";
import { ingestResourceKey } from "@telephone/contracts/control";
import type { Database } from "bun:sqlite";
import type { ServerWebSocket } from "bun";
import { lstatSync, readdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { timingSafeEqual } from "node:crypto";

import type { IngestConfig } from "./config.js";
import { AuthenticatedScratch } from "./chat-leases.js";
import { openScratchDatabase } from "./scratch.js";
import {
  firstOriginalIdentity,
  firstOriginalSemanticDigest,
} from "../../storage/src/source-original-identity.js";

export type IngestRequest = (
  url: string,
  options: re<RequestInit>,
) => Promise<Response>;

interface SocketState {
  grant: IngestSocketGrant;
  deadline: number;
  timer: ReturnType<typeof setTimeout> | null;
  bodyTimer: ReturnType<typeof setTimeout> | null;
  busy: boolean;
  admission: StageAdmission | null;
  stageDeadline: number;
}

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
) {
  const fixed = { ...config, resource: { ...config.resource } };
  const resourcePayload = ingestResourceKey(fixed.resource);
  const sockets = new Set<ServerWebSocket<SocketState>>();
  let closed = false;
  let closeFailure: Error | null = null;
  let closing: Promise<void> | null = null;
  const sourceTasks = new Map<string, Promise<void>>();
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
  ): Promise<unknown> => {
    const encoded = JSON.stringify(body);
    if (
      Buffer.byteLength(encoded, "utf8") >
      (path === "received"
        ? MAX_RECEIVED_METADATA_BYTES
        : path === "source-original"
          ? MAX_SOURCE_ORIGINAL_REQUEST_BYTES
          : 32768)
    )
      throw new Error("Ingest control metadata exceeds limit");
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const work = async (): Promise<unknown> => {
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
      if (
        response.status !== 200 &&
        !(
          (path === "received" || path === "source-original") &&
          response.status === 403
        )
      )
        return { kind: "reservation_unavailable" };
      const decoded = await readJSON(
        response,
        path === "source-original" ? MAX_SOURCE_ORIGINAL_RESULT_BYTES : 32768,
      );
      return response.status === 403 ? IngestDenial.assert(decoded) : decoded;
    };
    try {
      return await Promise.race([
        work(),
        new Promise<never>(
          (
            _resolve: r<(value: never) => void>,
            reject: r<(reason: unknown) => void>,
          ) => {
            timer = setTimeout(() => {
              controller.abort();
              reject(new Error("Ingest control RPC expired"));
            }, 5000);
          },
        ),
      ]);
    } finally {
      clearTimeout(timer);
    }
  };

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

  const checkSocket = async (state: r<SocketState>): Promise<boolean> => {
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
    socketDeadline: number,
  ): void => {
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
          if (result.kind === "source_pending") return;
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
      } catch {
        console.error("Ingest source admission failed");
      } finally {
        if (sourceTasks.get(key) === task.promise) sourceTasks.delete(key);
      }
    };
    void run().then(task.resolve, task.reject);
  };

  const server = Bun.serve<SocketState>({
    hostname: "0.0.0.0",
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
          url.pathname !== fixed.wssPath ||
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
              grant,
              deadline,
              timer: null,
              bodyTimer: null,
              busy: false,
              admission: null,
              stageDeadline: 0,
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
        send(socket, { kind: "connected", grant: socket.data.grant });
      },
      async message(
        socket: wr<ServerWebSocket<SocketState>>,
        message: r<string | Buffer<ArrayBuffer>>,
      ): Promise<void> {
        const state = socket.data;
        if (!live(state) || state.busy || scratch === null) {
          socket.close(1008);
          return;
        }
        state.busy = true;
        try {
          if (typeof message !== "string") {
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
            send(socket, staged);
            startOriginals(manifest.claimId, manifest, state.deadline);
            return;
          }
          if (
            state.admission !== null ||
            Buffer.byteLength(message, "utf8") > 16384
          ) {
            socket.close(1008);
            return;
          }
          const frame = IngestClientFrame.assert(JSON.parse(message));
          if (frame.kind === "declare") {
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
        if (socket.data.bodyTimer !== null) clearTimeout(socket.data.bodyTimer);
        socket.data.admission = null;
      },
    },
  });

  function close(): Promise<void> {
    if (closing !== null) return closing;
    closed = true;
    const completion = Promise.withResolvers<void>();
    closing = completion.promise;
    if (expiryTimer !== null) clearTimeout(expiryTimer);
    for (const socket of sockets) {
      if (socket.data.timer !== null) clearTimeout(socket.data.timer);
      if (socket.data.bodyTimer !== null) clearTimeout(socket.data.bodyTimer);
      socket.data.timer = null;
      socket.data.bodyTimer = null;
      socket.data.admission = null;
      try {
        socket.terminate();
      } catch {
        closeFailure = new Error("Ingest local shutdown failed");
      }
    }
    sockets.clear();
    try {
      void server.stop(true).catch(() => {
        closeFailure = new Error("Ingest listener shutdown failed");
        console.error("Ingest listener shutdown failed");
        process.exitCode = 1;
      });
    } catch {
      closeFailure = new Error("Ingest listener shutdown failed");
    }
    const drain = async (): Promise<void> => {
      await Promise.allSettled([...sourceTasks.values()]);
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
  return { server, close };
}
