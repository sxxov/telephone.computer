import {
  IngestResource,
  IngestScope,
  ReserveIngest,
  ingestResourceKey,
  type ReserveIngestResult,
  IssueIngestTicket,
  type IssueIngestTicketResult,
  IssueContextTicket,
  type IssueContextTicketResult,
} from "@telephone/contracts/control";
import {
  AuthorizeContextCall,
  ContextCallIdentity,
  ContextCallAuthorization,
  ContextCallSettlement,
  ContextSocketAuthority,
  ContextSocketGrant,
  CloseContext,
  ContextClosed,
  CONTEXT_CALL_RESERVED_BYTES,
  MAX_CONTEXT_CALLS,
  MAX_CONTEXT_CALL_MS,
  MAX_CONTEXT_RESULT_BYTES,
} from "@telephone/contracts/context";
import {
  IngestSocketGrant,
  AdmitFirstOriginal,
  OriginalMemberResult,
  MAX_SOURCE_ORIGINAL_REQUEST_BYTES,
  StageDeclaration,
  IngestActivationReceipt,
  RecordReceivedManifest,
  receivedGrantKey,
  receivedDeclarationKey,
  MAX_RECEIVED_METADATA_BYTES,
  type RecordedReceivedManifest,
  type IngestActivation,
  type StageAdmission,
  type IngestDenial,
} from "@telephone/contracts/ingest";
import { OpaqueId, canonicalChatKey } from "@telephone/contracts/source";
import { randomBytes } from "node:crypto";
import { sql, type Kysely, type Selectable, type Transaction } from "kysely";

import type { ControlSchema } from "../../storage/src/control.js";
import { TenantWriter, type TenantSchema } from "../../storage/src/tenant.js";
import { readSourceChangeOutcome } from "../../storage/src/source-change.js";
import {
  prepareSourceCacheBarrier,
  settleSourceCacheBarrier,
} from "../../suggest/src/source-invalidation.js";
import { hasCurrentTenantManifest, TENANT_SCHEMA_VERSION } from "./tenants.js";
import type {
  TursoDatabase,
  TursoProvider,
  TursoProviderConfig,
  TursoRequest,
} from "./turso.js";
import {
  deriveIngestWorkerCredential,
  ingestWorkerCredentialDigest,
  matchesIngestWorkerCredential,
} from "./ingest-worker-credentials.js";

type Slot = Selectable<ControlSchema["ingest_worker_slots"]>;
type Reservation = Selectable<ControlSchema["ingest_reservations"]>;
type ScopeCheck =
  | { kind: "authorized"; scope: IngestScope; sessionUntil: number }
  | { kind: "unauthorized" | "not_authorized" | "access_changed" };
type OwnerDatabase = {
  db: Kysely<TenantSchema>;
  name: string;
  registryPayload: string;
  retiring: boolean;
  writer: TenantWriter;
  operations: Set<Promise<void>>;
  retirement: Promise<void> | null;
};
type ContextTiming = { deadline: number; measuredAt: number };
type ContextOperationResult =
  | IssueContextTicketResult
  | ContextSocketAuthority
  | ContextCallAuthorization
  | ContextCallSettlement
  | ContextClosed
  | IngestDenial
  | { kind: "unauthorized" };
type ReserveResult = ReserveIngestResult | { kind: "unauthorized" };
type ReserveSelection =
  | { kind: "candidate"; slot: Slot }
  | { kind: "occupied"; reservation: Reservation; slot: Slot }
  | { kind: "denied"; result: ReserveResult };
export type IngestOwnerOpener = (
  database: r<TursoDatabase>,
  token: string,
) => Promise<Kysely<TenantSchema>>;

function slotResource(slot: r<Slot>): IngestResource {
  return IngestResource.assert({
    slotId: slot.id,
    workerId: slot.worker_id,
    machineId: slot.machine_id,
    volumeId: slot.volume_id,
    resourceGeneration: slot.resource_generation,
  });
}

function canonicalMilliseconds(value: string): number {
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value
    ? time
    : NaN;
}

