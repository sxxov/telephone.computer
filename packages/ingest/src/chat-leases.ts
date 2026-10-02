import {
  IngestActivation,
  IngestSocketGrant,
  StageAdmission,
  UploadObservationBody,
  CanonicalReceivedGrant,
  RecordReceivedManifest,
  StageDeclaration,
  MAX_RECEIVED_METADATA_BYTES,
  MAX_UPLOAD_BATCH_BYTES,
  type IngestDenial,
  type IngestServerFrame,
  type UploadBinding,
} from "@telephone/contracts/ingest";
import { ingestResourceKey } from "@telephone/contracts/control";
import {
  canonicalChatKey,
  OpaqueId,
  type CanonicalChatRef,
} from "@telephone/contracts/source";
import type { Database } from "bun:sqlite";
import { createHash } from "node:crypto";

import { decodeStagingBody } from "./admission.js";

export interface AuthenticatedDevice {
  tenantId: string;
  deviceId: string;
  sessionId: string;
  workerFence: number;
}

export interface ChatLease {
  chat: CanonicalChatRef;
  leaseId: string;
  generation: number;
  expiresAtMs: number;
}

export type AcquireResult =
  | { kind: "acquired"; lease: ChatLease }
  | { kind: "chat_upload_locked" }
  | { kind: "reservation_unavailable" };

export type AdmissionResult =
  | "admitted"
  | "duplicate"
  | "batch_conflict"
  | "invalid_payload"
  | "capacity_exhausted"
  | "reupload_required"
  | "stale_lease"
  | "reservation_unavailable";

const MAX_STAGED_BATCHES = 64;
const MAX_STAGED_BYTES = 16 * 1_048_576;

export interface ScratchClock {
  wallNow(): number;
  monotonicNow(): number;
}

interface LiveLease {
  lease: ChatLease;
  scopePayload: string;
  deadline: number;
}

class ScratchDenial extends Error {
  constructor(readonly kind: IngestDenial["kind"]) {
    super(kind);
  }
}

export class AuthenticatedScratch {
  readonly #db: Database;
  readonly #activation: IngestActivation;
  readonly #activationPayload: string;
  readonly #deadline: number;
  readonly #clock: ScratchClock;
  readonly #leases = new Map<string, LiveLease>();

  constructor(
    db: wr<Database>,
    activation: r<IngestActivation>,
    reservationDeadlineMono: number,
    clock: r<ScratchClock>,
  ) {
    this.#db = db;
    const parsed = IngestActivation.assert(activation);
    this.#activation = { ...parsed, resource: { ...parsed.resource } };
    this.#activationPayload = JSON.stringify([
      ingestResourceKey(parsed.resource),
      parsed.reservationId,
      parsed.tenantId,
      parsed.workerFence,
      parsed.reservationUntil,
    ]);
    this.#deadline = reservationDeadlineMono;
    this.#clock = { wallNow: clock.wallNow, monotonicNow: clock.monotonicNow };
    if (
      !Number.isFinite(reservationDeadlineMono) ||
      reservationDeadlineMono <= clock.monotonicNow()
    )
      throw new Error("Scratch activation expired");
    db.transaction((): void => {
      const reservation = db
        .query<{ tenant_id: string; worker_fence: number; state: string }, []>(
          "SELECT tenant_id, worker_fence, state FROM scratch_reservation WHERE id=1",
        )
        .get();
      if (
        reservation?.tenant_id !== parsed.tenantId ||
        reservation.worker_fence !== parsed.workerFence ||
        reservation.state !== "active"
      )
        throw new Error("Scratch activation mismatch");
      const prior = db
        .query<{ activation_payload: string }, []>(
          "SELECT activation_payload FROM scratch_worker_activation WHERE id=1",
        )
        .get();
      if (prior !== null)
        throw new Error("Scratch activation already captured");
      db.query<unknown, [string, number, string]>(
        "INSERT INTO scratch_worker_activation(id,tenant_id,worker_fence,activation_payload) VALUES(1,?,?,?)",
      ).run(parsed.tenantId, parsed.workerFence, this.#activationPayload);
      if (clock.monotonicNow() >= reservationDeadlineMono)
        throw new Error("Scratch activation expired before commit");
    }).immediate();
  }

  #live(
    grant: r<IngestSocketGrant>,
    deadline: number,
    wall: number,
    mono: number,
  ): boolean {
    const activation = this.#activation;
    if (
      !Number.isSafeInteger(wall) ||
      wall < 0 ||
      !Number.isFinite(mono) ||
      mono < 0 ||
      !Number.isFinite(deadline) ||
      mono >= Math.min(deadline, this.#deadline) ||
      grant.reservationId !== activation.reservationId ||
      grant.scope.actorId !== activation.tenantId ||
      grant.workerFence !== activation.workerFence ||
      grant.reservationUntil !== activation.reservationUntil ||
      ingestResourceKey(grant.resource) !==
        ingestResourceKey(activation.resource)
    )
      return false;
    const row = this.#db
      .query<{ activation_payload: string }, [string, number]>(
        `SELECT activation.activation_payload FROM scratch_worker_activation AS activation
       JOIN scratch_reservation AS reservation ON reservation.id=activation.id
       WHERE reservation.id=1 AND reservation.tenant_id=? AND reservation.worker_fence=? AND reservation.state='active'`,
      )
      .get(activation.tenantId, activation.workerFence);
    return row?.activation_payload === this.#activationPayload;
  }

  acquire(
    grant: r<IngestSocketGrant>,
    operationId: string,
    socketDeadlineMono: number,
  ): IngestServerFrame {
    IngestSocketGrant.assert(grant);
    OpaqueId.assert(operationId);
    const scopePayload = JSON.stringify(grant.scope);
    const identity: AuthenticatedDevice = {
      tenantId: grant.scope.actorId,
      deviceId: grant.scope.registrationId,
      sessionId: grant.scope.sessionId,
      workerFence: grant.workerFence,
    };
    let winning: LiveLease | undefined;
    try {
      const result = this.#db
        .transaction((): IngestServerFrame => {
          const wall = this.#clock.wallNow();
          const mono = this.#clock.monotonicNow();
          if (!this.#live(grant, socketDeadlineMono, wall, mono))
            return { kind: "reservation_unavailable" };
          const prior = this.#db
            .query<
              {
                reservation_id: string;
                scope_payload: string;
                worker_fence: number;
                lease_id: string;
                generation: number;
                expires_at_ms: number;
              },
              [string]
            >("SELECT * FROM scratch_lease_operations WHERE operation_id=?")
            .get(operationId);
          if (prior !== null) {
            if (
              prior.reservation_id !== grant.reservationId ||
              prior.scope_payload !== scopePayload ||
              prior.worker_fence !== grant.workerFence
            )
              return { kind: "operation_conflict" };
            const held = this.#leases.get(prior.lease_id);
            if (
              held === undefined ||
              held.scopePayload !== scopePayload ||
              held.lease.generation !== prior.generation ||
              held.lease.expiresAtMs !== prior.expires_at_ms ||
              !currentLease(this.#db, identity, held.lease, wall)
            )
              return { kind: "lease_expired" };
            const remainingMs = Math.floor(
              Math.min(held.deadline, this.#deadline, socketDeadlineMono) -
                this.#clock.monotonicNow(),
            );
            if (remainingMs <= 0) return { kind: "lease_expired" };
            return {
              kind: "lease",
              lease: {
                leaseId: held.lease.leaseId,
                generation: held.lease.generation,
                remainingMs,
              },
            };
          }
          const count = this.#db
            .query<{ count: number }, []>(
              "SELECT count(*) AS count FROM scratch_lease_operations",
            )
            .get();
          if (count === null || count.count >= 64)
            return { kind: "attempts_exhausted" };
          const chat = grant.scope.chat;
          const occupied = this.#db
            .query<
              { lease_id: string; generation: number },
              [string, string, string, string, string]
            >(
              "SELECT lease_id,generation FROM chat_upload_leases WHERE tenant_id=? AND network=? AND account_id=? AND realm_id=? AND conversation_id=?",
            )
            .get(
              identity.tenantId,
              chat.network,
              chat.accountId,
              chat.realmId ?? "",
              chat.conversationId,
            );
          if (occupied !== null) {
            const held = this.#leases.get(occupied.lease_id);
            if (
              held === undefined ||
              held.lease.generation !== occupied.generation
            )
              return { kind: "reservation_unavailable" };
            if (held.deadline > mono) return { kind: "chat_upload_locked" };
          }
          const duration = Math.floor(
            Math.min(30_000, this.#deadline - mono, socketDeadlineMono - mono),
          );
          if (duration <= 0) return { kind: "reservation_unavailable" };
          const acquired = acquireChatLease(
            this.#db,
            identity,
            chat,
            wall,
            duration,
          );
          if (acquired.kind !== "acquired") return acquired;
          this.#db
            .query<
              unknown,
              [string, string, string, number, string, number, number, number]
            >(
              `INSERT INTO scratch_lease_operations(operation_id,reservation_id,scope_payload,worker_fence,lease_id,generation,expires_at_ms,acquired_at_ms)
           VALUES(?,?,?,?,?,?,?,?)`,
            )
            .run(
              operationId,
              grant.reservationId,
              scopePayload,
              grant.workerFence,
              acquired.lease.leaseId,
              acquired.lease.generation,
              acquired.lease.expiresAtMs,
              wall,
            );
          const deadline = mono + duration;
          const finalWall = this.#clock.wallNow();
          const finalMono = this.#clock.monotonicNow();
          const remainingMs = Math.floor(deadline - finalMono);
          if (
            remainingMs <= 0 ||
            !this.#live(grant, socketDeadlineMono, finalWall, finalMono) ||
            !currentLease(this.#db, identity, acquired.lease, finalWall)
          )
            throw new ScratchDenial("lease_expired");
          winning = {
            lease: { ...acquired.lease, chat: { ...chat } },
            scopePayload,
            deadline,
          };
          return {
            kind: "lease",
            lease: {
              leaseId: acquired.lease.leaseId,
              generation: acquired.lease.generation,
              remainingMs,
            },
          };
        })
        .immediate();
      if (winning !== undefined)
        this.#leases.set(winning.lease.leaseId, winning);
      return result;
    } catch (error: unknown) {
      if (error instanceof ScratchDenial) return { kind: error.kind };
      throw error;
    }
  }

  leaseRemaining(
    grant: r<IngestSocketGrant>,
    leaseId: string,
    generation: number,
    socketDeadlineMono: number,
  ): number {
    const held = this.#leases.get(leaseId);
    const wall = this.#clock.wallNow();
    const mono = this.#clock.monotonicNow();
    const identity: AuthenticatedDevice = {
      tenantId: grant.scope.actorId,
      deviceId: grant.scope.registrationId,
      sessionId: grant.scope.sessionId,
      workerFence: grant.workerFence,
    };
    if (
      held === undefined ||
      held.lease.generation !== generation ||
      held.scopePayload !== JSON.stringify(grant.scope) ||
      !this.#live(grant, socketDeadlineMono, wall, mono) ||
      !currentLease(this.#db, identity, held.lease, wall)
    )
      return 0;
    return Math.max(
      0,
      Math.floor(
        Math.min(held.deadline, this.#deadline, socketDeadlineMono) - mono,
      ),
    );
  }

  stage(
    admission: r<StageAdmission>,
    bytes: r<Uint8Array>,
    stageDeadlineMono: number,
  ): IngestServerFrame {
    const { grant, declaration } = StageAdmission.assert(admission);
    CanonicalReceivedGrant.assert(grant);
    if (
      bytes.byteLength !== declaration.bodyBytes ||
      createHash("sha256").update(bytes).digest("hex") !==
        declaration.bodySha256
    )
      return { kind: "invalid_payload" };
    let body: UploadObservationBody;
    try {
      body = UploadObservationBody.assert(
        JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
      );
    } catch {
      return { kind: "invalid_payload" };
    }
    if (
      body.connectionId !== grant.scope.connectionId ||
      body.connectionGeneration !== grant.scope.connectionGeneration ||
      canonicalChatKey(body.chat) !== canonicalChatKey(grant.scope.chat) ||
      body.observations.length !== declaration.observationCount ||
      body.after !== declaration.subsetAfter ||
      body.through !== declaration.subsetThrough ||
      BigInt(declaration.windowAfter) > BigInt(declaration.subsetAfter) ||
      BigInt(declaration.subsetAfter) >= BigInt(declaration.subsetThrough) ||
      BigInt(declaration.subsetThrough) > BigInt(declaration.windowThrough)
    )
      return { kind: "invalid_payload" };
    const { operationId, ...batchDeclaration } = declaration;
    const admissionPayload = JSON.stringify([
      grant,
      operationId,
      batchDeclaration,
    ]);
    const batchDeclarationPayload = JSON.stringify(batchDeclaration);
    const identity: AuthenticatedDevice = {
      tenantId: grant.scope.actorId,
      deviceId: grant.scope.registrationId,
      sessionId: grant.scope.sessionId,
      workerFence: grant.workerFence,
    };
    const held = this.#leases.get(declaration.leaseId);
    if (
      held === undefined ||
      held.lease.generation !== declaration.leaseGeneration ||
      held.scopePayload !== JSON.stringify(grant.scope)
    )
      return { kind: "lease_expired" };
    const binding: UploadBinding = {
      batchId: declaration.batchId,
      connectionId: grant.scope.connectionId,
      connectionGeneration: grant.scope.connectionGeneration,
      chat: { ...grant.scope.chat },
      leaseId: declaration.leaseId,
      leaseGeneration: declaration.leaseGeneration,
      workerFence: grant.workerFence,
      declaredBytes: declaration.bodyBytes,
    };
    let deadline = Math.min(stageDeadlineMono, held.deadline, this.#deadline);
    if (
      !this.#live(
        grant,
        deadline,
        this.#clock.wallNow(),
        this.#clock.monotonicNow(),
      )
    )
      return { kind: "lease_expired" };
    try {
      return this.#db
        .transaction((): IngestServerFrame => {
          const wall = this.#clock.wallNow();
          const mono = this.#clock.monotonicNow();
          if (
            !this.#live(grant, deadline, wall, mono) ||
            !currentLease(this.#db, identity, held.lease, wall)
          )
            return { kind: "lease_expired" };
          const prior = this.#db
            .query<
              {
                tenant_id: string;
                batch_id: string;
                admission_payload: string;
                deadline_monotonic_ms: number;
              },
              [string]
            >(
              "SELECT tenant_id,batch_id,admission_payload,deadline_monotonic_ms FROM scratch_stage_claims WHERE id=?",
            )
            .get(admission.claimId);
          if (prior !== null) {
            if (
              prior.tenant_id !== identity.tenantId ||
              prior.batch_id !== declaration.batchId ||
              prior.admission_payload !== admissionPayload
            )
              return { kind: "operation_conflict" };
            deadline = Math.min(deadline, prior.deadline_monotonic_ms);
            if (deadline <= mono) return { kind: "lease_expired" };
          } else {
            const count = this.#db
              .query<{ count: number }, []>(
                "SELECT count(*) AS count FROM scratch_stage_claims",
              )
              .get();
            if (count === null || count.count >= 64)
              return { kind: "attempts_exhausted" };
          }
          const previousBatch = this.#db
            .query<{ batch_declaration_payload: string }, [string, string]>(
              "SELECT batch_declaration_payload FROM scratch_stage_claims WHERE tenant_id=? AND batch_id=? LIMIT 1",
            )
            .get(identity.tenantId, declaration.batchId);
          if (
            previousBatch !== null &&
            previousBatch.batch_declaration_payload !== batchDeclarationPayload
          )
            return { kind: "batch_conflict" };
          const staged = admitStagedBatch(
            this.#db,
            identity,
            held.lease,
            binding,
            bytes,
            "UTC",
            wall,
          );
          if (staged !== "admitted" && staged !== "duplicate")
            return {
              kind: staged === "stale_lease" ? "lease_expired" : staged,
            };
          if (staged === "duplicate" && previousBatch === null)
            return { kind: "reupload_required" };
          if (prior === null)
            this.#db
              .query<
                unknown,
                [
                  string,
                  string,
                  string,
                  string,
                  string,
                  string,
                  string,
                  string,
                  string,
                  number,
                  number,
                  number,
                  number,
                ]
              >(
                `INSERT INTO scratch_stage_claims(id,tenant_id,batch_id,reservation_id,grant_id,socket_id,admission_payload,batch_declaration_payload,
           body_sha256,body_bytes,observation_count,deadline_monotonic_ms,staged_at_ms) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
              )
              .run(
                admission.claimId,
                identity.tenantId,
                declaration.batchId,
                grant.reservationId,
                grant.grantId,
                grant.socketId,
                admissionPayload,
                batchDeclarationPayload,
                declaration.bodySha256,
                declaration.bodyBytes,
                declaration.observationCount,
                deadline,
                wall,
              );
          const finalWall = this.#clock.wallNow();
          const finalMono = this.#clock.monotonicNow();
          if (
            !this.#live(grant, deadline, finalWall, finalMono) ||
            !currentLease(this.#db, identity, held.lease, finalWall)
          )
            throw new ScratchDenial("lease_expired");
          return {
            kind: "received",
            batchId: declaration.batchId,
            workerFence: grant.workerFence,
            reservationUntil: grant.reservationUntil,
          };
        })
        .immediate();
    } catch (error: unknown) {
      if (error instanceof ScratchDenial) return { kind: error.kind };
      throw error;
    }
  }

  readCommittedReceived(claimId: string): RecordReceivedManifest | null {
    return this.readCommittedOriginals(claimId)?.manifest ?? null;
  }

  readCommittedOriginals(
    claimId: string,
  ): { manifest: RecordReceivedManifest; body: UploadObservationBody } | null {
    OpaqueId.assert(claimId);
    return this.#db
      .transaction(
        (): {
          manifest: RecordReceivedManifest;
          body: UploadObservationBody;
        } | null => {
          const row = this.#db
            .query<
              {
                admission_payload: string;
                batch_declaration_payload: string;
                reservation_id: string;
                grant_id: string;
                socket_id: string;
                body_sha256: string;
                body_bytes: number;
                observation_count: number;
                batch_id: string;
                connection_id: string;
                connection_generation: string;
                raw_body: Uint8Array;
                byte_length: number;
                payload_count: number;
                worker_fence: number;
                lease_id: string;
                generation: number;
                declared_bytes: number;
                network: string;
                account_id: string;
                realm_id: string;
                conversation_id: string;
              },
              [string, string]
            >(
              `
        SELECT claim.admission_payload,claim.batch_declaration_payload,claim.reservation_id,
          claim.grant_id,claim.socket_id,claim.body_sha256,claim.body_bytes,claim.observation_count,
          batch.batch_id,batch.worker_fence,batch.lease_id,batch.generation,batch.declared_bytes,
          batch.network,batch.account_id,batch.realm_id,batch.conversation_id,
          payload.connection_id,payload.connection_generation,payload.raw_body,
          payload.byte_length,payload.observation_count AS payload_count
        FROM scratch_stage_claims AS claim JOIN admitted_batches AS batch
          ON batch.tenant_id=claim.tenant_id AND batch.batch_id=claim.batch_id
        JOIN staged_batch_payloads AS payload ON payload.tenant_id=batch.tenant_id AND payload.batch_id=batch.batch_id
        WHERE claim.id=? AND claim.tenant_id=? AND length(payload.raw_body) BETWEEN 1 AND ${MAX_UPLOAD_BATCH_BYTES}
      `,
            )
            .get(claimId, this.#activation.tenantId);
          if (row === null) return null;
          try {
            const stored: unknown = JSON.parse(row.admission_payload);
            if (!Array.isArray(stored) || stored.length !== 3) return null;
            const grant = CanonicalReceivedGrant.assert(stored[0]);
            const operationId = OpaqueId.assert(stored[1]);
            const batchDeclaration = StageDeclaration.omit(
              "operationId",
            ).assert(stored[2]);
            const declaration = StageDeclaration.assert({
              ...batchDeclaration,
              operationId,
            });
            if (
              !this.#live(
                grant,
                this.#deadline,
                this.#clock.wallNow(),
                this.#clock.monotonicNow(),
              ) ||
              row.batch_declaration_payload !==
                JSON.stringify(batchDeclaration) ||
              row.batch_id !== declaration.batchId ||
              row.reservation_id !== grant.reservationId ||
              row.grant_id !== grant.grantId ||
              row.socket_id !== grant.socketId ||
              row.worker_fence !== grant.workerFence ||
              row.lease_id !== declaration.leaseId ||
              row.generation !== declaration.leaseGeneration ||
              row.declared_bytes !== declaration.bodyBytes ||
              row.body_bytes !== declaration.bodyBytes ||
              row.byte_length !== declaration.bodyBytes ||
              row.raw_body.byteLength !== declaration.bodyBytes ||
              row.body_sha256 !== declaration.bodySha256 ||
              row.observation_count !== declaration.observationCount ||
              row.payload_count !== declaration.observationCount ||
              row.connection_id !== grant.scope.connectionId ||
              row.connection_generation !== grant.scope.connectionGeneration ||
              row.network !== grant.scope.chat.network ||
              row.account_id !== grant.scope.chat.accountId ||
              row.realm_id !== (grant.scope.chat.realmId ?? "") ||
              row.conversation_id !== grant.scope.chat.conversationId ||
              createHash("sha256").update(row.raw_body).digest("hex") !==
                declaration.bodySha256
            )
              return null;
            const body = UploadObservationBody.assert(
              JSON.parse(
                new TextDecoder("utf-8", { fatal: true }).decode(row.raw_body),
              ),
            );
            const binding: UploadBinding = {
              batchId: declaration.batchId,
              connectionId: grant.scope.connectionId,
              connectionGeneration: grant.scope.connectionGeneration,
              chat: grant.scope.chat,
              leaseId: declaration.leaseId,
              leaseGeneration: declaration.leaseGeneration,
              workerFence: grant.workerFence,
              declaredBytes: declaration.bodyBytes,
            };
            if (
              decodeStagingBody(row.raw_body, binding) === null ||
              body.after !== declaration.subsetAfter ||
              body.through !== declaration.subsetThrough ||
              body.observations.length !== declaration.observationCount
            )
              return null;
            const members = body.observations.map(
              (member: r<UploadObservationBody["observations"][number]>) => {
                const identity = {
                  kind: member.kind,
                  sequence: member.sequence,
                  eventId: member.eventId,
                  observedAt: member.observedAt,
                  source: { ...member.source, chat: { ...member.source.chat } },
                };
                return member.kind === "message"
                  ? {
                      ...identity,
                      kind: member.kind,
                      sourceTimestamp: member.sourceTimestamp,
                      originalMessageAt: member.originalMessageAt,
                    }
                  : identity;
              },
            );
            const result = RecordReceivedManifest.assert({
              claimId,
              grant,
              declaration,
              members,
            });
            if (
              Buffer.byteLength(JSON.stringify(result), "utf8") >
                MAX_RECEIVED_METADATA_BYTES ||
              !this.#live(
                grant,
                this.#deadline,
                this.#clock.wallNow(),
                this.#clock.monotonicNow(),
              )
            )
              return null;
            return { manifest: result, body };
          } catch {
            return null;
          }
        },
      )
      .immediate();
  }

  release(
    grant: r<IngestSocketGrant>,
    leaseId: string,
    generation: number,
    socketDeadlineMono: number,
  ): boolean {
    const held = this.#leases.get(leaseId);
    if (
      held === undefined ||
      held.lease.generation !== generation ||
      held.scopePayload !== JSON.stringify(grant.scope)
    )
      return false;
    const identity: AuthenticatedDevice = {
      tenantId: grant.scope.actorId,
      deviceId: grant.scope.registrationId,
      sessionId: grant.scope.sessionId,
      workerFence: grant.workerFence,
    };
    let releasedAt = 0;
    try {
      const released = this.#db
        .transaction((): boolean => {
          const wall = this.#clock.wallNow();
          const mono = this.#clock.monotonicNow();
          if (
            !this.#live(grant, socketDeadlineMono, wall, mono) ||
            held.deadline <= mono ||
            !releaseChatLease(this.#db, identity, held.lease, wall)
          )
            return false;
          if (
            !this.#live(
              grant,
              socketDeadlineMono,
              this.#clock.wallNow(),
              this.#clock.monotonicNow(),
            )
          )
            throw new ScratchDenial("lease_expired");
          releasedAt = mono;
          return true;
        })
        .immediate();
      if (released) held.deadline = Math.min(held.deadline, releasedAt);
      return released;
    } catch (error: unknown) {
      if (error instanceof ScratchDenial) return false;
      throw error;
    }
  }
}

function activeReservation(
  db: r<Database>,
  identity: r<AuthenticatedDevice>,
): boolean {
  return (
    db
      .query<{ id: number }, [string, number]>(
        "SELECT id FROM scratch_reservation WHERE id = 1 AND tenant_id = ? AND worker_fence = ? AND state = 'active'",
      )
      .get(identity.tenantId, identity.workerFence) !== null
  );
}

function validClock(nowMs: number, durationMs: number): number {
  const expiresAtMs = nowMs + durationMs;
  if (
    !Number.isSafeInteger(nowMs) ||
    nowMs < 0 ||
    !Number.isSafeInteger(durationMs) ||
    durationMs <= 0 ||
    !Number.isSafeInteger(expiresAtMs)
  ) {
    throw new RangeError("Invalid server lease time");
  }
  return expiresAtMs;
}

function currentLease(
  db: r<Database>,
  identity: r<AuthenticatedDevice>,
  lease: r<ChatLease>,
  nowMs: number,
): boolean {
  return (
    db
      .query<
        { lease_id: string },
        [
          string,
          string,
          string,
          string,
          string,
          string,
          string,
          string,
          number,
          number,
          number,
        ]
      >(
        `SELECT lease_id FROM chat_upload_leases
       WHERE tenant_id = ? AND network = ? AND account_id = ? AND realm_id = ? AND conversation_id = ?
         AND device_id = ? AND session_id = ? AND lease_id = ? AND generation = ?
         AND worker_fence = ? AND expires_at_ms > ?`,
      )
      .get(
        identity.tenantId,
        lease.chat.network,
        lease.chat.accountId,
        lease.chat.realmId ?? "",
        lease.chat.conversationId,
        identity.deviceId,
        identity.sessionId,
        lease.leaseId,
        lease.generation,
        identity.workerFence,
        nowMs,
      ) !== null
  );
}

export function acquireChatLease(
  db: wr<Database>,
  identity: r<AuthenticatedDevice>,
  chat: r<CanonicalChatRef>,
  nowMs: number,
  durationMs: number,
): AcquireResult {
  const expiresAtMs = validClock(nowMs, durationMs);
  return db
    .transaction((): AcquireResult => {
      if (!activeReservation(db, identity))
        return { kind: "reservation_unavailable" };

      const existing = db
        .query<
          { generation: number; expires_at_ms: number },
          [string, string, string, string, string]
        >(
          `SELECT generation, expires_at_ms FROM chat_upload_leases
         WHERE tenant_id = ? AND network = ? AND account_id = ? AND realm_id = ? AND conversation_id = ?`,
        )
        .get(
          identity.tenantId,
          chat.network,
          chat.accountId,
          chat.realmId ?? "",
          chat.conversationId,
        );
      if (existing !== null && existing.expires_at_ms > nowMs) {
        return { kind: "chat_upload_locked" };
      }

      const leaseId = crypto.randomUUID();
      const generation = existing === null ? 1 : existing.generation + 1;
      if (!Number.isSafeInteger(generation))
        throw new RangeError("Lease generation exhausted");
      if (existing === null) {
        db.query<
          unknown,
          [
            string,
            string,
            string,
            string,
            string,
            string,
            string,
            string,
            number,
            number,
            number,
          ]
        >(
          `INSERT INTO chat_upload_leases
         (tenant_id, network, account_id, realm_id, conversation_id, device_id, session_id,
          lease_id, generation, worker_fence, expires_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          identity.tenantId,
          chat.network,
          chat.accountId,
          chat.realmId ?? "",
          chat.conversationId,
          identity.deviceId,
          identity.sessionId,
          leaseId,
          generation,
          identity.workerFence,
          expiresAtMs,
        );
      } else {
        const change = db
          .query<
            unknown,
            [
              string,
              string,
              string,
              number,
              number,
              number,
              string,
              string,
              string,
              string,
              string,
              number,
            ]
          >(
            `UPDATE chat_upload_leases
         SET device_id = ?, session_id = ?, lease_id = ?, generation = ?, worker_fence = ?, expires_at_ms = ?
         WHERE tenant_id = ? AND network = ? AND account_id = ? AND realm_id = ? AND conversation_id = ?
           AND expires_at_ms <= ?`,
          )
          .run(
            identity.deviceId,
            identity.sessionId,
            leaseId,
            generation,
            identity.workerFence,
            expiresAtMs,
            identity.tenantId,
            chat.network,
            chat.accountId,
            chat.realmId ?? "",
            chat.conversationId,
            nowMs,
          );
        if (change.changes !== 1) return { kind: "chat_upload_locked" };
      }
      return {
        kind: "acquired",
        lease: { chat, leaseId, generation, expiresAtMs },
      };
    })
    .immediate();
}

export function renewChatLease(
  db: wr<Database>,
  identity: r<AuthenticatedDevice>,
  lease: r<ChatLease>,
  nowMs: number,
  durationMs: number,
): boolean {
  const expiresAtMs = validClock(nowMs, durationMs);
  return db
    .transaction((): boolean => {
      if (
        !activeReservation(db, identity) ||
        !currentLease(db, identity, lease, nowMs)
      )
        return false;
      const change = db
        .query<
          unknown,
          [
            number,
            string,
            string,
            string,
            string,
            string,
            string,
            string,
            string,
            number,
            number,
            number,
          ]
        >(
          `UPDATE chat_upload_leases SET expires_at_ms = max(expires_at_ms, ?)
         WHERE tenant_id = ? AND network = ? AND account_id = ? AND realm_id = ? AND conversation_id = ?
           AND device_id = ? AND session_id = ? AND lease_id = ? AND generation = ?
           AND worker_fence = ? AND expires_at_ms > ?`,
        )
        .run(
          expiresAtMs,
          identity.tenantId,
          lease.chat.network,
          lease.chat.accountId,
          lease.chat.realmId ?? "",
          lease.chat.conversationId,
          identity.deviceId,
          identity.sessionId,
          lease.leaseId,
          lease.generation,
          identity.workerFence,
          nowMs,
        );
      return change.changes === 1;
    })
    .immediate();
}

export function releaseChatLease(
  db: wr<Database>,
  identity: r<AuthenticatedDevice>,
  lease: r<ChatLease>,
  nowMs: number,
): boolean {
  if (!Number.isSafeInteger(nowMs) || nowMs < 0)
    throw new RangeError("Invalid server time");
  return db
    .transaction((): boolean => {
      if (
        !activeReservation(db, identity) ||
        !currentLease(db, identity, lease, nowMs)
      )
        return false;
      const change = db
        .query<
          unknown,
          [
            string,
            string,
            string,
            string,
            string,
            string,
            string,
            string,
            number,
            number,
            number,
          ]
        >(
          `UPDATE chat_upload_leases SET expires_at_ms = 0
       WHERE tenant_id = ? AND network = ? AND account_id = ? AND realm_id = ? AND conversation_id = ?
         AND device_id = ? AND session_id = ? AND lease_id = ? AND generation = ?
         AND worker_fence = ? AND expires_at_ms > ?`,
        )
        .run(
          identity.tenantId,
          lease.chat.network,
          lease.chat.accountId,
          lease.chat.realmId ?? "",
          lease.chat.conversationId,
          identity.deviceId,
          identity.sessionId,
          lease.leaseId,
          lease.generation,
          identity.workerFence,
          nowMs,
        );
      return change.changes === 1;
    })
    .immediate();
}

export function admitStagedBatch(
  db: wr<Database>,
  identity: r<AuthenticatedDevice>,
  lease: r<ChatLease>,
  binding: r<UploadBinding>,
  suppliedBytes: r<Uint8Array>,
  timezone: "UTC",
  nowMs: number,
): AdmissionResult {
  if (!Number.isSafeInteger(nowMs) || nowMs < 0)
    throw new RangeError("Invalid server time");
  if (timezone !== "UTC") return "invalid_payload";
  const decoded = decodeStagingBody(suppliedBytes, binding);
  if (decoded === null) return "invalid_payload";
  return db
    .transaction((): AdmissionResult => {
      if (
        !activeReservation(db, identity) ||
        binding.workerFence !== identity.workerFence
      ) {
        return "reservation_unavailable";
      }
      if (
        binding.leaseId !== lease.leaseId ||
        binding.leaseGeneration !== lease.generation ||
        binding.chat.network !== lease.chat.network ||
        binding.chat.accountId !== lease.chat.accountId ||
        (binding.chat.realmId ?? "") !== (lease.chat.realmId ?? "") ||
        binding.chat.conversationId !== lease.chat.conversationId ||
        !currentLease(db, identity, lease, nowMs)
      ) {
        return "stale_lease";
      }
      const previous = db
        .query<
          {
            network: string;
            account_id: string;
            realm_id: string;
            conversation_id: string;
            worker_fence: number;
            lease_id: string;
            generation: number;
            declared_bytes: number;
          },
          [string, string]
        >(
          `SELECT network, account_id, realm_id, conversation_id, worker_fence,
                  lease_id, generation, declared_bytes FROM admitted_batches
           WHERE tenant_id = ? AND batch_id = ?`,
        )
        .get(identity.tenantId, binding.batchId);
      if (previous !== null) {
        if (
          previous.network !== binding.chat.network ||
          previous.account_id !== binding.chat.accountId ||
          previous.realm_id !== (binding.chat.realmId ?? "") ||
          previous.conversation_id !== binding.chat.conversationId ||
          previous.worker_fence !== binding.workerFence ||
          previous.lease_id !== binding.leaseId ||
          previous.generation !== binding.leaseGeneration ||
          previous.declared_bytes !== binding.declaredBytes
        ) {
          return "batch_conflict";
        }
        const payload = db
          .query<
            {
              connection_id: string;
              connection_generation: string;
              raw_body: Uint8Array;
              byte_length: number;
              observation_count: number;
            },
            [string, string]
          >(
            `SELECT connection_id, connection_generation, raw_body, byte_length, observation_count
             FROM staged_batch_payloads WHERE tenant_id = ? AND batch_id = ?`,
          )
          .get(identity.tenantId, binding.batchId);
        if (payload === null) return "reupload_required";
        if (
          payload.connection_id !== binding.connectionId ||
          payload.connection_generation !== binding.connectionGeneration ||
          payload.byte_length !== decoded.bytes.byteLength ||
          payload.observation_count !== decoded.observationCount ||
          !Buffer.from(payload.raw_body).equals(Buffer.from(decoded.bytes))
        ) {
          return "batch_conflict";
        }
        const rows = db
          .query<
            {
              chunk_index: number;
              partition_day: string | null;
              day_basis: string;
              timezone: string;
              first_index: number;
              observation_count: number;
              observed_bytes: number;
              state: string;
            },
            [string, string]
          >(
            `SELECT chunk_index, partition_day, day_basis, timezone, first_index,
                    observation_count, observed_bytes, state
             FROM staged_batch_manifests WHERE tenant_id = ? AND batch_id = ?
             ORDER BY chunk_index`,
          )
          .all(identity.tenantId, binding.batchId);
        if (
          rows.length !== decoded.manifests.length ||
          rows.some((row: r<(typeof rows)[number]>, index: number) => {
            const expected = decoded.manifests[index];
            return (
              expected === undefined ||
              row.chunk_index !== expected.chunkIndex ||
              row.partition_day !== expected.partitionDay ||
              row.day_basis !== expected.dayBasis ||
              row.timezone !== expected.timezone ||
              row.first_index !== expected.firstIndex ||
              row.observation_count !== expected.observationCount ||
              row.observed_bytes !== expected.observedBytes ||
              row.state !== "awaiting_normalization"
            );
          })
        ) {
          return "reupload_required";
        }
        return "duplicate";
      }

      const capacity = db
        .query<
          {
            batch_count: number;
            total_bytes: number;
          },
          []
        >(
          `SELECT count(*) AS batch_count,
                  coalesce(sum(byte_length), 0) AS total_bytes
           FROM staged_batch_payloads`,
        )
        .get();
      if (
        capacity === null ||
        capacity.batch_count >= MAX_STAGED_BATCHES ||
        capacity.total_bytes + decoded.bytes.byteLength > MAX_STAGED_BYTES
      ) {
        return "capacity_exhausted";
      }
      db.query<
        unknown,
        [
          string,
          string,
          string,
          string,
          string,
          string,
          number,
          string,
          number,
          number,
        ]
      >(
        `INSERT INTO admitted_batches
         (tenant_id, batch_id, network, account_id, realm_id, conversation_id,
          worker_fence, lease_id, generation, declared_bytes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        identity.tenantId,
        binding.batchId,
        binding.chat.network,
        binding.chat.accountId,
        binding.chat.realmId ?? "",
        binding.chat.conversationId,
        binding.workerFence,
        binding.leaseId,
        binding.leaseGeneration,
        binding.declaredBytes,
      );
      db.query<
        unknown,
        [string, string, string, string, Uint8Array, number, number]
      >(
        `INSERT INTO staged_batch_payloads
         (tenant_id, batch_id, connection_id, connection_generation, raw_body, byte_length, observation_count)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        identity.tenantId,
        binding.batchId,
        binding.connectionId,
        binding.connectionGeneration,
        decoded.bytes,
        decoded.bytes.byteLength,
        decoded.observationCount,
      );
      const insertManifest = db.query<
        unknown,
        [
          string,
          string,
          number,
          string | null,
          string,
          string,
          number,
          number,
          number,
          string,
        ]
      >(
        `INSERT INTO staged_batch_manifests
         (tenant_id, batch_id, chunk_index, partition_day, day_basis, timezone, first_index,
          observation_count, observed_bytes, state)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const manifest of decoded.manifests) {
        insertManifest.run(
          identity.tenantId,
          binding.batchId,
          manifest.chunkIndex,
          manifest.partitionDay,
          manifest.dayBasis,
          manifest.timezone,
          manifest.firstIndex,
          manifest.observationCount,
          manifest.observedBytes,
          "awaiting_normalization",
        );
      }
      return "admitted";
    })
    .immediate();
}

export function acceptsMemoryContextReply(
  db: wr<Database>,
  identity: r<AuthenticatedDevice>,
  lease: r<ChatLease>,
  nowMs: number,
): boolean {
  if (!Number.isSafeInteger(nowMs) || nowMs < 0)
    throw new RangeError("Invalid server time");
  return db
    .transaction(
      (): boolean =>
        activeReservation(db, identity) &&
        currentLease(db, identity, lease, nowMs),
    )
    .immediate();
}

export function hasActiveWorkerFence(
  db: r<Database>,
  identity: r<AuthenticatedDevice>,
): boolean {
  return activeReservation(db, identity);
}

export function isAdmittedBatchAtActiveFence(
  db: r<Database>,
  identity: r<AuthenticatedDevice>,
  batchId: string,
): boolean {
  if (!activeReservation(db, identity)) return false;
  return (
    db
      .query<{ batch_id: string }, [string, string, number]>(
        `SELECT batch.batch_id FROM admitted_batches AS batch
         JOIN staged_batch_payloads AS payload
           ON payload.tenant_id = batch.tenant_id AND payload.batch_id = batch.batch_id
         WHERE batch.tenant_id = ? AND batch.batch_id = ? AND batch.worker_fence = ?
           AND EXISTS (
             SELECT 1 FROM staged_batch_manifests AS manifest
             WHERE manifest.tenant_id = batch.tenant_id
               AND manifest.batch_id = batch.batch_id
           )`,
      )
      .get(identity.tenantId, batchId, identity.workerFence) !== null
  );
}

export function terminalReset(
  db: wr<Database>,
  identity: r<AuthenticatedDevice>,
): boolean {
  return db
    .transaction((): boolean => {
      const change = db
        .query<unknown, [string, number]>(
          "UPDATE scratch_reservation SET state = 'terminal' WHERE id = 1 AND tenant_id = ? AND worker_fence = ? AND state = 'active'",
        )
        .run(identity.tenantId, identity.workerFence);
      if (change.changes !== 1) return false;
      db.exec("DELETE FROM admitted_batches; DELETE FROM chat_upload_leases;");
      return true;
    })
    .immediate();
}