function scopeRequest(
  scope: r<IngestScope>,
  operationId: string,
): ReserveIngest {
  return {
    operationId,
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
}

export class IngestReservationService {
  readonly #db: Kysely<ControlSchema>;
  readonly #provider: TursoProvider;
  readonly #turso: TursoProviderConfig;
  readonly #secret: string;
  readonly #open: IngestOwnerOpener;
  readonly #request: TursoRequest;
  readonly #authHostname: string;
  readonly #activations = new Map<string, Promise<void>>();
  readonly #starting = new Map<string, Promise<ReserveResult>>();
  readonly #owners = new Map<string, OwnerDatabase>();
  readonly #expiryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  readonly #contextTasks = new Set<Promise<void>>();
  readonly #controlOperations = new Set<Promise<void>>();
  readonly #retirements = new Set<Promise<void>>();
  #retirementFailed = false;
  #closing: Promise<void> | null = null;
  #closed = false;

  constructor(
    db: wr<Kysely<ControlSchema>>,
    provider: r<TursoProvider>,
    turso: r<TursoProviderConfig>,
    secret: string,
    open: r<IngestOwnerOpener>,
    request: r<TursoRequest>,
    authOrigin: string,
  ) {
    if (secret.length < 32 || /[\r\n]/u.test(secret))
      throw new Error("Invalid ingest RPC secret");
    this.#db = db;
    this.#provider = provider;
    this.#turso = { ...turso };
    this.#secret = secret;
    this.#open = open;
    this.#request = request;
    this.#authHostname = new URL(authOrigin).hostname;
  }

  async #scope(
    trx: wr<Transaction<ControlSchema>>,
    actor: string,
    sessionId: string,
    input: r<ReserveIngest>,
  ): Promise<ScopeCheck> {
    if (this.#closed) return { kind: "not_authorized" };
    const session = await trx
      .selectFrom("session")
      .select(["userId", "expiresAt"])
      .where("id", "=", sessionId)
      .executeTakeFirst();
    const sessionUntil =
      session === undefined ? NaN : canonicalMilliseconds(session.expiresAt);
    if (
      session?.userId !== actor ||
      !Number.isFinite(sessionUntil) ||
      sessionUntil <= Date.now()
    )
      return { kind: "unauthorized" };
    if (input.chat.network !== "whatsapp" || input.chat.realmId !== undefined)
      return { kind: "not_authorized" };
    const scope = await trx
      .selectFrom("device_source_links as link")
      .innerJoin(
        "ingest_devices as device",
        "device.id",
        "link.registration_id",
      )
      .innerJoin(
        "owner_source_connections as connection",
        "connection.id",
        "link.owner_connection_id",
      )
      .innerJoin(
        "chat_assignments as assignment",
        "assignment.owner_tenant_id",
        "link.user_id",
      )
      .innerJoin(
        "owner_chat_bindings as chat",
        "chat.chat_key",
        "assignment.chat_key",
      )
      .innerJoin(
        "paid_groups as paid_group",
        "paid_group.id",
        "assignment.group_id",
      )
      .innerJoin(
        "group_entitlements as entitlement",
        "entitlement.group_id",
        "paid_group.id",
      )
      .innerJoin(
        "memberships as membership",
        "membership.group_id",
        "paid_group.id",
      )
      .innerJoin(
        "chat_selection_rules as rule",
        "rule.group_id",
        "paid_group.id",
      )
      .innerJoin(
        "tenants as group_owner",
        "group_owner.tenant_id",
        "paid_group.owner_tenant_id",
      )
      .innerJoin(
        "tenants as chat_owner",
        "chat_owner.tenant_id",
        "assignment.owner_tenant_id",
      )
      .select([
        "link.local_connection_id",
        "link.link_epoch",
        "link.owner_connection_id",
        "assignment.id as assignment_id",
        "assignment.epoch",
        "paid_group.access_revision",
        "rule.revision",
      ])
      .where("link.id", "=", input.sourceLinkId)
      .where("link.user_id", "=", actor)
      .where("link.registration_id", "=", input.registrationId)
      .where("link.network", "=", "whatsapp")
      .where("link.account_id", "=", input.chat.accountId)
      .where("device.user_id", "=", actor)
      .where("device.revoked_at", "is", null)
      .where("connection.user_id", "=", actor)
      .where("connection.network", "=", "whatsapp")
      .where("connection.account_id", "=", input.chat.accountId)
      .where("assignment.group_id", "=", input.groupId)
      .where("assignment.owner_tenant_id", "=", actor)
      .where("assignment.chat_key", "=", canonicalChatKey(input.chat))
      .where("assignment.active", "=", 1)
      .whereRef("chat.owner_tenant_id", "=", "assignment.owner_tenant_id")
      .where("chat.network", "=", "whatsapp")
      .where("chat.account_id", "=", input.chat.accountId)
      .where("chat.realm_id", "is", null)
      .where("chat.conversation_id", "=", input.chat.conversationId)
      .where("paid_group.status", "=", "active")
      .where("entitlement.active", "=", 1)
      .where("membership.tenant_id", "=", actor)
      .where("membership.active", "=", 1)
      .where("rule.owner_tenant_id", "=", actor)
      .where("group_owner.ready", "=", 1)
      .where("chat_owner.ready", "=", 1)
      .where("group_owner.schema_version", "=", TENANT_SCHEMA_VERSION)
      .where("chat_owner.schema_version", "=", TENANT_SCHEMA_VERSION)
      .executeTakeFirst();
    if (scope === undefined) return { kind: "not_authorized" };
    if (
      scope.access_revision !== input.expectedAccessRevision ||
      scope.revision !== input.expectedRuleRevision ||
      scope.assignment_id !== input.assignmentId ||
      scope.epoch !== input.assignmentEpoch
    )
      return { kind: "access_changed" };
    if (sessionUntil <= Date.now()) return { kind: "unauthorized" };
    if (this.#closed) return { kind: "not_authorized" };
    return {
      kind: "authorized",
      sessionUntil,
      scope: IngestScope.assert({
        actorId: actor,
        sessionId,
        registrationId: input.registrationId,
        sourceLinkId: input.sourceLinkId,
        ownerConnectionId: scope.owner_connection_id,
        connectionId: scope.local_connection_id,
        connectionGeneration: input.connectionGeneration,
        linkEpoch: scope.link_epoch,
        groupId: input.groupId,
        chat: { ...input.chat },
        accessRevision: scope.access_revision,
        ruleRevision: scope.revision,
        assignmentId: scope.assignment_id,
        assignmentEpoch: scope.epoch,
      }),
    };
  }

  #workerURL(slot: r<Slot>): string {
    const origin = new URL(slot.worker_origin);
    if (
      origin.protocol !== "https:" ||
      origin.origin !== slot.worker_origin ||
      origin.username !== "" ||
      origin.password !== "" ||
      origin.hostname === this.#authHostname ||
      !/^\/[a-z0-9/-]+$/.test(slot.wss_path) ||
      slot.wss_path.length > 256 ||
      slot.lifecycle_authority_id === "" ||
      slot.clean_receipt_id === "" ||
      !Number.isFinite(canonicalMilliseconds(slot.verified_at)) ||
      ingestWorkerCredentialDigest(
        deriveIngestWorkerCredential(this.#secret, slotResource(slot)),
      ) !== slot.credential_digest
    )
      throw new Error("Invalid verified ingest resource");
    const url = `wss://${origin.host}${slot.wss_path}`;
    if (url.length > 512 || slot.wss_path.trim() !== slot.wss_path)
      throw new Error("Invalid verified ingest endpoint");
    return url;
  }

  async #ownerRegistry(
    db: wr<Kysely<ControlSchema>>,
    tenantId: string,
  ): Promise<{ database: TursoDatabase; payload: string } | null> {
    const row = await db
      .selectFrom("tenants as tenant")
      .innerJoin(
        "tenant_operations as operation",
        "operation.tenant_id",
        "tenant.tenant_id",
      )
      .selectAll("operation")
      .select(["tenant.database_name", "tenant.ready", "tenant.schema_version"])
      .where("tenant.tenant_id", "=", tenantId)
      .executeTakeFirst();
    if (
      row?.ready !== 1 ||
      row.schema_version !== TENANT_SCHEMA_VERSION ||
      row.state !== "ready" ||
      row.provision_provider_database_name !== row.database_name ||
      row.provision_provider_organization_id !== this.#turso.organization ||
      row.provision_expected_organization_id !== this.#turso.organization ||
      row.provision_expected_group_name !== this.#turso.group ||
      row.provision_provider_group_name !== this.#turso.group ||
      row.provision_provider_database_id === null ||
      row.provision_provider_hostname === null
    )
      return null;
    return {
      database: {
        id: row.provision_provider_database_id,
        name: row.database_name,
        hostname: row.provision_provider_hostname,
        group: row.provision_provider_group_name,
      },
      payload: JSON.stringify(row),
    };
  }

  async #sameOwner(
    trx: wr<Transaction<ControlSchema>>,
    tenantId: string,
    owner: r<OwnerDatabase> | undefined,
  ): Promise<boolean> {
    if (owner === undefined || owner.retiring || this.#closed) return false;
    const registry = await this.#ownerRegistry(trx, tenantId);
    return registry?.payload === owner.registryPayload;
  }

  async #sameSlot(
    trx: wr<Transaction<ControlSchema>>,
    expected: r<Slot>,
    state: Slot["state"],
  ): Promise<boolean> {
    const actual = await trx
      .selectFrom("ingest_worker_slots")
      .selectAll()
      .where("id", "=", expected.id)
      .where("state", "=", state)
      .executeTakeFirst();
    if (
      actual === undefined ||
      ingestResourceKey(slotResource(actual)) !==
        ingestResourceKey(slotResource(expected)) ||
      actual.worker_origin !== expected.worker_origin ||
      actual.wss_path !== expected.wss_path ||
      actual.lifecycle_authority_id !== expected.lifecycle_authority_id ||
      actual.clean_receipt_id !== expected.clean_receipt_id ||
      actual.verified_at !== expected.verified_at ||
      actual.credential_digest !== expected.credential_digest
    )
      return false;
    this.#workerURL(actual);
    return true;
  }

  async #owner(
    tenantId: string,
    current: r<() => boolean>,
  ): Promise<OwnerDatabase | null> {
    const registry = await this.#ownerRegistry(this.#db, tenantId);
    if (registry === null || !current()) return null;
    const database = await this.#provider.inspect(registry.database.name);
    if (
      !current() ||
      database === null ||
      database.id !== registry.database.id ||
      database.name !== registry.database.name ||
      database.hostname !== registry.database.hostname ||
      database.group !== this.#turso.group ||
      database.hostname.trim() !== database.hostname ||
      !/^[a-z0-9-]+\.turso\.io$/.test(database.hostname)
    )
      return null;
    const token = await this.#provider.mint(registry.database.name);
    if (!current()) return null;
    const db = await this.#open(database, token);
    let retained = false;
    try {
      if (!current()) return null;
      const identity = await db
        .selectFrom("tenant_identity")
        .select(["tenant_id", "database_name"])
        .where("id", "=", 1)
        .executeTakeFirst();
      if (
        !current() ||
        identity?.tenant_id !== tenantId ||
        identity.database_name !== registry.database.name ||
        !(await hasCurrentTenantManifest(db)) ||
        !current()
      )
        return null;
      retained = true;
      return {
        db,
        name: registry.database.name,
        registryPayload: registry.payload,
        retiring: false,
        writer: new TenantWriter(db),
        operations: new Set<Promise<void>>(),
        retirement: null,
      };
    } finally {
      // Failed or late resolution cannot retain the temporary SQL capability.
      if (!retained) await db.destroy();
    }
  }

  async #consumeMetadata(
    trx: wr<Transaction<ControlSchema>>,
    reservationId: string,
    relation:
      | "ingest_reservation_requests"
      | "ingest_tickets"
      | "ingest_stage_admissions"
      | "ingest_context_calls",
    cap: number,
  ): Promise<boolean> {
    const count = await trx
      .selectFrom(relation)
      .select(sql<number>`count(*)`.as("count"))
      .where("reservation_id", "=", reservationId)
      .executeTakeFirstOrThrow();
    if (count.count >= cap) return false;
    const update = await trx
      .updateTable("ingest_reservations")
      .set({ metadata_count: sql<number>`metadata_count+1` })
      .where("id", "=", reservationId)
      .where("metadata_count", "<", 128)
      .executeTakeFirst();
    return update.numUpdatedRows === 1n;
  }

  async #select(
    actor: string,
    sessionId: string,
    input: r<ReserveIngest>,
    payload: string,
  ): Promise<ReserveSelection> {
    return this.#db
      .transaction()
      .execute(async (trx: wr<Transaction<ControlSchema>>) => {
        const auth = await this.#scope(trx, actor, sessionId, input);
        if (auth.kind !== "authorized") return { kind: "denied", result: auth };
        const prior = await trx
          .selectFrom("ingest_reservation_requests")
          .selectAll()
          .where("actor_id", "=", actor)
          .where("operation_id", "=", input.operationId)
          .executeTakeFirst();
        if (prior !== undefined && prior.request_payload !== payload)
          return { kind: "denied", result: { kind: "operation_conflict" } };
        const reservation = await trx
          .selectFrom("ingest_reservations")
          .selectAll()
          .where("tenant_id", "=", actor)
          .executeTakeFirst();
        if (reservation !== undefined) {
          if (
            reservation.state === "quarantined" ||
            canonicalMilliseconds(reservation.expires_at) <= Date.now()
          )
            return {
              kind: "denied",
              result: { kind: "reservation_unavailable" },
            };
          const slot = await trx
            .selectFrom("ingest_worker_slots")
            .selectAll()
            .where("id", "=", reservation.slot_id)
            .executeTakeFirst();
          if (
            slot === undefined ||
            ingestResourceKey(slotResource(slot)) !==
              reservation.resource_payload ||
            slot.state !== reservation.state
          )
            return {
              kind: "denied",
              result: { kind: "reservation_unavailable" },
            };
          this.#workerURL(slot);
          return { kind: "occupied", reservation, slot };
        }
        const slot = await trx
          .selectFrom("ingest_worker_slots")
          .selectAll()
          .where("state", "=", "available")
          .orderBy("id")
          .limit(1)
          .executeTakeFirst();
        if (slot === undefined)
          return { kind: "denied", result: { kind: "ingest_pool_exhausted" } };
        this.#workerURL(slot);
        return { kind: "candidate", slot };
      });
  }

  async #join(
    actor: string,
    sessionId: string,
    input: r<ReserveIngest>,
    payload: string,
  ): Promise<ReserveResult> {
    const result: ReserveResult = await this.#db
      .transaction()
      .execute(async (trx: wr<Transaction<ControlSchema>>) => {
        const auth = await this.#scope(trx, actor, sessionId, input);
        if (auth.kind !== "authorized") return auth;
        const reservation = await trx
          .selectFrom("ingest_reservations")
          .selectAll()
          .where("tenant_id", "=", actor)
          .executeTakeFirst();
        if (
          reservation === undefined ||
          reservation.state === "quarantined" ||
          !Number.isFinite(canonicalMilliseconds(reservation.expires_at)) ||
          canonicalMilliseconds(reservation.expires_at) <= Date.now()
        )
          return { kind: "reservation_unavailable" };
        const slot = await trx
          .selectFrom("ingest_worker_slots")
          .selectAll()
          .where("id", "=", reservation.slot_id)
          .executeTakeFirst();
        if (
          slot === undefined ||
          slot.state !== reservation.state ||
          ingestResourceKey(slotResource(slot)) !== reservation.resource_payload
        )
          return { kind: "reservation_unavailable" };
        const owner = this.#owners.get(reservation.id);
        if (
          (owner === undefined && reservation.state === "active") ||
          (owner !== undefined && !(await this.#sameOwner(trx, actor, owner)))
        )
          return { kind: "reservation_unavailable" };
        const workerURL = this.#workerURL(slot);
        const prior = await trx
          .selectFrom("ingest_reservation_requests")
          .selectAll()
          .where("actor_id", "=", actor)
          .where("operation_id", "=", input.operationId)
          .executeTakeFirst();
        if (
          prior !== undefined &&
          (prior.request_payload !== payload ||
            prior.reservation_id !== reservation.id ||
            prior.scope_payload !== JSON.stringify(auth.scope))
        )
          return { kind: "operation_conflict" };
        if (prior === undefined) {
          if (
            !(await this.#consumeMetadata(
              trx,
              reservation.id,
              "ingest_reservation_requests",
              32,
            ))
          )
            return { kind: "attempts_exhausted" };
          await trx
            .insertInto("ingest_reservation_requests")
            .values({
              actor_id: actor,
              operation_id: input.operationId,
              reservation_id: reservation.id,
              request_payload: payload,
              scope_payload: JSON.stringify(auth.scope),
              created_at: new Date().toISOString(),
            })
            .execute();
        }
        if (
          this.#closed ||
          Date.now() >=
            Math.min(
              auth.sessionUntil,
              canonicalMilliseconds(reservation.expires_at),
            )
        )
          throw new Error("Ingest reservation request expired before commit");
        if (
          reservation.state !== "active" ||
          reservation.worker_fence === null ||
          reservation.activation_receipt === null
        )
          return { kind: "reservation_pending" };
        return {
          kind: "reserved",
          scope: auth.scope,
          resource: slotResource(slot),
          reservationId: reservation.id,
          reservationUntil: reservation.expires_at,
          workerFence: reservation.worker_fence,
          workerURL,
        };
      });
    if (result.kind !== "reserved") return result;
    const reservation = await this.#db
      .selectFrom("ingest_reservations")
      .selectAll()
      .where("id", "=", result.reservationId)
      .where("state", "=", "active")
      .where("worker_fence", "=", result.workerFence)
      .where("resource_payload", "=", ingestResourceKey(result.resource))
      .executeTakeFirst();
    return reservation !== undefined && (await this.#currentFence(reservation))
      ? result
      : { kind: "reservation_unavailable" };
  }

  async reserve(
    actorId: string,
    authenticatedSessionId: string,
    proposed: r<ReserveIngest>,
  ): Promise<ReserveResult> {
    if (this.#closed) return { kind: "reservation_unavailable" };
    const controlPin = Promise.withResolvers<void>();
    this.#controlOperations.add(controlPin.promise);
    try {
      const actor = OpaqueId.assert(actorId);
      const sessionId = OpaqueId.assert(authenticatedSessionId);
      const parsed = ReserveIngest.assert(proposed);
      const input = { ...parsed, chat: { ...parsed.chat } };
      const payload = JSON.stringify([
        sessionId,
        input.registrationId,
        input.sourceLinkId,
        input.groupId,
        canonicalChatKey(input.chat),
        input.connectionGeneration,
        input.expectedAccessRevision,
        input.expectedRuleRevision,
        input.assignmentId,
        input.assignmentEpoch,
      ]);
      if (this.#closed) return { kind: "reservation_unavailable" };
      const deadline = performance.now() + 30_000;
      const starting = this.#starting.get(actor);
      if (starting !== undefined) {
        const joinPin = Promise.withResolvers<void>();
        this.#controlOperations.add(joinPin.promise);
        const joined = async (): Promise<ReserveResult> => {
          try {
            await starting;
            if (this.#closed || performance.now() >= deadline)
              return { kind: "reservation_unavailable" };
            return await this.#join(actor, sessionId, input, payload);
          } finally {
            this.#controlOperations.delete(joinPin.promise);
            joinPin.resolve();
          }
        };
        return this.#waitForStart(joined(), deadline);
      }
      const start = Promise.withResolvers<ReserveResult>();
      const work = start.promise;
      this.#starting.set(actor, work);
      void this.#reserveOwned(actor, sessionId, input, payload, deadline).then(
        start.resolve,
        start.reject,
      );
      const settled = (): void => {
        if (this.#starting.get(actor) === work) this.#starting.delete(actor);
      };
      void work.then(settled, settled);
      return this.#waitForStart(work, deadline);
    } finally {
      this.#controlOperations.delete(controlPin.promise);
      controlPin.resolve();
    }
  }

  async #waitForStart(
    work: r<Promise<ReserveResult>>,
    deadline: number,
  ): Promise<ReserveResult> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        work,
        new Promise<ReserveResult>(
          (resolve: r<(result: re<ReserveResult>) => void>) => {
            timer = setTimeout(
              () => resolve({ kind: "reservation_unavailable" }),
              Math.max(1, deadline - performance.now()),
            );
          },
        ),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  async #reserveOwned(
    actor: string,
    sessionId: string,
    input: r<ReserveIngest>,
    payload: string,
    deadline: number,
  ): Promise<ReserveResult> {
    const current = (): boolean =>
      !this.#closed && performance.now() < deadline;
    const selection = await this.#select(actor, sessionId, input, payload);
    if (selection.kind === "denied") return selection.result;
    if (!current()) return { kind: "reservation_unavailable" };
    let owner: OwnerDatabase | null = null;
    let reservation: Reservation | undefined;
    try {
      if (selection.kind === "occupied") {
        reservation = selection.reservation;
        const joined = await this.#join(actor, sessionId, input, payload);
        if (joined.kind !== "reservation_pending" && joined.kind !== "reserved")
          return joined;
        owner =
          this.#owners.get(reservation.id) ??
          (await this.#owner(actor, current));
        if (owner === null || !current())
          return { kind: "reservation_unavailable" };
      } else {
        owner = await this.#owner(actor, current);
        if (owner === null || !current())
          return { kind: "reservation_unavailable" };
        const resolvedOwner = owner;
        const id = crypto.randomUUID();
        const allocated = await this.#db
          .transaction()
          .execute(async (trx: wr<Transaction<ControlSchema>>) => {
            const auth = await this.#scope(trx, actor, sessionId, input);
            if (
              auth.kind !== "authorized" ||
              !current() ||
              !(await this.#sameOwner(trx, actor, resolvedOwner)) ||
              !(await this.#sameSlot(trx, selection.slot, "available"))
            )
              return null;
            const existing = await trx
              .selectFrom("ingest_reservations")
              .select("id")
              .where("tenant_id", "=", actor)
              .executeTakeFirst();
            if (existing !== undefined) return null;
            const resourcePayload = ingestResourceKey(
              slotResource(selection.slot),
            );
            const changed = await trx
              .updateTable("ingest_worker_slots")
              .set({ state: "reserving" })
              .where("id", "=", selection.slot.id)
              .where("state", "=", "available")
              .where("credential_digest", "=", selection.slot.credential_digest)
              .where(
                "resource_generation",
                "=",
                selection.slot.resource_generation,
              )
              .executeTakeFirst();
            if (changed.numUpdatedRows !== 1n) return null;
            const now = Date.now();
            if (!current() || auth.sessionUntil <= now)
              throw new Error("Ingest reservation authority expired");
            await trx
              .insertInto("ingest_reservations")
              .values({
                id,
                tenant_id: actor,
                slot_id: selection.slot.id,
                resource_payload: resourcePayload,
                state: "reserving",
                worker_fence: null,
                created_at: new Date(now).toISOString(),
                expires_at: new Date(now + 120_000).toISOString(),
                activation_receipt: null,
                metadata_count: 1,
              })
              .execute();
            await trx
              .insertInto("ingest_reservation_requests")
              .values({
                actor_id: actor,
                operation_id: input.operationId,
                reservation_id: id,
                request_payload: payload,
                scope_payload: JSON.stringify(auth.scope),
                created_at: new Date(now).toISOString(),
              })
              .execute();
            return trx
              .selectFrom("ingest_reservations")
              .selectAll()
              .where("id", "=", id)
              .executeTakeFirstOrThrow();
          });
        if (allocated === null) return { kind: "reservation_unavailable" };
        reservation = allocated;
      }
      if (!current() || owner.retiring)
        throw new Error("Ingest owner transfer unavailable");
      this.#owners.set(reservation.id, owner);
      owner = null;
      this.#scheduleExpiry(reservation);
      if (reservation.state === "reserving")
        await this.#activate(reservation, selection.slot);
      else if (!(await this.#currentFence(reservation)))
        throw new Error("Ingest reservation fence changed");
      return this.#join(actor, sessionId, input, payload);
    } catch {
      if (reservation !== undefined) await this.#quarantine(reservation);
      return { kind: "reservation_unavailable" };
    } finally {
      if (
        owner !== null &&
        (reservation === undefined ||
          this.#owners.get(reservation.id) !== owner)
      )
        await this.#retireOwner(owner);
    }
  }

  #scheduleExpiry(reservation: r<Reservation>): void {
    if (this.#expiryTimers.has(reservation.id)) return;
    const snapshot = { ...reservation };
    const delay = canonicalMilliseconds(snapshot.expires_at) - Date.now();
    if (!Number.isFinite(delay) || delay <= 0) return;
    this.#expiryTimers.set(
      snapshot.id,
      setTimeout(
        () => {
          this.#expiryTimers.delete(snapshot.id);
          void this.#quarantine(snapshot).catch(() => {});
        },
        Math.min(delay, 120_000),
      ),
    );
  }

  async #quarantine(reservation: r<Reservation>): Promise<void> {
    const controlPin = Promise.withResolvers<void>();
    this.#controlOperations.add(controlPin.promise);
    const id = reservation.id;
    const owner = this.#owners.get(id);
    if (owner !== undefined) owner.retiring = true;
    try {
      const slotId = reservation.slot_id;
      const resourcePayload = reservation.resource_payload;
      await this.#db
        .transaction()
        .execute(async (trx: wr<Transaction<ControlSchema>>) => {
          const change = await trx
            .updateTable("ingest_reservations")
            .set({ state: "quarantined" })
            .where("id", "=", id)
            .where("slot_id", "=", slotId)
            .where("resource_payload", "=", resourcePayload)
            .where("state", "in", ["active", "reserving"])
            .executeTakeFirst();
          if (change.numUpdatedRows === 1n) {
            const slot = await trx
              .selectFrom("ingest_worker_slots")
              .selectAll()
              .where("id", "=", slotId)
              .executeTakeFirst();
            if (
              slot !== undefined &&
              ingestResourceKey(slotResource(slot)) === resourcePayload
            )
              await trx
                .updateTable("ingest_worker_slots")
                .set({ state: "quarantined" })
                .where("id", "=", slotId)
                .where("state", "in", ["active", "reserving"])
                .where("resource_generation", "=", slot.resource_generation)
                .where("machine_id", "=", slot.machine_id)
                .where("volume_id", "=", slot.volume_id)
                .where("worker_id", "=", slot.worker_id)
                .execute();
          }
        });
    } finally {
      try {
        if (this.#owners.get(id) === owner) this.#owners.delete(id);
        if (owner !== undefined) await this.#retireOwner(owner);
      } finally {
        this.#controlOperations.delete(controlPin.promise);
        controlPin.resolve();
      }
    }
  }

  #retireOwner(owner: wr<OwnerDatabase>): Promise<void> {
    owner.retiring = true;
    if (owner.retirement !== null) return owner.retirement;
    const retire = async (): Promise<void> => {
      await Promise.allSettled([...owner.operations]);
      await owner.writer.close();
    };
    owner.retirement = retire();
    const retirement = owner.retirement;
    this.#retirements.add(retirement);
    void retirement.then(
      () => {
        this.#retirements.delete(retirement);
      },
      () => {
        this.#retirementFailed = true;
        this.#retirements.delete(retirement);
      },
    );
    return retirement;
  }

  async #activeScope(
    trx: wr<Transaction<ControlSchema>>,
    reservationId: string,
  ): Promise<ScopeCheck> {
    const requests = await trx
      .selectFrom("ingest_reservation_requests")
      .selectAll()
      .where("reservation_id", "=", reservationId)
      .orderBy("created_at")
      .limit(33)
      .execute();
    if (requests.length > 32) return { kind: "not_authorized" };
    for (const request of requests) {
      const scope = IngestScope.assert(JSON.parse(request.scope_payload));
      const current = await this.#scope(
        trx,
        scope.actorId,
        scope.sessionId,
        scopeRequest(scope, request.operation_id),
      );
      if (
        current.kind === "authorized" &&
        JSON.stringify(current.scope) === request.scope_payload
      )
        return current;
    }
    return { kind: "not_authorized" };
  }

  async #authenticatedSlot(credential: string): Promise<Slot | null> {
    if (
      this.#closed ||
      !/^[0-9a-f]{64}$/.test(credential) ||
      credential.length !== 64
    )
      return null;
    const slot = await this.#db
      .selectFrom("ingest_worker_slots")
      .selectAll()
      .where("credential_digest", "=", ingestWorkerCredentialDigest(credential))
      .executeTakeFirst();
    if (
      slot === undefined ||
      !matchesIngestWorkerCredential(
        this.#secret,
        slotResource(slot),
        credential,
      )
    )
      return null;
    this.#workerURL(slot);
    return slot;
  }

  async #currentFence(reservation: r<Reservation>): Promise<boolean> {
    const {
      id,
      tenant_id: tenantId,
      worker_fence: workerFence,
      resource_payload: resourcePayload,
    } = reservation;
    if (workerFence === null || this.#closed) return false;
    const owner = this.#owners.get(id);
    if (owner === undefined || owner.retiring) return false;
    if (owner.operations.size >= 64) return false;
    const pin = Promise.withResolvers<void>();
    owner.operations.add(pin.promise);
    try {
      return await this.#pinnedContextFence(reservation, owner);
    } finally {
      owner.operations.delete(pin.promise);
      pin.resolve();
    }
  }

  async checkActivation(
    credential: string,
    reservationId: string,
    workerFence: number,
  ): Promise<IngestActivation | IngestDenial> {
    if (this.#closed) return { kind: "reservation_unavailable" };
    const controlPin = Promise.withResolvers<void>();
    this.#controlOperations.add(controlPin.promise);
    try {
      const slot = await this.#authenticatedSlot(credential);
      if (slot === null || slot.state !== "reserving")
        return { kind: "reservation_unavailable" };
      const owned = await this.#db
        .selectFrom("ingest_reservations")
        .selectAll()
        .where("id", "=", reservationId)
        .where("slot_id", "=", slot.id)
        .executeTakeFirst();
      if (
        owned === undefined ||
        owned.worker_fence !== workerFence ||
        !(await this.#currentFence(owned))
      )
        return { kind: "reservation_unavailable" };
      return this.#db
        .transaction()
        .execute(async (trx: wr<Transaction<ControlSchema>>) => {
          const reservation = await trx
            .selectFrom("ingest_reservations")
            .selectAll()
            .where("id", "=", reservationId)
            .where("slot_id", "=", slot.id)
            .executeTakeFirst();
          const resource = slotResource(slot);
          if (
            this.#closed ||
            reservation?.state !== "reserving" ||
            reservation.worker_fence !== workerFence ||
            reservation.resource_payload !== ingestResourceKey(resource) ||
            !(await this.#sameSlot(trx, slot, "reserving")) ||
            !(await this.#sameOwner(
              trx,
              reservation.tenant_id,
              this.#owners.get(reservation.id),
            ))
          )
            return { kind: "reservation_unavailable" };
          const scope = await this.#activeScope(trx, reservation.id);
          if (scope.kind !== "authorized") return { kind: "not_authorized" };
          const remainingMs = Math.floor(
            canonicalMilliseconds(reservation.expires_at) - Date.now(),
          );
          if (
            !Number.isFinite(remainingMs) ||
            remainingMs <= 0 ||
            remainingMs > 120_000
          )
            return { kind: "reservation_unavailable" };
          return {
            kind: "activation",
            resource,
            reservationId,
            tenantId: reservation.tenant_id,
            workerFence,
            reservationUntil: reservation.expires_at,
            remainingMs,
          };
        });
    } finally {
      this.#controlOperations.delete(controlPin.promise);
      controlPin.resolve();
    }
  }

  async #activate(reservation: r<Reservation>, slot: r<Slot>): Promise<void> {
    const existing = this.#activations.get(reservation.id);
    if (existing !== undefined) return existing;
    const activation = Promise.withResolvers<void>();
    const work = activation.promise;
    this.#activations.set(reservation.id, work);
    void this.#activateOwned({ ...reservation }, { ...slot }).then(
      activation.resolve,
      activation.reject,
    );
    try {
      await work;
    } finally {
      if (this.#activations.get(reservation.id) === work)
        this.#activations.delete(reservation.id);
    }
  }

  async #activateOwned(
    reservation: r<Reservation>,
    slot: r<Slot>,
  ): Promise<void> {
    const deadline = Math.min(
      Date.now() + 30_000,
      canonicalMilliseconds(reservation.expires_at),
    );
    const current = (): boolean =>
      !this.#closed &&
      Date.now() < deadline &&
      owner !== undefined &&
      !owner.retiring &&
      this.#owners.get(reservation.id) === owner;
    const owner = this.#owners.get(reservation.id);
    if (owner === undefined || owner.retiring || !current())
      throw new Error("Ingest activation unavailable");
    const resource = slotResource(slot);
    const pin = Promise.withResolvers<void>();
    owner.operations.add(pin.promise);
    try {
      const claim = await owner.writer.establishIngestFence({
        reservationId: reservation.id,
        tenantId: reservation.tenant_id,
        databaseName: owner.name,
        resource,
      });
      if (claim.kind !== "claimed" || !current())
        throw new Error("Ingest activation fence unavailable");
      await this.#db
        .transaction()
        .execute(async (trx: wr<Transaction<ControlSchema>>) => {
          const scope = await this.#activeScope(trx, reservation.id);
          if (
            scope.kind !== "authorized" ||
            !current() ||
            !(await this.#sameSlot(trx, slot, "reserving")) ||
            !(await this.#sameOwner(trx, reservation.tenant_id, owner))
          )
            throw new Error("Ingest activation unavailable");
          const changed = await trx
            .updateTable("ingest_reservations")
            .set({ worker_fence: claim.workerFence })
            .where("id", "=", reservation.id)
            .where("state", "=", "reserving")
            .where("resource_payload", "=", ingestResourceKey(resource))
            .where(
              sql<boolean>`(worker_fence IS NULL OR worker_fence=${claim.workerFence})`,
            )
            .executeTakeFirst();
          if (
            changed.numUpdatedRows !== 1n ||
            !current() ||
            scope.sessionUntil <= Date.now()
          )
            throw new Error("Ingest activation changed");
        });
      if (!current()) throw new Error("Ingest activation expired");
      const response = await this.#request(
        `${slot.worker_origin}/internal/activate`,
        {
          method: "POST",
          redirect: "error",
          cache: "no-store",
          headers: {
            Authorization: `Bearer ${deriveIngestWorkerCredential(this.#secret, resource)}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            reservationId: reservation.id,
            workerFence: claim.workerFence,
          }),
          signal: AbortSignal.timeout(
            Math.max(1, Math.min(5000, deadline - Date.now())),
          ),
        },
      );
      if (response.status !== 200 || !current())
        throw new Error("Ingest activation unavailable");
      const reader = response.body?.getReader();
      if (reader === undefined)
        throw new Error("Ingest activation response unavailable");
      const bytes = new Uint8Array(4096);
      let length = 0;
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        void reader.cancel().catch(() => {});
      }, 5000);
      let receipt: IngestActivationReceipt;
      try {
        while (true) {
          const part = await reader.read();
          if (timedOut || !current())
            throw new Error("Ingest activation response expired");
          if (part.done) break;
          if (part.value.byteLength > bytes.byteLength - length)
            throw new Error("Ingest activation response exceeds limit");
          bytes.set(part.value, length);
          length += part.value.byteLength;
        }
        receipt = IngestActivationReceipt.assert(
          JSON.parse(
            new TextDecoder("utf-8", { fatal: true }).decode(
              bytes.subarray(0, length),
            ),
          ),
        );
      } finally {
        clearTimeout(timer);
        void reader.cancel().catch(() => {});
        reader.releaseLock();
      }
      if (
        !current() ||
        receipt.reservationId !== reservation.id ||
        receipt.tenantId !== reservation.tenant_id ||
        receipt.workerFence !== claim.workerFence ||
        receipt.reservationUntil !== reservation.expires_at ||
        ingestResourceKey(receipt.resource) !== reservation.resource_payload
      )
        throw new Error("Ingest activation receipt mismatch");
      const fenced = { ...reservation, worker_fence: claim.workerFence };
      if (!(await this.#pinnedContextFence(fenced, owner)) || !current())
        throw new Error("Ingest activation fence changed");
      await this.#db
        .transaction()
        .execute(async (trx: wr<Transaction<ControlSchema>>) => {
          const scope = await this.#activeScope(trx, reservation.id);
          if (
            scope.kind !== "authorized" ||
            !current() ||
            !(await this.#sameSlot(trx, slot, "reserving")) ||
            !(await this.#sameOwner(trx, reservation.tenant_id, owner))
          )
            throw new Error("Ingest activation authority changed");
          const changed = await trx
            .updateTable("ingest_reservations")
            .set({
              state: "active",
              activation_receipt: JSON.stringify(receipt),
            })
            .where("id", "=", reservation.id)
            .where("state", "=", "reserving")
            .where("resource_payload", "=", reservation.resource_payload)
            .where("worker_fence", "=", claim.workerFence)
            .executeTakeFirst();
          if (changed.numUpdatedRows !== 1n)
            throw new Error("Ingest activation reservation changed");
          const moved = await trx
            .updateTable("ingest_worker_slots")
            .set({ state: "active" })
            .where("id", "=", slot.id)
            .where("state", "=", "reserving")
            .where("resource_generation", "=", resource.resourceGeneration)
            .where("credential_digest", "=", slot.credential_digest)
            .executeTakeFirst();
          if (
            moved.numUpdatedRows !== 1n ||
            !current() ||
            scope.sessionUntil <= Date.now()
          )
            throw new Error("Ingest activation resource changed");
        });
    } finally {
      owner.operations.delete(pin.promise);
      pin.resolve();
    }
  }

  async #contextTask<T extends ContextOperationResult>(
    work: r<(timing: wr<ContextTiming>) => Promise<T>>,
  ): Promise<T | { kind: "reservation_unavailable" }> {
    if (this.#closed) throw new Error("Ingest context service closed");
    const started = performance.now();
    const timing = {
      deadline: started + MAX_CONTEXT_CALL_MS,
      measuredAt: started,
    };
    const drain = Promise.withResolvers<void>();
    this.#contextTasks.add(drain.promise);
    try {
      const result = await work(timing);
      if (this.#closed || performance.now() >= timing.deadline)
        return { kind: "reservation_unavailable" };
      if ("remainingMs" in result) {
        result.remainingMs = Math.floor(
          result.remainingMs - (performance.now() - timing.measuredAt),
        );
        if (result.remainingMs <= 0) return { kind: "reservation_unavailable" };
      }
      return result;
    } finally {
      this.#contextTasks.delete(drain.promise);
      drain.resolve();
    }
  }

  async #withContextOwner<T>(
    reservation: r<Reservation>,
    timing: r<ContextTiming>,
    work: r<
      (owner: wr<OwnerDatabase>, current: r<() => boolean>) => Promise<T>
    >,
  ): Promise<T | { kind: "reservation_unavailable" }> {
    const owner = this.#owners.get(reservation.id);
    if (
      owner === undefined ||
      owner.retiring ||
      this.#closed ||
      owner.operations.size >= 64
    )
      return { kind: "reservation_unavailable" };
    const pin = Promise.withResolvers<void>();
    owner.operations.add(pin.promise);
    const current = (): boolean =>
      !this.#closed &&
      !owner.retiring &&
      this.#owners.get(reservation.id) === owner &&
      performance.now() < timing.deadline;
    try {
      if (!(await this.#pinnedContextFence(reservation, owner)) || !current())
        return { kind: "reservation_unavailable" };
      const result = await work(owner, current);
      if (
        !current() ||
        !(await this.#pinnedContextFence(reservation, owner)) ||
        !current()
      )
        return { kind: "reservation_unavailable" };
      return result;
    } finally {
      owner.operations.delete(pin.promise);
      pin.resolve();
    }
  }

  async #pinnedContextFence(
    reservation: r<Reservation>,
    owner: r<OwnerDatabase>,
  ): Promise<boolean> {
    if (
      reservation.worker_fence === null ||
      this.#closed ||
      owner.retiring ||
      this.#owners.get(reservation.id) !== owner
    )
      return false;
    const valid = await owner.writer.checkIngestFence({
      reservationId: reservation.id,
      tenantId: reservation.tenant_id,
      databaseName: owner.name,
      resourcePayload: reservation.resource_payload,
      workerFence: reservation.worker_fence,
    });
    return (
      valid &&
      !this.#closed &&
      !owner.retiring &&
      this.#owners.get(reservation.id) === owner
    );
  }

  async #ticketCounts(
    trx: wr<Transaction<ControlSchema>>,
    reservationId: string,
    now: number,
  ): Promise<{
    outstanding: number;
    liveSockets: number;
    contextTotal: number;
  }> {
    const time = new Date(now).toISOString();
    const upload = await trx
      .selectFrom("ingest_tickets")
      .select([
        sql<number>`coalesce(sum(case when consumed_at is null and expires_at > ${time} then 1 else 0 end),0)`.as(
          "outstanding",
        ),
        sql<number>`coalesce(sum(case when socket_expires_at > ${time} then 1 else 0 end),0)`.as(
          "liveSockets",
        ),
      ])
      .where("reservation_id", "=", reservationId)
      .executeTakeFirstOrThrow();
    const context = await trx
      .selectFrom("ingest_context_tickets")
      .select([
        sql<number>`coalesce(sum(case when consumed_at is null and expires_at > ${time} then 1 else 0 end),0)`.as(
          "outstanding",
        ),
        sql<number>`coalesce(sum(case when closed_at is null and socket_expires_at > ${time} then 1 else 0 end),0)`.as(
          "liveSockets",
        ),
        sql<number>`count(*)`.as("total"),
      ])
      .where("reservation_id", "=", reservationId)
      .executeTakeFirstOrThrow();
    return {
      outstanding: upload.outstanding + context.outstanding,
      liveSockets: upload.liveSockets + context.liveSockets,
      contextTotal: context.total,
    };
  }

  async #contextGrant(
    trx: wr<Transaction<ControlSchema>>,
    slot: r<Slot>,
    reservation: r<Reservation>,
    owner: r<OwnerDatabase>,
    grantId: string,
    socketId: string,
    timing: wr<ContextTiming>,
  ): Promise<
    | { kind: "authorized"; authority: ContextSocketAuthority; until: number }
    | IngestDenial
  > {
    const ticket = await trx
      .selectFrom("ingest_context_tickets")
      .selectAll()
      .where("id", "=", grantId)
      .where("socket_id", "=", socketId)
      .where("reservation_id", "=", reservation.id)
      .executeTakeFirst();
    const actual = await trx
      .selectFrom("ingest_reservations")
      .selectAll()
      .where("id", "=", reservation.id)
      .executeTakeFirst();
    if (
      ticket === undefined ||
      ticket.closed_at !== null ||
      ticket.socket_expires_at === null ||
      actual?.state !== "active" ||
      actual.worker_fence !== reservation.worker_fence ||
      actual.resource_payload !== reservation.resource_payload ||
      actual.slot_id !== slot.id ||
      ticket.resource_payload !== actual.resource_payload ||
      ticket.worker_fence !== actual.worker_fence ||
      !(await this.#sameSlot(trx, slot, "active")) ||
      !(await this.#sameOwner(trx, actual.tenant_id, owner))
    )
      return { kind: "reservation_unavailable" };
    const scope = IngestScope.assert(JSON.parse(ticket.scope_payload));
    if (
      ticket.actor_id !== actual.tenant_id ||
      scope.actorId !== actual.tenant_id
    )
      return { kind: "not_authorized" };
    const auth = await this.#scope(
      trx,
      scope.actorId,
      scope.sessionId,
      scopeRequest(scope, ticket.operation_id),
    );
    if (
      auth.kind !== "authorized" ||
      JSON.stringify(auth.scope) !== ticket.scope_payload
    )
      return { kind: "not_authorized" };
    const until = Math.min(
      canonicalMilliseconds(ticket.socket_expires_at),
      canonicalMilliseconds(actual.expires_at),
      auth.sessionUntil,
    );
    timing.measuredAt = performance.now();
    const remainingMs = Math.floor(until - Date.now());
    if (
      !Number.isFinite(remainingMs) ||
      remainingMs <= 0 ||
      this.#closed ||
      owner.retiring
    )
      return { kind: "reservation_unavailable" };
    return {
      kind: "authorized",
      until,
      authority: ContextSocketAuthority.assert({
        kind: "context_authorized",
        remainingMs,
        grant: {
          purpose: "context_read",
          scope: auth.scope,
          resource: slotResource(slot),
          reservationId: actual.id,
          reservationUntil: actual.expires_at,
          workerFence: actual.worker_fence,
          grantId,
          socketId,
          socketUntil: ticket.socket_expires_at,
        },
      }),
    };
  }

  async #contextWorker<T>(
    credential: string,
    grantId: string,
    socketId: string,
    timing: wr<ContextTiming>,
    work: r<
      (
        trx: wr<Transaction<ControlSchema>>,
        authority: r<ContextSocketAuthority>,
        current: r<() => boolean>,
        until: number,
      ) => Promise<T>
    >,
  ): Promise<T | IngestDenial> {
    const slot = await this.#authenticatedSlot(credential);
    if (slot === null || slot.state !== "active")
      return { kind: "reservation_unavailable" };
    const reservation = await this.#db
      .selectFrom("ingest_context_tickets as ticket")
      .innerJoin(
        "ingest_reservations as reservation",
        "reservation.id",
        "ticket.reservation_id",
      )
      .selectAll("reservation")
      .where("ticket.id", "=", grantId)
      .where("ticket.socket_id", "=", socketId)
      .where("reservation.slot_id", "=", slot.id)
      .executeTakeFirst();
    if (reservation === undefined) return { kind: "not_authorized" };
    return this.#withContextOwner(
      reservation,
      timing,
      async (owner: wr<OwnerDatabase>, current: r<() => boolean>) =>
        this.#db
          .transaction()
          .execute(async (trx: wr<Transaction<ControlSchema>>) => {
            const authority = await this.#contextGrant(
              trx,
              slot,
              reservation,
              owner,
              grantId,
              socketId,
              timing,
            );
            if (authority.kind !== "authorized") return authority;
            if (!current()) return { kind: "reservation_unavailable" } as const;
            const result = await work(
              trx,
              authority.authority,
              current,
              authority.until,
            );
            if (!current())
              throw new Error("Ingest context authority expired before commit");
            return result;
          }),
    );
  }

  issueContextTicket(
    actorId: string,
    authenticatedSessionId: string,
    proposed: r<IssueContextTicket>,
  ): Promise<IssueContextTicketResult | { kind: "unauthorized" }> {
    const actor = OpaqueId.assert(actorId);
    const sessionId = OpaqueId.assert(authenticatedSessionId);
    const parsed = IssueContextTicket.assert(proposed);
    const { reservationId, purpose: _purpose, ...rest } = parsed;
    const input = { ...rest, chat: { ...rest.chat } };
    return this.#contextTask(async (timing: wr<ContextTiming>) => {
      const reservation = await this.#db
        .selectFrom("ingest_reservations")
        .selectAll()
        .where("id", "=", reservationId)
        .where("tenant_id", "=", actor)
        .executeTakeFirst();
      if (reservation === undefined)
        return { kind: "reservation_unavailable" } as const;
      return this.#withContextOwner(
        reservation,
        timing,
        async (owner: wr<OwnerDatabase>, current: r<() => boolean>) =>
          this.#db
            .transaction()
            .execute(
              async (
                trx: wr<Transaction<ControlSchema>>,
              ): Promise<
                IssueContextTicketResult | { kind: "unauthorized" }
              > => {
                const auth = await this.#scope(trx, actor, sessionId, input);
                if (auth.kind !== "authorized") return auth;
                const actual = await trx
                  .selectFrom("ingest_reservations")
                  .selectAll()
                  .where("id", "=", reservation.id)
                  .executeTakeFirst();
                if (
                  actual?.state !== "active" ||
                  actual.worker_fence === null ||
                  actual.worker_fence !== reservation.worker_fence ||
                  actual.resource_payload !== reservation.resource_payload ||
                  !(await this.#sameOwner(trx, actor, owner))
                )
                  return { kind: "reservation_unavailable" };
                const request = await trx
                  .selectFrom("ingest_reservation_requests")
                  .selectAll()
                  .where("actor_id", "=", actor)
                  .where("operation_id", "=", input.operationId)
                  .executeTakeFirst();
                if (
                  request?.reservation_id !== reservation.id ||
                  request.scope_payload !== JSON.stringify(auth.scope)
                )
                  return { kind: "operation_conflict" };
                const slot = await trx
                  .selectFrom("ingest_worker_slots")
                  .selectAll()
                  .where("id", "=", actual.slot_id)
                  .where("state", "=", "active")
                  .executeTakeFirst();
                if (
                  slot === undefined ||
                  ingestResourceKey(slotResource(slot)) !==
                    actual.resource_payload
                )
                  return { kind: "reservation_unavailable" };
                const workerURL = `${this.#workerURL(slot)}/context`;
                if (
                  new URL(workerURL).pathname.length > 256 ||
                  workerURL.length > 512
                )
                  return { kind: "reservation_unavailable" };
                const now = Date.now();
                const until = Math.min(
                  now + 30_000,
                  canonicalMilliseconds(actual.expires_at),
                  auth.sessionUntil,
                );
                if (!Number.isFinite(until) || until <= now || !current())
                  return { kind: "reservation_unavailable" };
                const counts = await this.#ticketCounts(trx, actual.id, now);
                const usage = await trx
                  .selectFrom("ingest_context_usage")
                  .select("reservation_id")
                  .where("reservation_id", "=", actual.id)
                  .executeTakeFirst();
                if (counts.outstanding >= 8 || counts.contextTotal >= 8)
                  return { kind: "attempts_exhausted" };
                const rows = usage === undefined ? 2 : 1;
                const metadata = await trx
                  .updateTable("ingest_reservations")
                  .set({
                    metadata_count: sql<number>`metadata_count + ${rows}`,
                  })
                  .where("id", "=", actual.id)
                  .where("metadata_count", "<=", 128 - rows)
                  .executeTakeFirst();
                if (metadata.numUpdatedRows !== 1n)
                  return { kind: "attempts_exhausted" };
                if (usage === undefined)
                  await trx
                    .insertInto("ingest_context_usage")
                    .values({ reservation_id: actual.id })
                    .execute();
                const ticket = randomBytes(32).toString("hex");
                const grantId = crypto.randomUUID();
                const ticketUntil = new Date(until).toISOString();
                await trx
                  .insertInto("ingest_context_tickets")
                  .values({
                    id: grantId,
                    reservation_id: actual.id,
                    actor_id: actor,
                    operation_id: input.operationId,
                    scope_payload: JSON.stringify(auth.scope),
                    resource_payload: actual.resource_payload,
                    worker_fence: actual.worker_fence,
                    ticket_digest: ingestWorkerCredentialDigest(ticket),
                    issued_at: new Date(now).toISOString(),
                    expires_at: ticketUntil,
                    socket_id: null,
                    socket_expires_at: null,
                    consumed_at: null,
                    closed_at: null,
                  })
                  .execute();
                timing.measuredAt = performance.now();
                const remainingMs = Math.floor(until - Date.now());
                if (remainingMs <= 0 || !current())
                  throw new Error(
                    "Ingest context ticket expired before commit",
                  );
                return {
                  kind: "ticket",
                  purpose: "context_read",
                  grantId,
                  ticket,
                  ticketUntil,
                  remainingMs,
                  scope: auth.scope,
                  resource: slotResource(slot),
                  reservationId: actual.id,
                  reservationUntil: actual.expires_at,
                  workerFence: actual.worker_fence,
                  workerURL,
                };
              },
            ),
      );
    });
  }

  redeemContextTicket(
    credential: string,
    ticket: string,
  ): Promise<ContextSocketAuthority | IngestDenial> {
    return this.#contextTask(async (timing: wr<ContextTiming>) => {
      if (!/^[0-9a-f]{64}$/.test(ticket)) return { kind: "not_authorized" };
      const digest = ingestWorkerCredentialDigest(ticket);
      const slot = await this.#authenticatedSlot(credential);
      if (slot === null || slot.state !== "active")
        return { kind: "reservation_unavailable" };
      const reservation = await this.#db
        .selectFrom("ingest_context_tickets as ticket")
        .innerJoin(
          "ingest_reservations as reservation",
          "reservation.id",
          "ticket.reservation_id",
        )
        .selectAll("reservation")
        .where("ticket.ticket_digest", "=", digest)
        .where("reservation.slot_id", "=", slot.id)
        .executeTakeFirst();
      if (reservation === undefined) return { kind: "not_authorized" };
      return this.#withContextOwner(
        reservation,
        timing,
        async (owner: wr<OwnerDatabase>, current: r<() => boolean>) =>
          this.#db
            .transaction()
            .execute(async (trx: wr<Transaction<ControlSchema>>) => {
              const captured = await trx
                .selectFrom("ingest_context_tickets")
                .selectAll()
                .where("ticket_digest", "=", digest)
                .where("reservation_id", "=", reservation.id)
                .executeTakeFirst();
              const actual = await trx
                .selectFrom("ingest_reservations")
                .selectAll()
                .where("id", "=", reservation.id)
                .executeTakeFirst();
              if (
                captured === undefined ||
                captured.consumed_at !== null ||
                actual?.state !== "active" ||
                actual.worker_fence !== captured.worker_fence ||
                actual.worker_fence !== reservation.worker_fence ||
                actual.resource_payload !== captured.resource_payload ||
                actual.resource_payload !==
                  ingestResourceKey(slotResource(slot)) ||
                !(await this.#sameSlot(trx, slot, "active")) ||
                !(await this.#sameOwner(trx, actual.tenant_id, owner))
              )
                return { kind: "not_authorized" } as const;
              const scope = IngestScope.assert(
                JSON.parse(captured.scope_payload),
              );
              if (
                captured.actor_id !== actual.tenant_id ||
                scope.actorId !== actual.tenant_id
              )
                return { kind: "not_authorized" } as const;
              const auth = await this.#scope(
                trx,
                scope.actorId,
                scope.sessionId,
                scopeRequest(scope, captured.operation_id),
              );
              if (
                auth.kind !== "authorized" ||
                JSON.stringify(auth.scope) !== captured.scope_payload
              )
                return { kind: "not_authorized" } as const;
              const now = Date.now();
              const until = Math.min(
                now + 30_000,
                canonicalMilliseconds(actual.expires_at),
                auth.sessionUntil,
              );
              if (
                canonicalMilliseconds(captured.expires_at) <= now ||
                !Number.isFinite(until) ||
                until <= now ||
                !current()
              )
                return { kind: "not_authorized" } as const;
              if (
                (await this.#ticketCounts(trx, actual.id, now)).liveSockets >= 4
              )
                return { kind: "attempts_exhausted" } as const;
              const socketId = crypto.randomUUID();
              const changed = await trx
                .updateTable("ingest_context_tickets")
                .set({
                  socket_id: socketId,
                  socket_expires_at: new Date(until).toISOString(),
                  consumed_at: new Date(now).toISOString(),
                })
                .where("id", "=", captured.id)
                .where("consumed_at", "is", null)
                .executeTakeFirst();
              if (
                changed.numUpdatedRows !== 1n ||
                !current() ||
                Date.now() >= until
              )
                throw new Error("Ingest context redemption changed");
              const authority = await this.#contextGrant(
                trx,
                slot,
                actual,
                owner,
                captured.id,
                socketId,
                timing,
              );
              if (authority.kind !== "authorized" || !current())
                throw new Error("Ingest context redemption authority changed");
              return authority.authority;
            }),
      );
    });
  }

  authorizeContextSocket(
    credential: string,
    grantId: string,
    socketId: string,
  ): Promise<ContextSocketAuthority | IngestDenial> {
    return this.#contextTask((timing: wr<ContextTiming>) =>
      this.#contextWorker(
        credential,
        grantId,
        socketId,
        timing,
        async (
          _trx: wr<Transaction<ControlSchema>>,
          authority: r<ContextSocketAuthority>,
        ) => ({ ...authority }),
      ),
    );
  }

  authorizeContextCall(
    credential: string,
    grantId: string,
    socketId: string,
    callId: string,
    requestEnvelopeBytes: number,
  ): Promise<ContextCallAuthorization | IngestDenial> {
    const input = {
      ...AuthorizeContextCall.assert({
        grantId,
        socketId,
        callId,
        requestEnvelopeBytes,
      }),
    };
    return this.#contextTask((timing: wr<ContextTiming>) =>
      this.#contextWorker(
        credential,
        input.grantId,
        input.socketId,
        timing,
        async (
          trx: wr<Transaction<ControlSchema>>,
          authority: r<ContextSocketAuthority>,
          current: r<() => boolean>,
          until: number,
        ) => {
          const reservationId = authority.grant.reservationId;
          const now = Date.now();
          const time = new Date(now).toISOString();
          const expiry = new Date(
            Math.min(
              now +
                Math.max(0, Math.floor(timing.deadline - performance.now())),
              until,
            ),
          ).toISOString();
          const prior = await trx
            .selectFrom("ingest_context_calls")
            .select("call_id")
            .where("call_id", "=", input.callId)
            .executeTakeFirst();
          if (prior !== undefined)
            return { kind: "operation_conflict" } as const;
          await trx
            .updateTable("ingest_context_calls")
            .set({ state: "expired", terminal_at: time })
            .where("reservation_id", "=", reservationId)
            .where("state", "=", "authorized")
            .where("expires_at", "<=", time)
            .execute();
          const active = await trx
            .selectFrom("ingest_context_calls")
            .select("call_id")
            .where("reservation_id", "=", reservationId)
            .where("state", "=", "authorized")
            .executeTakeFirst();
          const usage = await trx
            .selectFrom("ingest_context_usage")
            .selectAll()
            .where("reservation_id", "=", reservationId)
            .executeTakeFirst();
          if (active !== undefined)
            return { kind: "operation_conflict" } as const;
          if (
            usage === undefined ||
            usage.call_count >= MAX_CONTEXT_CALLS ||
            !(await this.#consumeMetadata(
              trx,
              reservationId,
              "ingest_context_calls",
              MAX_CONTEXT_CALLS,
            ))
          )
            return { kind: "attempts_exhausted" } as const;
          const ordinal = usage.call_count + 1;
          const debit = await trx
            .updateTable("ingest_context_usage")
            .set({
              call_count: ordinal,
              reserved_bytes: ordinal * CONTEXT_CALL_RESERVED_BYTES,
              reserved_ms: ordinal * MAX_CONTEXT_CALL_MS,
            })
            .where("reservation_id", "=", reservationId)
            .where("call_count", "=", usage.call_count)
            .executeTakeFirst();
          if (debit.numUpdatedRows !== 1n)
            throw new Error("Ingest context debit changed");
          await trx
            .insertInto("ingest_context_calls")
            .values({
              call_id: input.callId,
              ticket_id: input.grantId,
              reservation_id: reservationId,
              ordinal,
              request_bytes: input.requestEnvelopeBytes,
              response_bytes: MAX_CONTEXT_RESULT_BYTES,
              reserved_ms: MAX_CONTEXT_CALL_MS,
              authorized_at: time,
              expires_at: expiry,
              state: "authorized",
              terminal_at: null,
            })
            .execute();
          timing.measuredAt = performance.now();
          const remainingMs = Math.floor(
            canonicalMilliseconds(expiry) - Date.now(),
          );
          if (remainingMs <= 0 || !current())
            throw new Error("Ingest context call expired before commit");
          return ContextCallAuthorization.assert({
            kind: "context_call_authorized",
            grantId: input.grantId,
            socketId: input.socketId,
            callId: input.callId,
            grant: authority.grant,
            ordinal,
            authorizedAt: time,
            expiresAt: expiry,
            remainingMs,
          });
        },
      ),
    );
  }

  checkContextCall(
    actorId: string,
    authenticatedSessionId: string,
    proposed: r<ContextCallIdentity>,
  ): Promise<ContextCallAuthorization | IngestDenial> {
    const actor = OpaqueId.assert(actorId);
    const sessionId = OpaqueId.assert(authenticatedSessionId);
    const input = { ...ContextCallIdentity.assert(proposed) };
    return this.#contextTask(async (timing: wr<ContextTiming>) => {
      const reservation = await this.#db
        .selectFrom("ingest_context_tickets as ticket")
        .innerJoin(
          "ingest_reservations as reservation",
          "reservation.id",
          "ticket.reservation_id",
        )
        .selectAll("reservation")
        .select(["ticket.actor_id", "ticket.scope_payload"])
        .where("ticket.id", "=", input.grantId)
        .where("ticket.socket_id", "=", input.socketId)
        .executeTakeFirst();
      if (
        reservation === undefined ||
        reservation.actor_id !== actor ||
        IngestScope.assert(JSON.parse(reservation.scope_payload)).sessionId !==
          sessionId
      )
        return { kind: "not_authorized" };
      const slot = await this.#db
        .selectFrom("ingest_worker_slots")
        .selectAll()
        .where("id", "=", reservation.slot_id)
        .executeTakeFirst();
      if (slot === undefined) return { kind: "reservation_unavailable" };
      return this.#withContextOwner(
        reservation,
        timing,
        async (owner: wr<OwnerDatabase>, current: r<() => boolean>) =>
          this.#db
            .transaction()
            .execute(async (trx: wr<Transaction<ControlSchema>>) => {
              const authority = await this.#contextGrant(
                trx,
                slot,
                reservation,
                owner,
                input.grantId,
                input.socketId,
                timing,
              );
              if (authority.kind !== "authorized") return authority;
              const call = await trx
                .selectFrom("ingest_context_calls")
                .selectAll()
                .where("call_id", "=", input.callId)
                .where("ticket_id", "=", input.grantId)
                .where("reservation_id", "=", reservation.id)
                .where("ordinal", "=", input.ordinal)
                .where("state", "=", "authorized")
                .executeTakeFirst();
              timing.measuredAt = performance.now();
              const remainingMs = Math.floor(
                Math.min(
                  call === undefined
                    ? NaN
                    : canonicalMilliseconds(call.expires_at),
                  authority.until,
                ) - Date.now(),
              );
              if (
                call === undefined ||
                !Number.isFinite(remainingMs) ||
                remainingMs <= 0 ||
                !current()
              )
                return { kind: "not_authorized" } as const;
              return ContextCallAuthorization.assert({
                kind: "context_call_authorized",
                ...input,
                grant: authority.authority.grant,
                authorizedAt: call.authorized_at,
                expiresAt: call.expires_at,
                remainingMs,
              });
            }),
      );
    });
  }

  recheckContextCall(
    credential: string,
    grantId: string,
    socketId: string,
    callId: string,
    ordinal: number,
  ): Promise<ContextCallSettlement | IngestDenial> {
    const input = {
      ...ContextCallIdentity.assert({ grantId, socketId, callId, ordinal }),
    };
    return this.#contextTask((timing: wr<ContextTiming>) =>
      this.#contextWorker(
        credential,
        input.grantId,
        input.socketId,
        timing,
        async (
          trx: wr<Transaction<ControlSchema>>,
          authority: r<ContextSocketAuthority>,
          current: r<() => boolean>,
          until: number,
        ) => {
          const now = Date.now();
          const call = await trx
            .selectFrom("ingest_context_calls")
            .selectAll()
            .where("call_id", "=", input.callId)
            .where("ticket_id", "=", input.grantId)
            .where("reservation_id", "=", authority.grant.reservationId)
            .where("ordinal", "=", input.ordinal)
            .where("state", "=", "authorized")
            .executeTakeFirst();
          timing.measuredAt = performance.now();
          const remainingMs = Math.floor(
            Math.min(
              call === undefined ? NaN : canonicalMilliseconds(call.expires_at),
              until,
            ) - Date.now(),
          );
          if (
            call === undefined ||
            !Number.isFinite(remainingMs) ||
            remainingMs <= 0 ||
            !current()
          )
            return { kind: "not_authorized" } as const;
          const changed = await trx
            .updateTable("ingest_context_calls")
            .set({ state: "settled", terminal_at: new Date(now).toISOString() })
            .where("call_id", "=", input.callId)
            .where("ticket_id", "=", input.grantId)
            .where("reservation_id", "=", authority.grant.reservationId)
            .where("ordinal", "=", input.ordinal)
            .where("state", "=", "authorized")
            .where("expires_at", ">", new Date(Date.now()).toISOString())
            .executeTakeFirst();
          if (changed.numUpdatedRows !== 1n || !current())
            throw new Error("Ingest context settlement changed");
          timing.measuredAt = performance.now();
          return ContextCallSettlement.assert({
            kind: "context_settled",
            ...input,
            grant: authority.grant,
            remainingMs: Math.min(
              remainingMs,
              Math.floor(canonicalMilliseconds(call.expires_at) - Date.now()),
            ),
          });
        },
      ),
    );
  }

  closeContext(
    credential: string,
    proposed: r<CloseContext>,
  ): Promise<ContextClosed | IngestDenial> {
    const input = { ...CloseContext.assert(proposed) };
    return this.#contextTask((timing: wr<ContextTiming>) =>
      this.#contextWorker(
        credential,
        input.grantId,
        input.socketId,
        timing,
        async (
          trx: wr<Transaction<ControlSchema>>,
          authority: r<ContextSocketAuthority>,
        ) => {
          const now = new Date().toISOString();
          if (input.kind === "cancel_call") {
            const changed = await trx
              .updateTable("ingest_context_calls")
              .set({ state: "cancelled", terminal_at: now })
              .where("call_id", "=", input.callId)
              .where("ticket_id", "=", input.grantId)
              .where("reservation_id", "=", authority.grant.reservationId)
              .where("ordinal", "=", input.ordinal)
              .where("state", "=", "authorized")
              .where("expires_at", ">", now)
              .executeTakeFirst();
            return changed.numUpdatedRows === 1n
              ? ContextClosed.assert({
                  ...input,
                  kind: "context_call_cancelled",
                })
              : ({ kind: "not_authorized" } as const);
          }
          const changed = await trx
            .updateTable("ingest_context_tickets")
            .set({ closed_at: now })
            .where("id", "=", input.grantId)
            .where("socket_id", "=", input.socketId)
            .where("closed_at", "is", null)
            .executeTakeFirst();
          if (changed.numUpdatedRows !== 1n)
            return { kind: "not_authorized" } as const;
          await trx
            .updateTable("ingest_context_calls")
            .set({ state: "expired", terminal_at: now })
            .where("ticket_id", "=", input.grantId)
            .where("reservation_id", "=", authority.grant.reservationId)
            .where("state", "=", "authorized")
            .where("expires_at", "<=", now)
            .execute();
          await trx
            .updateTable("ingest_context_calls")
            .set({ state: "cancelled", terminal_at: now })
            .where("ticket_id", "=", input.grantId)
            .where("reservation_id", "=", authority.grant.reservationId)
            .where("state", "=", "authorized")
            .where("expires_at", ">", now)
            .execute();
          return ContextClosed.assert({ ...input, kind: "context_closed" });
        },
      ),
    );
  }

  async issueTicket(
    actorId: string,
    authenticatedSessionId: string,
    proposed: r<IssueIngestTicket>,
  ): Promise<IssueIngestTicketResult | { kind: "unauthorized" }> {
    if (this.#closed) return { kind: "reservation_unavailable" };
    const controlPin = Promise.withResolvers<void>();
    this.#controlOperations.add(controlPin.promise);
    try {
      const actor = OpaqueId.assert(actorId);
      const sessionId = OpaqueId.assert(authenticatedSessionId);
      const parsed = IssueIngestTicket.assert(proposed);
      const { reservationId, ...rest } = parsed;
      const input = { ...rest, chat: { ...rest.chat } };
      const owned = await this.#db
        .selectFrom("ingest_reservations")
        .selectAll()
        .where("id", "=", reservationId)
        .where("tenant_id", "=", actor)
        .executeTakeFirst();
      if (owned === undefined || !(await this.#currentFence(owned)))
        return { kind: "reservation_unavailable" };
      return this.#db
        .transaction()
        .execute(async (trx: wr<Transaction<ControlSchema>>) => {
          const auth = await this.#scope(trx, actor, sessionId, input);
          if (auth.kind !== "authorized") return auth;
          const reservation = await trx
            .selectFrom("ingest_reservations")
            .selectAll()
            .where("id", "=", reservationId)
            .where("tenant_id", "=", actor)
            .executeTakeFirst();
          if (
            this.#closed ||
            reservation?.state !== "active" ||
            reservation.worker_fence === null ||
            reservation.worker_fence !== owned.worker_fence ||
            !(await this.#sameOwner(
              trx,
              actor,
              this.#owners.get(reservationId),
            ))
          )
            return { kind: "reservation_unavailable" };
          const request = await trx
            .selectFrom("ingest_reservation_requests")
            .selectAll()
            .where("actor_id", "=", actor)
            .where("operation_id", "=", input.operationId)
            .executeTakeFirst();
          if (
            request?.reservation_id !== reservation.id ||
            request.scope_payload !== JSON.stringify(auth.scope)
          )
            return { kind: "operation_conflict" };
          const slot = await trx
            .selectFrom("ingest_worker_slots")
            .selectAll()
            .where("id", "=", reservation.slot_id)
            .where("state", "=", "active")
            .executeTakeFirst();
          if (
            slot === undefined ||
            ingestResourceKey(slotResource(slot)) !==
              reservation.resource_payload
          )
            return { kind: "reservation_unavailable" };
          const workerURL = this.#workerURL(slot);
          const now = Date.now();
          const until = Math.min(
            now + 60_000,
            canonicalMilliseconds(reservation.expires_at),
            auth.sessionUntil,
          );
          if (!Number.isFinite(until) || until <= now)
            return { kind: "reservation_unavailable" };
          const counts = await this.#ticketCounts(trx, reservation.id, now);
          if (
            counts.outstanding >= 8 ||
            !(await this.#consumeMetadata(
              trx,
              reservation.id,
              "ingest_tickets",
              64,
            ))
          )
            return { kind: "attempts_exhausted" };
          const ticket = randomBytes(32).toString("hex");
          const grantId = crypto.randomUUID();
          const ticketUntil = new Date(until).toISOString();
          await trx
            .insertInto("ingest_tickets")
            .values({
              id: grantId,
              reservation_id: reservation.id,
              actor_id: actor,
              operation_id: input.operationId,
              scope_payload: JSON.stringify(auth.scope),
              ticket_digest: ingestWorkerCredentialDigest(ticket),
              issued_at: new Date(now).toISOString(),
              expires_at: ticketUntil,
              socket_id: null,
              socket_expires_at: null,
              consumed_at: null,
            })
            .execute();
          if (Date.now() >= until || this.#closed)
            throw new Error("Ingest ticket expired before commit");
          return {
            kind: "ticket",
            grantId,
            ticket,
            ticketUntil,
            scope: auth.scope,
            resource: slotResource(slot),
            reservationId: reservation.id,
            reservationUntil: reservation.expires_at,
            workerFence: reservation.worker_fence,
            workerURL,
          };
        });
    } finally {
      this.#controlOperations.delete(controlPin.promise);
      controlPin.resolve();
    }
  }

  async redeemTicket(
    credential: string,
    suppliedTicket: string,
  ): Promise<IngestSocketGrant | IngestDenial> {
    if (this.#closed) return { kind: "reservation_unavailable" };
    const controlPin = Promise.withResolvers<void>();
    this.#controlOperations.add(controlPin.promise);
    try {
      if (
        suppliedTicket.length !== 64 ||
        !/^[0-9a-f]{64}$/.test(suppliedTicket)
      )
        return { kind: "not_authorized" };
      const digest = ingestWorkerCredentialDigest(suppliedTicket);
      const slot = await this.#authenticatedSlot(credential);
      if (slot === null || slot.state !== "active")
        return { kind: "reservation_unavailable" };
      const owned = await this.#db
        .selectFrom("ingest_tickets as ticket")
        .innerJoin(
          "ingest_reservations as reservation",
          "reservation.id",
          "ticket.reservation_id",
        )
        .selectAll("reservation")
        .where("ticket.ticket_digest", "=", digest)
        .where("reservation.slot_id", "=", slot.id)
        .executeTakeFirst();
      if (owned === undefined || !(await this.#currentFence(owned)))
        return { kind: "reservation_unavailable" };
      return this.#db
        .transaction()
        .execute(async (trx: wr<Transaction<ControlSchema>>) => {
          const ticket = await trx
            .selectFrom("ingest_tickets")
            .selectAll()
            .where("ticket_digest", "=", digest)
            .where("reservation_id", "=", owned.id)
            .executeTakeFirst();
          const reservation = await trx
            .selectFrom("ingest_reservations")
            .selectAll()
            .where("id", "=", owned.id)
            .where("slot_id", "=", slot.id)
            .executeTakeFirst();
          if (
            ticket === undefined ||
            ticket.consumed_at !== null ||
            this.#closed ||
            reservation?.state !== "active" ||
            reservation.worker_fence === null ||
            reservation.worker_fence !== owned.worker_fence ||
            reservation.resource_payload !==
              ingestResourceKey(slotResource(slot)) ||
            !(await this.#sameSlot(trx, slot, "active")) ||
            !(await this.#sameOwner(
              trx,
              reservation.tenant_id,
              this.#owners.get(reservation.id),
            ))
          )
            return { kind: "not_authorized" };
          const scope = IngestScope.assert(JSON.parse(ticket.scope_payload));
          const auth = await this.#scope(
            trx,
            scope.actorId,
            scope.sessionId,
            scopeRequest(scope, ticket.operation_id),
          );
          if (
            auth.kind !== "authorized" ||
            JSON.stringify(auth.scope) !== ticket.scope_payload
          )
            return { kind: "not_authorized" };
          const now = Date.now();
          const ticketDeadline = canonicalMilliseconds(ticket.expires_at);
          const until = Math.min(
            now + 30_000,
            canonicalMilliseconds(reservation.expires_at),
            auth.sessionUntil,
          );
          if (
            !Number.isFinite(ticketDeadline) ||
            ticketDeadline <= now ||
            !Number.isFinite(until) ||
            until <= now
          )
            return { kind: "not_authorized" };
          const counts = await this.#ticketCounts(trx, reservation.id, now);
          if (counts.liveSockets >= 4) return { kind: "attempts_exhausted" };
          const socketId = crypto.randomUUID();
          const socketUntil = new Date(until).toISOString();
          const changed = await trx
            .updateTable("ingest_tickets")
            .set({
              socket_id: socketId,
              socket_expires_at: socketUntil,
              consumed_at: new Date(now).toISOString(),
            })
            .where("id", "=", ticket.id)
            .where("consumed_at", "is", null)
            .executeTakeFirst();
          if (
            changed.numUpdatedRows !== 1n ||
            this.#closed ||
            Date.now() >= until
          )
            throw new Error("Ingest ticket redemption changed");
          return IngestSocketGrant.assert({
            scope: auth.scope,
            resource: slotResource(slot),
            reservationId: reservation.id,
            reservationUntil: reservation.expires_at,
            workerFence: reservation.worker_fence,
            grantId: ticket.id,
            socketId,
            socketUntil,
          });
        });
    } finally {
      this.#controlOperations.delete(controlPin.promise);
      controlPin.resolve();
    }
  }

  async #socketGrant(
    trx: wr<Transaction<ControlSchema>>,
    slot: r<Slot>,
    grantId: string,
    socketId: string,
  ): Promise<
    | { kind: "authorized"; grant: IngestSocketGrant; sessionUntil: number }
    | IngestDenial
  > {
    const ticket = await trx
      .selectFrom("ingest_tickets")
      .selectAll()
      .where("id", "=", grantId)
      .where("socket_id", "=", socketId)
      .executeTakeFirst();
    if (ticket?.socket_expires_at === null || ticket === undefined)
      return { kind: "not_authorized" };
    const reservation = await trx
      .selectFrom("ingest_reservations")
      .selectAll()
      .where("id", "=", ticket.reservation_id)
      .where("slot_id", "=", slot.id)
      .executeTakeFirst();
    if (
      this.#closed ||
      reservation?.state !== "active" ||
      reservation.worker_fence === null ||
      reservation.resource_payload !== ingestResourceKey(slotResource(slot)) ||
      !(await this.#sameSlot(trx, slot, "active")) ||
      !(await this.#sameOwner(
        trx,
        reservation.tenant_id,
        this.#owners.get(reservation.id),
      ))
    )
      return { kind: "reservation_unavailable" };
    const scope = IngestScope.assert(JSON.parse(ticket.scope_payload));
    const auth = await this.#scope(
      trx,
      scope.actorId,
      scope.sessionId,
      scopeRequest(scope, ticket.operation_id),
    );
    if (
      auth.kind !== "authorized" ||
      JSON.stringify(auth.scope) !== ticket.scope_payload
    )
      return { kind: "not_authorized" };
    const now = Date.now();
    const socketUntil = canonicalMilliseconds(ticket.socket_expires_at);
    const reservationUntil = canonicalMilliseconds(reservation.expires_at);
    if (
      !Number.isFinite(socketUntil) ||
      !Number.isFinite(reservationUntil) ||
      socketUntil <= now ||
      reservationUntil <= now
    )
      return { kind: "reservation_unavailable" };
    return {
      kind: "authorized",
      sessionUntil: auth.sessionUntil,
      grant: IngestSocketGrant.assert({
        scope: auth.scope,
        resource: slotResource(slot),
        reservationId: reservation.id,
        reservationUntil: reservation.expires_at,
        workerFence: reservation.worker_fence,
        grantId: ticket.id,
        socketId,
        socketUntil: ticket.socket_expires_at,
      }),
    };
  }

  async authorizeSocket(
    credential: string,
    grantId: string,
    socketId: string,
  ): Promise<IngestSocketGrant | IngestDenial> {
    if (this.#closed) return { kind: "reservation_unavailable" };
    const controlPin = Promise.withResolvers<void>();
    this.#controlOperations.add(controlPin.promise);
    try {
      const slot = await this.#authenticatedSlot(credential);
      if (slot === null || slot.state !== "active")
        return { kind: "reservation_unavailable" };
      const owned = await this.#db
        .selectFrom("ingest_tickets as ticket")
        .innerJoin(
          "ingest_reservations as reservation",
          "reservation.id",
          "ticket.reservation_id",
        )
        .selectAll("reservation")
        .where("ticket.id", "=", grantId)
        .where("ticket.socket_id", "=", socketId)
        .where("reservation.slot_id", "=", slot.id)
        .executeTakeFirst();
      if (owned === undefined || !(await this.#currentFence(owned)))
        return { kind: "reservation_unavailable" };
      return this.#db
        .transaction()
        .execute(async (trx: wr<Transaction<ControlSchema>>) => {
          const result = await this.#socketGrant(trx, slot, grantId, socketId);
          if (result.kind !== "authorized") return result;
          if (result.grant.workerFence !== owned.worker_fence)
            return { kind: "reservation_unavailable" };
          return result.grant;
        });
    } finally {
      this.#controlOperations.delete(controlPin.promise);
      controlPin.resolve();
    }
  }

  async authorizeStage(
    credential: string,
    grantId: string,
    socketId: string,
    proposed: r<StageDeclaration>,
    leaseRemainingMs: number,
  ): Promise<StageAdmission | IngestDenial> {
    if (this.#closed) return { kind: "reservation_unavailable" };
    const controlPin = Promise.withResolvers<void>();
    this.#controlOperations.add(controlPin.promise);
    try {
      const declaration = { ...StageDeclaration.assert(proposed) };
      if (
        !Number.isSafeInteger(leaseRemainingMs) ||
        leaseRemainingMs <= 0 ||
        leaseRemainingMs > 30_000 ||
        BigInt(declaration.windowAfter) > BigInt(declaration.subsetAfter) ||
        BigInt(declaration.subsetAfter) >= BigInt(declaration.subsetThrough) ||
        BigInt(declaration.subsetThrough) > BigInt(declaration.windowThrough)
      )
        return { kind: "invalid_payload" };
      const slot = await this.#authenticatedSlot(credential);
      if (slot === null || slot.state !== "active")
        return { kind: "reservation_unavailable" };
      const owned = await this.#db
        .selectFrom("ingest_tickets as ticket")
        .innerJoin(
          "ingest_reservations as reservation",
          "reservation.id",
          "ticket.reservation_id",
        )
        .selectAll("reservation")
        .where("ticket.id", "=", grantId)
        .where("ticket.socket_id", "=", socketId)
        .where("reservation.slot_id", "=", slot.id)
        .executeTakeFirst();
      if (owned === undefined || !(await this.#currentFence(owned)))
        return { kind: "reservation_unavailable" };
      return this.#db
        .transaction()
        .execute(async (trx: wr<Transaction<ControlSchema>>) => {
          const auth = await this.#socketGrant(trx, slot, grantId, socketId);
          if (auth.kind !== "authorized") return auth;
          if (auth.grant.workerFence !== owned.worker_fence)
            return { kind: "reservation_unavailable" };
          const declarationPayload = JSON.stringify(declaration);
          const grantPayload = JSON.stringify(auth.grant);
          const prior = await trx
            .selectFrom("ingest_stage_admissions")
            .selectAll()
            .where("ticket_id", "=", grantId)
            .where("operation_id", "=", declaration.operationId)
            .executeTakeFirst();
          const now = Date.now();
          if (prior !== undefined) {
            const remainingMs = Math.floor(
              Math.min(
                leaseRemainingMs,
                canonicalMilliseconds(prior.expires_at) - now,
              ),
            );
            if (
              prior.reservation_id !== auth.grant.reservationId ||
              prior.declaration_payload !== declarationPayload ||
              prior.grant_payload !== grantPayload
            )
              return { kind: "operation_conflict" };
            if (
              !Number.isFinite(remainingMs) ||
              remainingMs <= 0 ||
              remainingMs > 5000
            )
              return { kind: "reservation_unavailable" };
            return {
              claimId: prior.id,
              grant: auth.grant,
              declaration,
              remainingMs,
            };
          }
          const until = Math.min(
            now + 5000,
            now + leaseRemainingMs,
            auth.sessionUntil,
            canonicalMilliseconds(auth.grant.socketUntil),
            canonicalMilliseconds(auth.grant.reservationUntil),
          );
          if (!Number.isFinite(until) || until <= now)
            return { kind: "reservation_unavailable" };
          if (
            !(await this.#consumeMetadata(
              trx,
              auth.grant.reservationId,
              "ingest_stage_admissions",
              64,
            ))
          )
            return { kind: "attempts_exhausted" };
          const claimId = crypto.randomUUID();
          await trx
            .insertInto("ingest_stage_admissions")
            .values({
              id: claimId,
              reservation_id: auth.grant.reservationId,
              ticket_id: grantId,
              operation_id: declaration.operationId,
              declaration_payload: declarationPayload,
              grant_payload: grantPayload,
              issued_at: new Date(now).toISOString(),
              expires_at: new Date(until).toISOString(),
            })
            .execute();
          const remainingMs = Math.floor(until - Date.now());
          if (this.#closed || remainingMs <= 0)
            throw new Error("Ingest admission expired before commit");
          return { claimId, grant: auth.grant, declaration, remainingMs };
        });
    } finally {
      this.#controlOperations.delete(controlPin.promise);
      controlPin.resolve();
    }
  }

  async recordReceivedManifest(
    credential: string,
    proposed: r<RecordReceivedManifest>,
  ): Promise<RecordedReceivedManifest | IngestDenial> {
    if (this.#closed) return { kind: "reservation_unavailable" };
    const controlPin = Promise.withResolvers<void>();
    this.#controlOperations.add(controlPin.promise);
    try {
      const input = RecordReceivedManifest.assert({
        claimId: proposed.claimId,
        grant: {
          ...proposed.grant,
          resource: { ...proposed.grant.resource },
          scope: {
            ...proposed.grant.scope,
            chat: { ...proposed.grant.scope.chat },
          },
        },
        declaration: { ...proposed.declaration },
        members: proposed.members.map(
          (member: r<RecordReceivedManifest["members"][number]>) => ({
            ...member,
            source: { ...member.source, chat: { ...member.source.chat } },
          }),
        ),
      });
      if (
        Buffer.byteLength(JSON.stringify(input), "utf8") >
        MAX_RECEIVED_METADATA_BYTES
      )
        return { kind: "invalid_payload" };
      const owner = this.#owners.get(input.grant.reservationId);
      if (this.#closed || owner === undefined || owner.retiring)
        return { kind: "reservation_unavailable" };
      if (owner.operations.size >= 64) return { kind: "attempts_exhausted" };
      const pin = Promise.withResolvers<void>();
      owner.operations.add(pin.promise);
      const deadline = performance.now() + 5000;
      try {
        const slot = await this.#authenticatedSlot(credential);
        if (
          slot === null ||
          slot.state !== "active" ||
          owner.retiring ||
          this.#owners.get(input.grant.reservationId) !== owner ||
          ingestResourceKey(slotResource(slot)) !==
            ingestResourceKey(input.grant.resource)
        )
          return { kind: "reservation_unavailable" };
        const authorized = await this.#db
          .transaction()
          .execute(async (trx: wr<Transaction<ControlSchema>>) => {
            const result = await this.#socketGrant(
              trx,
              slot,
              input.grant.grantId,
              input.grant.socketId,
            );
            if (result.kind !== "authorized") return result;
            const stage = await trx
              .selectFrom("ingest_stage_admissions")
              .selectAll()
              .where("id", "=", input.claimId)
              .executeTakeFirst();
            if (
              stage === undefined ||
              stage.reservation_id !== result.grant.reservationId ||
              stage.ticket_id !== result.grant.grantId ||
              stage.operation_id !== input.declaration.operationId ||
              receivedGrantKey(
                IngestSocketGrant.assert(JSON.parse(stage.grant_payload)),
              ) !== receivedGrantKey(input.grant) ||
              receivedDeclarationKey(
                StageDeclaration.assert(JSON.parse(stage.declaration_payload)),
              ) !== receivedDeclarationKey(input.declaration) ||
              receivedGrantKey(result.grant) !==
                receivedGrantKey(input.grant) ||
              owner.retiring ||
              this.#owners.get(result.grant.reservationId) !== owner ||
              performance.now() >= deadline
            )
              return { kind: "reservation_unavailable" } as const;
            return result;
          });
        if (authorized.kind !== "authorized") return authorized;
        if (owner.retiring || this.#closed || performance.now() >= deadline)
          return { kind: "reservation_unavailable" };
        const recorded = await owner.writer.recordReceivedManifest({
          ...input,
          grant: authorized.grant,
          tenantId: authorized.grant.scope.actorId,
          databaseName: owner.name,
          reservationId: authorized.grant.reservationId,
          resourcePayload: ingestResourceKey(authorized.grant.resource),
          workerFence: authorized.grant.workerFence,
        });
        if (recorded.kind === "batch_conflict")
          return { kind: "batch_conflict" };
        if (!("batchId" in recorded))
          return { kind: "reservation_unavailable" };
        if (
          owner.retiring ||
          this.#closed ||
          this.#owners.get(input.grant.reservationId) !== owner ||
          performance.now() >= deadline
        )
          return { kind: "reservation_unavailable" };
        const current = await this.#db
          .transaction()
          .execute(async (trx: wr<Transaction<ControlSchema>>) => {
            const result = await this.#socketGrant(
              trx,
              slot,
              input.grant.grantId,
              input.grant.socketId,
            );
            const stage = await trx
              .selectFrom("ingest_stage_admissions")
              .selectAll()
              .where("id", "=", input.claimId)
              .executeTakeFirst();
            return (
              result.kind === "authorized" &&
              stage !== undefined &&
              stage.reservation_id === result.grant.reservationId &&
              stage.ticket_id === result.grant.grantId &&
              stage.operation_id === input.declaration.operationId &&
              receivedGrantKey(
                IngestSocketGrant.assert(JSON.parse(stage.grant_payload)),
              ) === receivedGrantKey(result.grant) &&
              receivedDeclarationKey(
                StageDeclaration.assert(JSON.parse(stage.declaration_payload)),
              ) === receivedDeclarationKey(input.declaration) &&
              receivedGrantKey(result.grant) ===
                receivedGrantKey(authorized.grant)
            );
          });
        if (
          !current ||
          owner.retiring ||
          this.#closed ||
          this.#owners.get(input.grant.reservationId) !== owner ||
          performance.now() >= deadline
        )
          return { kind: "reservation_unavailable" };
        const reservation = await this.#db
          .selectFrom("ingest_reservations")
          .selectAll()
          .where("id", "=", authorized.grant.reservationId)
          .executeTakeFirst();
        if (
          reservation === undefined ||
          reservation.worker_fence !== authorized.grant.workerFence ||
          !(await this.#pinnedContextFence(reservation, owner)) ||
          owner.retiring ||
          this.#closed ||
          performance.now() >= deadline
        )
          return { kind: "reservation_unavailable" };
        return recorded;
      } finally {
        owner.operations.delete(pin.promise);
        pin.resolve();
      }
    } finally {
      this.#controlOperations.delete(controlPin.promise);
      controlPin.resolve();
    }
  }

  async #firstOriginalGrant(
    trx: wr<Transaction<ControlSchema>>,
    slot: r<Slot>,
    input: r<AdmitFirstOriginal>,
  ): Promise<
    | { kind: "authorized"; grant: IngestSocketGrant; sessionUntil: number }
    | IngestDenial
  > {
    const auth = await this.#socketGrant(
      trx,
      slot,
      input.grantId,
      input.socketId,
    );
    if (auth.kind !== "authorized") return auth;
    const stage = await trx
      .selectFrom("ingest_stage_admissions")
      .selectAll()
      .where("id", "=", input.claimId)
      .executeTakeFirst();
    if (
      stage === undefined ||
      stage.reservation_id !== input.reservationId ||
      stage.ticket_id !== input.grantId ||
      auth.grant.reservationId !== input.reservationId ||
      receivedGrantKey(
        IngestSocketGrant.assert(JSON.parse(stage.grant_payload)),
      ) !== receivedGrantKey(auth.grant)
    )
      return { kind: "reservation_unavailable" };
    const declaration = StageDeclaration.assert(
      JSON.parse(stage.declaration_payload),
    );
    if (
      declaration.batchId !== input.batchId ||
      declaration.operationId !== stage.operation_id ||
      input.memberIndex >= declaration.observationCount
    )
      return { kind: "batch_conflict" };
    return auth;
  }

  async admitFirstOriginal(
    credential: string,
    proposed: r<AdmitFirstOriginal>,
  ): Promise<OriginalMemberResult | IngestDenial> {
    if (this.#closed) return { kind: "reservation_unavailable" };
    const controlPin = Promise.withResolvers<void>();
    this.#controlOperations.add(controlPin.promise);
    try {
      const input = { ...AdmitFirstOriginal.assert(proposed) };
      if (
        Buffer.byteLength(JSON.stringify(input), "utf8") >
        MAX_SOURCE_ORIGINAL_REQUEST_BYTES
      )
        return { kind: "invalid_payload" };
      const owner = this.#owners.get(input.reservationId);
      if (this.#closed || owner === undefined || owner.retiring)
        return { kind: "reservation_unavailable" };
      if (owner.operations.size >= 64) return { kind: "attempts_exhausted" };
      const pin = Promise.withResolvers<void>();
      owner.operations.add(pin.promise);
      const deadline = performance.now() + 5000;
      try {
        const slot = await this.#authenticatedSlot(credential);
        if (slot === null || slot.state !== "active")
          return { kind: "reservation_unavailable" };
        const authorized = await this.#db
          .transaction()
          .execute(async (trx: wr<Transaction<ControlSchema>>) =>
            this.#firstOriginalGrant(trx, slot, input),
          );
        if (authorized.kind !== "authorized") return authorized;
        const current = async (): Promise<boolean> => {
          if (
            this.#closed ||
            owner.retiring ||
            this.#owners.get(input.reservationId) !== owner ||
            performance.now() >= deadline
          )
            return false;
          const auth = await this.#db
            .transaction()
            .execute(async (trx: wr<Transaction<ControlSchema>>) =>
              this.#firstOriginalGrant(trx, slot, input),
            );
          if (
            auth.kind !== "authorized" ||
            receivedGrantKey(auth.grant) !== receivedGrantKey(authorized.grant)
          )
            return false;
          const reservation = await this.#db
            .selectFrom("ingest_reservations")
            .selectAll()
            .where("id", "=", input.reservationId)
            .executeTakeFirst();
          return (
            reservation !== undefined &&
            reservation.worker_fence === authorized.grant.workerFence &&
            (await this.#pinnedContextFence(reservation, owner)) &&
            !this.#closed &&
            !owner.retiring &&
            this.#owners.get(input.reservationId) === owner &&
            performance.now() < deadline
          );
        };
        if (!(await current())) return { kind: "reservation_unavailable" };
        const frozen = await owner.writer.freezeFirstOriginalProposal({
          ...input,
          databaseName: owner.name,
          grant: authorized.grant,
        });
        if (frozen.kind === "batch_conflict") return { kind: "batch_conflict" };
        if (frozen.kind === "unqualified") return { kind: "invalid_payload" };
        if (frozen.kind !== "frozen" || !(await current()))
          return { kind: "reservation_unavailable" };
        const prepared = await prepareSourceCacheBarrier(
          this.#db,
          owner.db,
          frozen.change,
        );
        if (!(await current())) return { kind: "reservation_unavailable" };
        if (
          prepared.kind === "operation_conflict" ||
          prepared.kind === "legacy_operation"
        )
          return { kind: "operation_conflict" };
        if (
          prepared.kind !== "prepared" &&
          prepared.kind !== "settled" &&
          prepared.kind !== "rejected" &&
          prepared.kind !== "busy"
        )
          return { kind: "reservation_unavailable" };
        if (prepared.kind === "prepared") {
          await owner.writer.commitClaimedFirstOriginal(frozen);
          if (!(await current())) return { kind: "reservation_unavailable" };
        }
        const outcome = await readSourceChangeOutcome(
          owner.db,
          frozen.change.operationId,
        );
        if (outcome.kind === "operation_conflict")
          return { kind: "operation_conflict" };
        const terminal =
          prepared.kind === "busy"
            ? prepared
            : await settleSourceCacheBarrier(
                this.#db,
                owner.db,
                frozen.change.tenantId,
                frozen.change.operationId,
              );
        if (!(await current())) return { kind: "reservation_unavailable" };
        const echo = {
          batchId: input.batchId,
          memberIndex: input.memberIndex,
          stageClaimId: input.claimId,
          operationId: frozen.change.operationId,
          workerFence: authorized.grant.workerFence,
          digestVersion: input.digestVersion,
          semanticDigest: input.semanticDigest,
        };
        if (
          terminal.kind === "settled" &&
          (outcome.kind === "committed" || outcome.kind === "referenced_replay")
        )
          return OriginalMemberResult.assert({
            ...echo,
            kind:
              outcome.kind === "committed"
                ? "historical_admitted"
                : "historical_replay",
            sourceClaimId: frozen.proposal.claim_id,
            sourceRefId: outcome.result.sourceRefId,
            barrier: "settled",
          });
        if (
          terminal.kind === "rejected" &&
          (outcome.kind === "semantic_conflict" || outcome.kind === "rejected")
        )
          return OriginalMemberResult.assert({
            ...echo,
            kind: "source_rejected",
            reason:
              outcome.kind === "semantic_conflict"
                ? "semantic_conflict"
                : "final_source_cas",
            barrier: "rejected",
          });
        if (terminal.kind === "busy" || terminal.kind === "receipt_missing")
          return OriginalMemberResult.assert({
            ...echo,
            kind: "source_pending",
            barrier: "pending",
          });
        return { kind: "operation_conflict" };
      } finally {
        owner.operations.delete(pin.promise);
        pin.resolve();
      }
    } finally {
      this.#controlOperations.delete(controlPin.promise);
      controlPin.resolve();
    }
  }

  async reconcilePersistedReservations(): Promise<void> {
    if (this.#closed) throw new Error("Ingest service closed");
    const controlPin = Promise.withResolvers<void>();
    this.#controlOperations.add(controlPin.promise);
    try {
      if (this.#closed || this.#starting.size !== 0 || this.#owners.size !== 0)
        throw new Error("Ingest startup reconciliation unavailable");
      const last = await this.#db
        .selectFrom("ingest_reservations")
        .select("id")
        .where("state", "in", ["active", "reserving"])
        .orderBy("id", "desc")
        .executeTakeFirst();
      if (last === undefined) return;
      let cursor = "";
      while (true) {
        const rows = await this.#db
          .selectFrom("ingest_reservations")
          .selectAll()
          .where("state", "in", ["active", "reserving"])
          .where("id", ">", cursor)
          .where("id", "<=", last.id)
          .orderBy("id")
          .limit(64)
          .execute();
        if (rows.length === 0) return;
        for (const row of rows) {
          await this.#quarantine(row);
          cursor = row.id;
        }
      }
    } finally {
      this.#controlOperations.delete(controlPin.promise);
      controlPin.resolve();
    }
  }

  close(): Promise<void> {
    if (this.#closing !== null) return this.#closing;
    this.#closed = true;
    for (const timer of this.#expiryTimers.values()) clearTimeout(timer);
    this.#expiryTimers.clear();
    for (const owner of this.#owners.values()) owner.retiring = true;
    this.#closing = (async (): Promise<void> => {
      await Promise.allSettled([...this.#starting.values()]);
      await Promise.allSettled([
        ...this.#activations.values(),
        ...this.#contextTasks,
        ...this.#controlOperations,
      ]);
      const owners = [...this.#owners.values()];
      const retired = await Promise.allSettled(
        owners.map((owner: wr<OwnerDatabase>) => this.#retireOwner(owner)),
      );
      await Promise.allSettled([...this.#retirements]);
      this.#owners.clear();
      if (
        this.#retirementFailed ||
        retired.some(
          (result: r<PromiseSettledResult<void>>) =>
            result.status === "rejected",
        )
      )
        throw new Error("Ingest owner retirement failed");
    })();
    return this.#closing;
  }
}
