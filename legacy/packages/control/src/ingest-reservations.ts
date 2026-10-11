import {
  IngestReservationIdentity,
  IngestTerminalReason,
  IngestResourceTuple,
  IngestReplacementCandidate,
  type ReplacementRequestResult,
  type ReplacementFenceResult,
} from "@telephone/contracts/ingest-lifecycle";
import type { IngestRecycleManager } from "./recycle.js";
import {
  observedContextProofSetDigest,
  readObservedContextProof,
  type StoredObservedContextProof,
} from "../../storage/src/observed-context-proof.js";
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
  receivedScopeKey,
  MAX_RECEIVED_METADATA_BYTES,
  ClaimAdmittedContinuation,
  ClaimAdmittedContinuationResult,
  AdmitSavedUploadContinuation,
  AdmitSavedUploadContinuationResult,
  AdmittedContinuationAuthority,
  type RecordedReceivedManifest,
  type IngestActivation,
  type StageAdmission,
  type IngestDenial,
} from "@telephone/contracts/ingest";
import {
  OpaqueId,
  CanonicalChatRef,
  canonicalChatKey,
} from "@telephone/contracts/source";
import { createHash, randomBytes } from "node:crypto";
import {
  ObservedWorkStep,
  SealedObservedWork,
  ObservedGroupMaterial,
  AcceptedPaidChatTerminal,
  LookupIngestTerminal,
  LookupIngestTerminalResult,
  ReadCommonSuggestion,
  ReadCommonSuggestionResult,
  ObservedContinuationStep,
  ContinuedKnownWork,
  type ObservedContinuationStepResult,
  type ObservedWorkStepResult,
} from "@telephone/contracts/observed-work";
import {
  OPENAI_EXTRACTION_MODEL,
  OPENAI_EXTRACTION_PROMPT,
} from "../../memory/src/openai-extraction.js";
import {
  OPENAI_REPLYABILITY_MODEL,
  OPENAI_REPLYABILITY_PROMPT,
} from "../../suggest/src/openai-replyability.js";
import {
  validateMemoryCandidate,
  type MemoryCandidateJob,
} from "../../memory/src/validate.js";
import { sql, type Kysely, type Selectable, type Transaction } from "kysely";

import type { ControlSchema } from "../../storage/src/control.js";
import { TenantWriter, type TenantSchema } from "../../storage/src/tenant.js";
import { readSourceChangeOutcome } from "../../storage/src/source-change.js";
import {
  checkObservedWorkSources,
  readVerifiedExtractionOutcome,
  readObservedChatMemoryHeads,
  observedMemoryProjectionDigest,
  readKnownAdmittedBatch,
  checkKnownBatchContinuation,
  continuationContextProofDigest,
  type ObservedGroupReceipt,
  type ObservedWorkTables,
  type ObservedTerminalCandidate,
} from "../../storage/src/observed-work.js";
import {
  terminalBindingBytes,
  terminalLookupBytes,
  terminalMemberBytes,
  terminalReceivedMember,
} from "@telephone/contracts/terminal-binding";
import { readGroupCandidateWindow } from "../../memory/src/retrieve.js";
import {
  OPENAI_SUGGESTION_MODEL,
  OPENAI_SUGGESTION_PROMPT,
} from "../../suggest/src/openai-responses.js";
import {
  reserveSuggestionInTransaction,
  publishSuggestionInTransaction,
  readSuggestion,
} from "../../suggest/src/cache.js";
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
  continuationExecutions: Map<string, ContinuationExecutionCapability>;
};
type ContinuationExecutionCapability = {
  reservationId: string;
  resourcePayload: string;
  workerFence: number;
  grantId: string;
  socketId: string;
  leaseId: string;
  leaseGeneration: number;
  deadline: number;
};
type ContinuationGrant = {
  kind: "authorized";
  grant: IngestSocketGrant;
  link: ControlSchema["admitted_upload_continuations"];
  original: IngestSocketGrant;
  declaration: StageDeclaration;
  originalAdmissionId: string;
  sessionUntil: number;
  tenant: NonNullable<Awaited<ReturnType<typeof checkKnownBatchContinuation>>>;
};
type ContinuedTerminalEvidence = {
  admittedSourceRefId: string;
  link: ObservedWorkTables["received_batch_continuations"];
  socket: ObservedWorkTables["received_batch_continuation_sockets"];
  context: ObservedWorkTables["received_batch_continuation_context_proofs"];
  oldContext: StoredObservedContextProof;
};
type ContinuedTerminalProof = {
  continuationId: string;
  contextProofDigest: string;
  continuationProofDigest: string;
  executionTuple: readonly (string | number)[];
  receipt: ObservedGroupReceipt;
};
type ObservedAcceptanceAuthority =
  | { kind: "original" }
  | {
      kind: "continued";
      original: IngestSocketGrant;
      evidence: ContinuedTerminalEvidence;
      proof: ContinuedTerminalProof;
      originalAdmissionId: string;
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
  #replacementManager: IngestRecycleManager | null = null;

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
    if (this.#closed || this.#closing !== null)
      return { kind: "not_authorized" };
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
    if (this.#closed || this.#closing !== null)
      return { kind: "not_authorized" };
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
        continuationExecutions: new Map(),
      };
    } finally {
      // Failed or late resolution cannot retain the temporary SQL capability.
      if (!retained) await db.destroy();
    }
  }

  async #openObservedRead(
    tenantId: string,
    current: r<() => boolean>,
  ): Promise<{
    db: Kysely<TenantSchema>;
    name: string;
    registryPayload: string;
  } | null> {
    if (!current()) return null;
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
        identity.database_name !== database.name ||
        !(await hasCurrentTenantManifest(db)) ||
        !current()
      )
        return null;
      retained = true;
      return { db, name: database.name, registryPayload: registry.payload };
    } finally {
      if (!retained) await db.destroy();
    }
  }

  async lookupIngestTerminal(
    actor: string,
    sessionId: string,
    proposed: r<LookupIngestTerminal>,
  ): Promise<LookupIngestTerminalResult> {
    const input = LookupIngestTerminal.assert(
      JSON.parse(JSON.stringify(proposed)),
    );
    const echo = { batchId: input.batchId, bodySha256: input.bodySha256 };
    const deadline = performance.now() + 5000;
    const current = (): boolean =>
      !this.#closed && this.#closing === null && performance.now() < deadline;
    if (!current()) return { kind: "unavailable", ...echo };
    const pin = Promise.withResolvers<void>();
    this.#controlOperations.add(pin.promise);
    let opened: {
      db: Kysely<TenantSchema>;
      name: string;
      registryPayload: string;
    } | null = null;
    try {
      const authorized = async (): Promise<boolean> => {
        if (!current()) return false;
        const row = await this.#db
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
          .innerJoin("session", "session.userId", "link.user_id")
          .select("link.id")
          .where("session.id", "=", sessionId)
          .where("session.userId", "=", actor)
          .where("session.expiresAt", ">", new Date().toISOString())
          .where("link.id", "=", input.sourceLinkId)
          .where("link.user_id", "=", actor)
          .where("link.registration_id", "=", input.registrationId)
          .where("link.owner_connection_id", "=", input.ownerConnectionId)
          .where("link.local_connection_id", "=", input.localConnectionId)
          .where("link.link_epoch", "=", input.linkEpoch)
          .where("device.user_id", "=", actor)
          .where("device.revoked_at", "is", null)
          .where("connection.user_id", "=", actor)
          .whereRef("link.network", "=", "connection.network")
          .whereRef("link.account_id", "=", "connection.account_id")
          .executeTakeFirst();
        return row !== undefined && current();
      };
      if (!(await authorized())) return { kind: "not_authorized", ...echo };
      const accepted = await this.#db
        .selectFrom("batch_terminal_acceptances")
        .selectAll()
        .where("owner_tenant_id", "=", actor)
        .where("batch_id", "=", input.batchId)
        .executeTakeFirst();
      if (accepted === undefined) return { kind: "pending", ...echo };
      if (
        accepted.registration_id !== input.registrationId ||
        accepted.source_link_id !== input.sourceLinkId ||
        accepted.owner_connection_id !== input.ownerConnectionId ||
        accepted.local_connection_id !== input.localConnectionId ||
        accepted.connection_generation !== input.connectionGeneration ||
        accepted.link_epoch !== input.linkEpoch
      )
        return { kind: "conflict", ...echo };
      opened = await this.#openObservedRead(actor, current);
      if (opened === null || opened.name !== accepted.database_name)
        return { kind: "unavailable", ...echo };
      const db = opened.db;
      const batch = await db
        .selectFrom("received_batches")
        .selectAll()
        .where("tenant_id", "=", actor)
        .where("database_name", "=", opened.name)
        .where("batch_id", "=", input.batchId)
        .executeTakeFirst();
      const candidate = await db
        .selectFrom("batch_terminals")
        .selectAll()
        .where("tenant_id", "=", actor)
        .where("database_name", "=", opened.name)
        .where("batch_id", "=", input.batchId)
        .executeTakeFirst();
      if (batch === undefined || candidate === undefined)
        return { kind: "pending", ...echo };
      const snapshot = await db
        .selectFrom("observed_snapshots")
        .selectAll()
        .where("snapshot_id", "=", candidate.snapshot_id)
        .executeTakeFirst();
      const stage = await db
        .selectFrom("received_stage_attempts")
        .selectAll()
        .where("tenant_id", "=", actor)
        .where("database_name", "=", opened.name)
        .where("batch_id", "=", input.batchId)
        .orderBy("claim_id")
        .limit(1)
        .executeTakeFirst();
      const members = await db
        .selectFrom("received_batch_members")
        .selectAll()
        .where("tenant_id", "=", actor)
        .where("database_name", "=", opened.name)
        .where("batch_id", "=", input.batchId)
        .orderBy("member_index")
        .limit(101)
        .execute();
      const terminals = await db
        .selectFrom("observation_terminals")
        .selectAll()
        .where("tenant_id", "=", actor)
        .where("database_name", "=", opened.name)
        .where("batch_id", "=", input.batchId)
        .orderBy("member_index")
        .limit(101)
        .execute();
      if (
        !current() ||
        snapshot === undefined ||
        stage === undefined ||
        batch.observation_count < 1 ||
        batch.observation_count > 100 ||
        members.length !== batch.observation_count ||
        terminals.length !== members.length ||
        candidate.member_count !== members.length ||
        snapshot.member_count !== members.length ||
        candidate.member_digest !== snapshot.member_digest ||
        members.some(
          (member: r<(typeof members)[number]>, index: number) =>
            member.member_index !== index ||
            terminals[index]?.member_index !== index,
        ) ||
        stage.grant_payload.length > 65536
      )
        return { kind: "conflict", ...echo };
      const admission = await this.#db
        .selectFrom("ingest_stage_admissions")
        .selectAll()
        .where("id", "=", stage.claim_id)
        .where("reservation_id", "=", batch.reservation_id)
        .executeTakeFirst();
      if (
        !current() ||
        admission === undefined ||
        admission.grant_payload.length > 65536 ||
        admission.declaration_payload.length > 8192
      )
        return { kind: "conflict", ...echo };
      const grant = IngestSocketGrant.assert(
        JSON.parse(admission.grant_payload),
      );
      const declaration = StageDeclaration.assert(
        JSON.parse(admission.declaration_payload),
      );
      if (
        receivedGrantKey(grant) !== stage.grant_payload ||
        receivedDeclarationKey(declaration) !== stage.declaration_payload ||
        admission.ticket_id !== grant.grantId ||
        admission.operation_id !== declaration.operationId ||
        stage.grant_id !== grant.grantId ||
        stage.socket_id !== grant.socketId ||
        stage.operation_id !== declaration.operationId ||
        declaration.batchId !== batch.batch_id
      )
        return { kind: "conflict", ...echo };
      const scope = grant.scope;
      const savedLookup = LookupIngestTerminal.assert({
        registrationId: scope.registrationId,
        sourceLinkId: scope.sourceLinkId,
        ownerConnectionId: scope.ownerConnectionId,
        localConnectionId: scope.connectionId,
        connectionGeneration: scope.connectionGeneration,
        linkEpoch: scope.linkEpoch,
        batchId: batch.batch_id,
        windowId: batch.window_id,
        windowIdentityDigest: batch.window_identity_digest,
        bodySha256: batch.body_sha256,
      });
      if (
        !Buffer.from(terminalLookupBytes(savedLookup)).equals(
          Buffer.from(terminalLookupBytes(input)),
        ) ||
        scope.actorId !== actor ||
        batch.scope_payload !== receivedScopeKey(scope) ||
        batch.reservation_id !== accepted.reservation_id ||
        batch.worker_fence !== accepted.worker_fence ||
        batch.resource_payload !== accepted.resource_payload ||
        grant.reservationId !== batch.reservation_id ||
        grant.workerFence !== batch.worker_fence ||
        ingestResourceKey(grant.resource) !== batch.resource_payload ||
        scope.groupId !== accepted.group_id ||
        scope.assignmentId !== accepted.assignment_id ||
        scope.assignmentEpoch !== accepted.assignment_epoch ||
        scope.accessRevision !== accepted.access_revision ||
        scope.ruleRevision !== accepted.rule_revision ||
        scope.chat.network !== "whatsapp" ||
        scope.chat.realmId !== undefined
      )
        return { kind: "conflict", ...echo };
      const lineage = await this.#db
        .selectFrom("device_source_links as link")
        .innerJoin(
          "owner_source_connections as connection",
          "connection.id",
          "link.owner_connection_id",
        )
        .select("link.id")
        .where("link.id", "=", input.sourceLinkId)
        .where("link.network", "=", scope.chat.network)
        .where("link.account_id", "=", scope.chat.accountId)
        .where("connection.network", "=", scope.chat.network)
        .where("connection.account_id", "=", scope.chat.accountId)
        .executeTakeFirst();
      if (lineage === undefined) return { kind: "conflict", ...echo };
      for (const terminal of terminals) {
        const use = await db
          .selectFrom("snapshot_work_uses")
          .selectAll()
          .where("tenant_id", "=", actor)
          .where("database_name", "=", opened.name)
          .where("batch_id", "=", batch.batch_id)
          .where("member_index", "=", terminal.member_index)
          .executeTakeFirst();
        const source = await db
          .selectFrom("extraction_work_sources")
          .select("source_ref_id")
          .where("work_key", "=", terminal.work_key)
          .where("role", "=", "source")
          .orderBy("ordinal")
          .limit(1)
          .executeTakeFirst();
        const outcome = await db
          .selectFrom("extraction_outcomes")
          .select("processing_receipt_id")
          .where("work_key", "=", terminal.work_key)
          .executeTakeFirst();
        const classifier = await db
          .selectFrom("classification_receipts")
          .select("receipt_id")
          .where("receipt_id", "=", terminal.classification_receipt_id)
          .executeTakeFirst();
        const group = await this.#db
          .selectFrom("group_suggestion_receipts as receipt")
          .innerJoin(
            "group_work_attempts as attempt",
            "attempt.attempt_id",
            "receipt.attempt_id",
          )
          .selectAll("receipt")
          .where("receipt.receipt_id", "=", terminal.group_receipt_id)
          .where("attempt.owner_tenant_id", "=", actor)
          .where("attempt.work_key", "=", terminal.work_key)
          .where("attempt.group_id", "=", accepted.group_id)
          .where("attempt.assignment_id", "=", accepted.assignment_id)
          .where("attempt.assignment_epoch", "=", accepted.assignment_epoch)
          .where("attempt.access_revision", "=", accepted.access_revision)
          .where("attempt.rule_revision", "=", accepted.rule_revision)
          .where(
            "attempt.source_cache_revision",
            "=",
            accepted.source_cache_revision,
          )
          .executeTakeFirst();
        if (
          !current() ||
          use?.snapshot_id !== snapshot.snapshot_id ||
          use.snapshot_ordinal !== terminal.member_index ||
          use.work_key !== terminal.work_key ||
          source === undefined ||
          outcome === undefined ||
          classifier === undefined ||
          group === undefined ||
          group.disposition !== terminal.disposition
        )
          return { kind: "conflict", ...echo };
        const digest = createHash("sha256")
          .update("telephone.observation-terminal.v1\0")
          .update(
            JSON.stringify([
              actor,
              opened.name,
              batch.batch_id,
              terminal.member_index,
              terminal.work_key,
              source.source_ref_id,
              outcome.processing_receipt_id,
              terminal.classification_receipt_id,
              group.receipt_id,
              group.attempt_id,
              group.disposition,
              group.result_digest,
            ]),
          )
          .digest("hex");
        if (
          digest !== terminal.terminal_digest ||
          createHash("sha256")
            .update("telephone.observation-terminal.v1\0")
            .update(JSON.stringify([digest]))
            .digest("hex") !== terminal.terminal_id
        )
          return { kind: "conflict", ...echo };
      }
      const contextProofs = await db
        .selectFrom("observed_snapshot_context_proofs")
        .selectAll()
        .where("snapshot_id", "=", snapshot.snapshot_id)
        .orderBy("member_index")
        .limit(101)
        .execute();
      const workUses = await db
        .selectFrom("snapshot_work_uses")
        .selectAll()
        .where("snapshot_id", "=", snapshot.snapshot_id)
        .orderBy("member_index")
        .limit(101)
        .execute();
      const proofSetDigest = observedContextProofSetDigest(
        {
          tenantId: actor,
          databaseName: opened.name,
          batchId: batch.batch_id,
          snapshotId: snapshot.snapshot_id,
        },
        batch.observation_count,
        snapshot.context_proof_payload,
        workUses,
        contextProofs,
      );
      if (proofSetDigest === null) return { kind: "conflict", ...echo };
      const companion = await this.#db
        .selectFrom("batch_terminal_continuation_acceptances")
        .selectAll()
        .where("acceptance_id", "=", accepted.acceptance_id)
        .executeTakeFirst();
      let continuedProof: ContinuedTerminalProof | null = null;
      if (companion !== undefined) {
        const evidence = await this.#readContinuedTerminalEvidence(
          db,
          companion.continuation_id,
        );
        if (
          evidence === null ||
          !current() ||
          companion.owner_tenant_id !== actor ||
          companion.batch_id !== batch.batch_id
        )
          return { kind: "conflict", ...echo };
        continuedProof = await this.#db
          .transaction()
          .execute((trx: wr<Transaction<ControlSchema>>) =>
            this.#continuedTerminalProof(trx, evidence, grant, admission.id),
          );
        if (
          continuedProof === null ||
          continuedProof.continuationProofDigest !==
            companion.continuation_proof_digest ||
          evidence.link.snapshot_id !== snapshot.snapshot_id ||
          evidence.link.member_digest !== snapshot.member_digest ||
          terminals.length !== 1 ||
          terminals[0]?.group_receipt_id !== continuedProof.receipt.receiptId ||
          !current()
        )
          return { kind: "conflict", ...echo };
      }
      const candidateDomain =
        continuedProof !== null
          ? "telephone.batch-terminal-candidate.v3\0"
          : batch.observation_count === 1
            ? "telephone.batch-terminal-candidate.v1\0"
            : "telephone.batch-terminal-candidate.v2\0";
      const candidateDigest = createHash("sha256")
        .update(candidateDomain)
        .update(
          JSON.stringify([
            actor,
            opened.name,
            batch.batch_id,
            snapshot.snapshot_id,
            snapshot.member_digest,
            snapshot.source_head_digest,
            batch.scope_payload,
            batch.body_sha256,
            batch.observation_count,
            terminals.map((terminal: r<(typeof terminals)[number]>) => [
              terminal.member_index,
              terminal.terminal_id,
              terminal.terminal_digest,
            ]),
            ...(continuedProof !== null
              ? [
                  proofSetDigest,
                  continuedProof.contextProofDigest,
                  continuedProof.continuationProofDigest,
                ]
              : batch.observation_count === 1
                ? []
                : [proofSetDigest]),
          ]),
        )
        .digest("hex");
      if (
        candidateDigest !== candidate.candidate_digest ||
        createHash("sha256")
          .update(candidateDomain)
          .update(JSON.stringify([candidateDigest]))
          .digest("hex") !== candidate.candidate_id ||
        accepted.candidate_id !== candidate.candidate_id ||
        accepted.candidate_digest !== candidateDigest
      )
        return { kind: "conflict", ...echo };
      const terminal = AcceptedPaidChatTerminal.assert(
        JSON.parse(accepted.terminal_payload),
      );
      const lookupDigest = createHash("sha256")
        .update(terminalLookupBytes(input))
        .digest("hex");
      const bindingDigest = createHash("sha256")
        .update(
          terminalBindingBytes({
            scope,
            reservationId: batch.reservation_id,
            workerFence: batch.worker_fence,
            declaration: StageDeclaration.omit(
              "version",
              "kind",
              "operationId",
            ).assert({
              scopeId: batch.scope_id,
              batchId: batch.batch_id,
              windowId: batch.window_id,
              windowAfter: batch.window_after,
              windowThrough: batch.window_through,
              windowIdentityDigest: batch.window_identity_digest,
              subsetAfter: batch.subset_after,
              subsetThrough: batch.subset_through,
              encoderVersion: batch.encoder_version,
              bodySha256: batch.body_sha256,
              bodyBytes: batch.body_bytes,
              observationCount: batch.observation_count,
              leaseId: batch.lease_id,
              leaseGeneration: batch.lease_generation,
            }),
          }),
        )
        .digest("hex");
      const memberDigest = createHash("sha256")
        .update(
          terminalMemberBytes(
            members.map((member: r<(typeof members)[number]>) =>
              terminalReceivedMember(member),
            ),
          ),
        )
        .digest("hex");
      const matches = terminals.filter(
        (selected: r<(typeof terminals)[number]>) =>
          createHash("sha256")
            .update(
              continuedProof === null
                ? "telephone.observed-batch-acceptance.v1\0"
                : "telephone.observed-batch-acceptance.v2\0",
            )
            .update(
              JSON.stringify([
                actor,
                batch.database_name,
                batch.batch_id,
                candidate.candidate_id,
                candidateDigest,
                lookupDigest,
                bindingDigest,
                memberDigest,
                batch.observation_count,
                accepted.group_id,
                accepted.assignment_id,
                accepted.assignment_epoch,
                accepted.access_revision,
                accepted.rule_revision,
                accepted.source_cache_revision,
                batch.reservation_id,
                batch.resource_payload,
                batch.worker_fence,
                terminals.map(
                  (row: r<(typeof terminals)[number]>) => row.group_receipt_id,
                ),
                selected.group_receipt_id,
                "complete_for_job",
                "local_partial",
                ...(continuedProof !== null
                  ? [
                      proofSetDigest,
                      continuedProof.contextProofDigest,
                      continuedProof.continuationProofDigest,
                      continuedProof.executionTuple,
                    ]
                  : []),
              ]),
            )
            .digest("hex") === accepted.acceptance_digest,
      );
      if (
        matches.length !== 1 ||
        terminal.lookupDigest !== lookupDigest ||
        terminal.bindingDigest !== bindingDigest ||
        terminal.memberDigest !== memberDigest ||
        terminal.observationCount !== members.length ||
        terminal.candidateId !== candidate.candidate_id ||
        terminal.candidateDigest !== candidateDigest ||
        terminal.acceptanceDigest !== accepted.acceptance_digest ||
        terminal.acceptanceId !== accepted.acceptance_id ||
        terminal.acceptedAt !== accepted.accepted_at ||
        createHash("sha256")
          .update(
            continuedProof === null
              ? "telephone.observed-batch-acceptance-id.v1\0"
              : "telephone.observed-batch-acceptance-id.v2\0",
          )
          .update(accepted.acceptance_digest)
          .digest("hex") !== accepted.acceptance_id ||
        (await this.#ownerRegistry(this.#db, actor))?.payload !==
          opened.registryPayload ||
        !(await authorized())
      )
        return { kind: "conflict", ...echo };
      return terminal;
    } finally {
      try {
        if (opened != null) await opened.db.destroy();
      } finally {
        this.#controlOperations.delete(pin.promise);
        pin.resolve();
      }
    }
  }

  async readCommonSuggestion(
    actor: string,
    sessionId: string,
    proposed: r<ReadCommonSuggestion>,
  ): Promise<ReadCommonSuggestionResult> {
    const input = ReadCommonSuggestion.assert(
      JSON.parse(JSON.stringify(proposed)),
    );
    const deadline = performance.now() + 5000;
    const current = (): boolean =>
      !this.#closed && this.#closing === null && performance.now() < deadline;
    const fallback: ReadCommonSuggestionResult = {
      kind: "unavailable",
      request: input,
    };
    if (!current()) return fallback;
    const pin = Promise.withResolvers<void>();
    this.#controlOperations.add(pin.promise);
    const handles = new Map<
      string,
      { db: Kysely<TenantSchema>; name: string; registryPayload: string }
    >();
    try {
      const authorized = async (): Promise<boolean> => {
        const row = await this.#db
          .selectFrom("session")
          .innerJoin(
            "memberships as member",
            "member.tenant_id",
            "session.userId",
          )
          .innerJoin("paid_groups as group", "group.id", "member.group_id")
          .innerJoin(
            "group_entitlements as entitlement",
            "entitlement.group_id",
            "group.id",
          )
          .select("session.id")
          .where("session.id", "=", sessionId)
          .where("session.userId", "=", actor)
          .where("session.expiresAt", ">", new Date().toISOString())
          .where("member.group_id", "=", input.groupId)
          .where("member.active", "=", 1)
          .where("group.status", "=", "active")
          .where("entitlement.active", "=", 1)
          .executeTakeFirst();
        return row !== undefined && current();
      };
      if (!(await authorized()))
        return { kind: "not_authorized", request: input };
      if (
        input.source.chat.network !== "whatsapp" ||
        input.source.chat.realmId !== undefined
      )
        return fallback;
      const mapping = await this.#db
        .selectFrom("owner_source_connections as connection")
        .innerJoin(
          "owner_chat_bindings as chat",
          "chat.owner_tenant_id",
          "connection.user_id",
        )
        .innerJoin(
          "chat_assignments as assignment",
          "assignment.chat_key",
          "chat.chat_key",
        )
        .select(["connection.user_id", "assignment.id"])
        .where("connection.id", "=", input.ownerConnectionId)
        .where("assignment.group_id", "=", input.groupId)
        .where("assignment.active", "=", 1)
        .whereRef("chat.network", "=", "connection.network")
        .whereRef("chat.account_id", "=", "connection.account_id")
        .whereRef("assignment.owner_tenant_id", "=", "connection.user_id")
        .whereRef("chat.owner_tenant_id", "=", "connection.user_id")
        .where("chat.chat_key", "=", canonicalChatKey(input.source.chat))
        .where("chat.network", "=", input.source.chat.network)
        .where("chat.account_id", "=", input.source.chat.accountId)
        .where("chat.realm_id", "is", input.source.chat.realmId ?? null)
        .where("chat.conversation_id", "=", input.source.chat.conversationId)
        .where("connection.network", "=", input.source.chat.network)
        .where("connection.account_id", "=", input.source.chat.accountId)
        .limit(2)
        .execute();
      const owner = mapping[0];
      if (mapping.length !== 1 || owner === undefined) return fallback;
      const opened = await this.#openObservedRead(owner.user_id, current);
      if (opened === null) return fallback;
      handles.set(owner.user_id, opened);
      const source = await opened.db
        .selectFrom("source_refs as source")
        .innerJoin(
          "source_heads as head",
          "head.message_key",
          "source.message_key",
        )
        .innerJoin(
          "source_parent_heads as parent",
          "parent.parent_key",
          "source.parent_key",
        )
        .select("source.id")
        .where("source.connection_id", "=", input.ownerConnectionId)
        .where("source.network", "=", input.source.chat.network)
        .where("source.account_id", "=", input.source.chat.accountId)
        .where("source.realm_id", "is", input.source.chat.realmId ?? null)
        .where("source.conversation_id", "=", input.source.chat.conversationId)
        .where("source.message_id", "=", input.source.messageId)
        .where("source.part_id", "is", input.source.partId ?? null)
        .where("source.revision_id", "is", input.source.revisionId ?? null)
        .where("source.status", "=", "present")
        .where("parent.status", "=", "active")
        .whereRef("head.current_source_ref_id", "=", "source.id")
        .limit(2)
        .execute();
      if (source.length !== 1 || source[0] === undefined || !current())
        return { kind: "missing", request: input };
      const sourceRefId = source[0].id;
      const targetKey = `v1:${createHash("sha256")
        .update("telephone.group-target.v1\0")
        .update(
          JSON.stringify([
            input.groupId,
            owner.user_id,
            canonicalChatKey(input.source.chat),
            sourceRefId,
          ]),
        )
        .digest("hex")}`;
      const publication = await this.#db
        .selectFrom("group_suggestions as suggestion")
        .innerJoin(
          "suggestion_publications as publication",
          "publication.suggestion_id",
          "suggestion.id",
        )
        .selectAll("publication")
        .where("suggestion.group_id", "=", input.groupId)
        .where("suggestion.target_key", "=", targetKey)
        .limit(2)
        .execute();
      if (publication.length !== 1 || publication[0] === undefined)
        return { kind: "missing", request: input };
      const saved = publication[0];
      const result = await readSuggestion(
        this.#db,
        async (
          tenantId: string,
          databaseName: string,
        ): Promise<Kysely<TenantSchema>> => {
          if (!current()) throw new Error("Suggestion read expired");
          const prior = handles.get(tenantId);
          if (prior !== undefined) {
            if (prior.name !== databaseName)
              throw new Error("Suggestion tenant changed");
            return prior.db;
          }
          if (handles.size >= 33)
            throw new Error("Suggestion read exceeds budget");
          const db = await this.#openObservedRead(tenantId, current);
          if (db === null) throw new Error("Suggestion tenant unavailable");
          handles.set(tenantId, db);
          if (db.name !== databaseName || !current())
            throw new Error("Suggestion tenant changed");
          return db.db;
        },
        actor,
        {
          groupId: input.groupId,
          targetKey,
          mappings: [
            {
              ownerTenantId: owner.user_id,
              chatKey: canonicalChatKey(input.source.chat),
              sourceRefId,
            },
          ],
          sourceRevision: saved.source_revision,
          contextRevision: saved.context_revision,
          memoryRevision: saved.memory_revision,
          modelRevision: OPENAI_SUGGESTION_MODEL,
          promptRevision: OPENAI_SUGGESTION_PROMPT,
          replyLanguage: saved.reply_language,
        },
      );
      if (!current() || !(await authorized())) return fallback;
      for (const [tenantId, handle] of handles)
        if (
          (await this.#ownerRegistry(this.#db, tenantId))?.payload !==
          handle.registryPayload
        )
          return fallback;
      const output = { ...result, request: input };
      return ReadCommonSuggestionResult.allows(output)
        ? ReadCommonSuggestionResult.assert(output)
        : fallback;
    } finally {
      try {
        const closed = await Promise.allSettled(
          [...handles.values()].map(
            (
              handle: r<{
                db: Kysely<TenantSchema>;
                name: string;
                registryPayload: string;
              }>,
            ) => handle.db.destroy(),
          ),
        );
        if (
          closed.some(
            (result: r<PromiseSettledResult<void>>) =>
              result.status === "rejected",
          )
        )
          throw new Error("Suggestion read handle could not close");
      } finally {
        this.#controlOperations.delete(pin.promise);
        pin.resolve();
      }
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
        const query = trx
          .selectFrom("ingest_reservations")
          .selectAll()
          .where("tenant_id", "=", actor);
        const reservation = await (
          prior === undefined
            ? query.where("state", "in", ["reserving", "active", "quarantined"])
            : query.where("id", "=", prior.reservation_id)
        ).executeTakeFirst();
        if (prior !== undefined && reservation === undefined)
          return {
            kind: "denied",
            result: { kind: "reservation_unavailable" },
          };
        if (reservation !== undefined) {
          if (
            reservation.state === "quarantined" ||
            reservation.state === "retired" ||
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
        const prior = await trx
          .selectFrom("ingest_reservation_requests")
          .selectAll()
          .where("actor_id", "=", actor)
          .where("operation_id", "=", input.operationId)
          .executeTakeFirst();
        if (prior !== undefined && prior.request_payload !== payload)
          return { kind: "operation_conflict" };
        const query = trx
          .selectFrom("ingest_reservations")
          .selectAll()
          .where("tenant_id", "=", actor);
        const reservation = await (
          prior === undefined
            ? query.where("state", "in", ["reserving", "active", "quarantined"])
            : query.where("id", "=", prior.reservation_id)
        ).executeTakeFirst();
        if (prior !== undefined && reservation === undefined)
          return { kind: "reservation_unavailable" };
        if (
          reservation === undefined ||
          reservation.state === "quarantined" ||
          reservation.state === "retired" ||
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
    if (this.#closed || this.#closing !== null)
      return { kind: "reservation_unavailable" };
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
      if (this.#closed || this.#closing !== null)
        return { kind: "reservation_unavailable" };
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
      !this.#closed && this.#closing === null && performance.now() < deadline;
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
        const capacity = await owner.db
          .selectFrom("worker_fence")
          .select("generation")
          .where("id", "=", 1)
          .executeTakeFirst();
        if (
          capacity === undefined ||
          !Number.isSafeInteger(capacity.generation) ||
          capacity.generation >= Number.MAX_SAFE_INTEGER
        )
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
            const prior = await trx
              .selectFrom("ingest_reservation_requests")
              .selectAll()
              .where("actor_id", "=", actor)
              .where("operation_id", "=", input.operationId)
              .executeTakeFirst();
            if (prior !== undefined)
              return prior.request_payload === payload
                ? null
                : { kind: "operation_conflict" as const };
            const existing = await trx
              .selectFrom("ingest_reservations")
              .select("id")
              .where("tenant_id", "=", actor)
              .where("state", "in", ["reserving", "active", "quarantined"])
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
        if ("kind" in allocated) return allocated;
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
          void this.#quarantine(snapshot, "expired").catch(() => {});
        },
        Math.min(delay, 120_000),
      ),
    );
  }

  async #quarantine(
    reservation: r<Reservation>,
    reason: IngestTerminalReason = "fatal",
  ): Promise<void> {
    const pin = Promise.withResolvers<void>();
    this.#controlOperations.add(pin.promise);
    try {
      const actual = await this.#db
        .selectFrom("ingest_reservations")
        .selectAll()
        .where("id", "=", reservation.id)
        .where("resource_payload", "=", reservation.resource_payload)
        .executeTakeFirst();
      const slot = await this.#db
        .selectFrom("ingest_worker_slots")
        .selectAll()
        .where("id", "=", reservation.slot_id)
        .executeTakeFirst();
      if (
        actual === undefined ||
        actual.state === "retired" ||
        slot === undefined ||
        ingestResourceKey(slotResource(slot)) !== actual.resource_payload
      )
        return;
      await this.requestReplacement(
        {
          reservationId: actual.id,
          tenantId: actual.tenant_id,
          resource: slotResource(slot),
          workerFence: actual.worker_fence,
        },
        reason,
      );
    } finally {
      this.#controlOperations.delete(pin.promise);
      pin.resolve();
    }
  }

  connectReplacementManager(manager: wr<IngestRecycleManager>): void {
    if (
      this.#replacementManager !== null ||
      this.#closed ||
      this.#closing !== null
    )
      throw new Error("Ingest replacement manager unavailable");
    this.#replacementManager = manager;
  }

  disconnectReplacementManager(manager: wr<IngestRecycleManager>): void {
    if (this.#replacementManager !== manager)
      throw new Error("Ingest replacement manager identity mismatch");
    this.#replacementManager = null;
  }

  async requestReplacement(
    expected: r<IngestReservationIdentity>,
    reason: IngestTerminalReason,
  ): Promise<ReplacementRequestResult> {
    const identity = IngestReservationIdentity.assert(expected);
    const terminalReason = IngestTerminalReason.assert(reason);
    if (this.#closed) return { kind: "unavailable" };
    const pin = Promise.withResolvers<void>();
    this.#controlOperations.add(pin.promise);
    try {
      const resourcePayload = ingestResourceKey(identity.resource);
      let quarantinedIdentity = false;
      const result: ReplacementRequestResult = await this.#db
        .transaction()
        .execute(async (trx: wr<Transaction<ControlSchema>>) => {
          const reservation = await trx
            .selectFrom("ingest_reservations")
            .selectAll()
            .where("id", "=", identity.reservationId)
            .executeTakeFirst();
          if (
            reservation === undefined ||
            reservation.tenant_id !== identity.tenantId ||
            reservation.resource_payload !== resourcePayload ||
            reservation.worker_fence !== identity.workerFence
          )
            return { kind: "identity_mismatch" };
          const prior = await trx
            .selectFrom("ingest_replacements")
            .selectAll()
            .where("reservation_id", "=", identity.reservationId)
            .orderBy("created_at")
            .executeTakeFirst();
          if (prior !== undefined)
            return { kind: "requested", replacementId: prior.id };
          const slot = await trx
            .selectFrom("ingest_worker_slots")
            .selectAll()
            .where("id", "=", reservation.slot_id)
            .executeTakeFirst();
          if (
            reservation.state === "retired" ||
            slot === undefined ||
            ingestResourceKey(slotResource(slot)) !== resourcePayload ||
            !["active", "reserving", "quarantined"].includes(slot.state)
          )
            return { kind: "unavailable" };
          const registry = await this.#ownerRegistry(trx, identity.tenantId);
          // Missing registry authority permits only fail-closed quarantine, never replacement.
          const quarantined = await trx
            .updateTable("ingest_reservations")
            .set({ state: "quarantined" })
            .where("id", "=", reservation.id)
            .where("tenant_id", "=", identity.tenantId)
            .where("resource_payload", "=", resourcePayload)
            .where("worker_fence", "is", identity.workerFence)
            .where("state", "=", reservation.state)
            .executeTakeFirst();
          if (quarantined.numUpdatedRows !== 1n) return { kind: "unavailable" };
          const quarantinedSlot = await trx
            .updateTable("ingest_worker_slots")
            .set({ state: "quarantined" })
            .where("id", "=", slot.id)
            .where("state", "=", slot.state)
            .where("worker_id", "=", slot.worker_id)
            .where("machine_id", "=", slot.machine_id)
            .where("volume_id", "=", slot.volume_id)
            .where("resource_generation", "=", slot.resource_generation)
            .where("credential_digest", "=", slot.credential_digest)
            .executeTakeFirst();
          if (quarantinedSlot.numUpdatedRows !== 1n)
            throw new Error("Ingest quarantine slot changed");
          quarantinedIdentity = true;
          if (registry === null) return { kind: "unavailable" };
          const now = new Date().toISOString();
          const id = crypto.randomUUID();
          await trx
            .insertInto("ingest_replacements")
            .values({
              id,
              reservation_id: reservation.id,
              slot_id: slot.id,
              tenant_id: reservation.tenant_id,
              old_resource_payload: resourcePayload,
              old_worker_fence: reservation.worker_fence,
              old_resource_generation: slot.resource_generation,
              old_credential_digest: slot.credential_digest,
              owner_database_name: registry.database.name,
              owner_registry_digest: createHash("sha256")
                .update(registry.payload)
                .digest("hex"),
              lifecycle_authority_id: slot.lifecycle_authority_id,
              candidate_operation_id: crypto.randomUUID(),
              reason: terminalReason,
              phase: "fencing",
              created_at: now,
              updated_at: now,
            })
            .execute();
          return { kind: "requested", replacementId: id };
        });
      const owner = this.#owners.get(identity.reservationId);
      if (result.kind === "requested") {
        if (owner !== undefined) owner.retiring = true;
        await this.fenceReplacement(result.replacementId);
        const manager = this.#replacementManager;
        if (manager !== null)
          void manager.runReplacement(result.replacementId).catch(() => {});
      } else if (quarantinedIdentity && owner !== undefined) {
        owner.retiring = true;
        await this.#retireOwner(owner);
        if (this.#owners.get(identity.reservationId) === owner)
          this.#owners.delete(identity.reservationId);
      }
      return result;
    } finally {
      this.#controlOperations.delete(pin.promise);
      pin.resolve();
    }
  }

  async fenceReplacement(
    replacementId: string,
  ): Promise<ReplacementFenceResult> {
    OpaqueId.assert(replacementId);
    if (this.#closed) return { kind: "unavailable" };
    const pin = Promise.withResolvers<void>();
    this.#controlOperations.add(pin.promise);
    try {
      const operation = await this.#db
        .selectFrom("ingest_replacements")
        .selectAll()
        .where("id", "=", replacementId)
        .executeTakeFirst();
      if (operation === undefined) return { kind: "unavailable" };
      const registry = await this.#ownerRegistry(this.#db, operation.tenant_id);
      if (
        registry === null ||
        registry.database.name !== operation.owner_database_name ||
        createHash("sha256").update(registry.payload).digest("hex") !==
          operation.owner_registry_digest
      )
        return { kind: "identity_mismatch" };
      if (operation.phase !== "fencing") {
        if (
          operation.phase === "verifying" &&
          operation.candidate_verified_at !== null
        ) {
          if (
            operation.candidate_resource_payload === null ||
            operation.candidate_clean_receipt_id === null ||
            operation.candidate_verification_digest === null
          )
            return { kind: "unavailable" };
          const priorSlot = await this.#db
            .selectFrom("ingest_worker_slots")
            .selectAll()
            .where("id", "=", operation.slot_id)
            .executeTakeFirst();
          if (priorSlot === undefined) return { kind: "unavailable" };
          try {
            const tuple = IngestResourceTuple.assert(
              JSON.parse(operation.candidate_resource_payload),
            );
            const candidate = IngestReplacementCandidate.assert({
              resource: {
                slotId: tuple[0],
                workerId: tuple[1],
                machineId: tuple[2],
                volumeId: tuple[3],
                resourceGeneration: tuple[4],
              },
              workerOrigin: operation.candidate_worker_origin,
              wssPath: operation.candidate_wss_path,
              credentialDigest: operation.candidate_credential_digest,
              creationReceiptId: operation.candidate_creation_receipt_id,
            });
            this.#workerURL({
              ...priorSlot,
              id: candidate.resource.slotId,
              worker_id: candidate.resource.workerId,
              machine_id: candidate.resource.machineId,
              volume_id: candidate.resource.volumeId,
              resource_generation: candidate.resource.resourceGeneration,
              worker_origin: candidate.workerOrigin,
              wss_path: candidate.wssPath,
              credential_digest: candidate.credentialDigest,
              clean_receipt_id: operation.candidate_clean_receipt_id,
              verified_at: operation.candidate_verified_at,
              state: "available",
            });
          } catch {
            return { kind: "identity_mismatch" };
          }
        }
        return operation.fenced_at !== null &&
          operation.tenant_terminal_digest !== null
          ? { kind: "fenced" }
          : { kind: "unavailable" };
      }
      const slot = await this.#db
        .selectFrom("ingest_worker_slots")
        .selectAll()
        .where("id", "=", operation.slot_id)
        .executeTakeFirst();
      if (
        slot === undefined ||
        slot.state !== "quarantined" ||
        ingestResourceKey(slotResource(slot)) !==
          operation.old_resource_payload ||
        slot.credential_digest !== operation.old_credential_digest
      )
        return { kind: "unavailable" };
      const owner =
        this.#owners.get(operation.reservation_id) ??
        (await this.#owner(operation.tenant_id, () => !this.#closed));
      if (
        owner === null ||
        createHash("sha256").update(owner.registryPayload).digest("hex") !==
          operation.owner_registry_digest
      ) {
        if (owner !== null) await this.#retireOwner(owner);
        return { kind: "identity_mismatch" };
      }
      owner.retiring = true;
      try {
        await owner.writer.terminalizeIngestFence({
          reservationId: operation.reservation_id,
          tenantId: operation.tenant_id,
          databaseName: operation.owner_database_name,
          resource: slotResource(slot),
          workerFence: operation.old_worker_fence,
          terminalizedAt: operation.created_at,
        });
      } catch {
        // Only the reopened durable identity below can establish an uncertain COMMIT.
      } finally {
        await this.#retireOwner(owner);
        if (this.#owners.get(operation.reservation_id) === owner)
          this.#owners.delete(operation.reservation_id);
      }
      const reopened = await this.#openObservedRead(
        operation.tenant_id,
        () => !this.#closed,
      );
      if (reopened === null) return { kind: "unavailable" };
      let terminal: TenantSchema["ingest_fence_terminals"] | undefined;
      try {
        if (
          createHash("sha256")
            .update(reopened.registryPayload)
            .digest("hex") !== operation.owner_registry_digest
        )
          return { kind: "identity_mismatch" };
        terminal = await reopened.db
          .selectFrom("ingest_fence_terminals")
          .selectAll()
          .where("reservation_id", "=", operation.reservation_id)
          .executeTakeFirst();
        const claim = await reopened.db
          .selectFrom("ingest_fence_claims")
          .selectAll()
          .where("reservation_id", "=", operation.reservation_id)
          .executeTakeFirst();
        if (
          terminal === undefined ||
          terminal.tenant_id !== operation.tenant_id ||
          terminal.database_name !== operation.owner_database_name ||
          terminal.resource_payload !== operation.old_resource_payload ||
          terminal.generation !== (claim?.generation ?? null) ||
          (claim !== undefined &&
            (claim.tenant_id !== operation.tenant_id ||
              claim.database_name !== operation.owner_database_name ||
              claim.resource_payload !== operation.old_resource_payload)) ||
          (operation.old_worker_fence !== null &&
            terminal.generation !== operation.old_worker_fence)
        )
          return { kind: "identity_mismatch" };
      } finally {
        await reopened.db.destroy();
      }
      const evidence = createHash("sha256")
        .update("telephone.ingest-terminal.v1\0")
        .update(
          JSON.stringify([
            terminal.reservation_id,
            terminal.tenant_id,
            terminal.database_name,
            terminal.resource_payload,
            terminal.generation,
            terminal.terminalized_at,
            operation.owner_registry_digest,
          ]),
        )
        .digest("hex");
      return this.#db
        .transaction()
        .execute(async (trx: wr<Transaction<ControlSchema>>) => {
          const actual = await trx
            .selectFrom("ingest_reservations")
            .selectAll()
            .where("id", "=", operation.reservation_id)
            .where("state", "=", "quarantined")
            .executeTakeFirst();
          if (
            actual === undefined ||
            actual.tenant_id !== operation.tenant_id ||
            actual.resource_payload !== operation.old_resource_payload ||
            actual.worker_fence !== operation.old_worker_fence ||
            !(await this.#sameSlot(trx, slot, "quarantined"))
          )
            return { kind: "unavailable" };
          const changed = await trx
            .updateTable("ingest_replacements")
            .set({
              phase: "destroying",
              fenced_at: new Date().toISOString(),
              tenant_terminal_generation: terminal.generation,
              tenant_terminal_at: terminal.terminalized_at,
              tenant_terminal_digest: evidence,
              updated_at: new Date().toISOString(),
            })
            .where("id", "=", replacementId)
            .where("phase", "=", "fencing")
            .executeTakeFirst();
          if (changed.numUpdatedRows !== 1n) return { kind: "unavailable" };
          const replacing = await trx
            .updateTable("ingest_worker_slots")
            .set({ state: "replacing" })
            .where("id", "=", slot.id)
            .where("state", "=", "quarantined")
            .where("resource_generation", "=", slot.resource_generation)
            .where("credential_digest", "=", slot.credential_digest)
            .executeTakeFirst();
          if (replacing.numUpdatedRows !== 1n)
            throw new Error("Ingest replacement slot changed");
          return { kind: "fenced" };
        });
    } finally {
      this.#controlOperations.delete(pin.promise);
      pin.resolve();
    }
  }

  #retireOwner(owner: wr<OwnerDatabase>): Promise<void> {
    owner.retiring = true;
    owner.continuationExecutions.clear();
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
      this.#closing !== null ||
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
    if (this.#closed || this.#closing !== null)
      return { kind: "reservation_unavailable" };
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
      this.#closing === null &&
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

  async claimAdmittedContinuation(
    actorId: string,
    authenticatedSessionId: string,
    proposed: r<ClaimAdmittedContinuation>,
  ): Promise<ClaimAdmittedContinuationResult> {
    if (this.#closed || this.#closing !== null)
      return { kind: "reservation_unavailable" };
    const controlPin = Promise.withResolvers<void>();
    this.#controlOperations.add(controlPin.promise);
    try {
      const actor = OpaqueId.assert(actorId);
      const sessionId = OpaqueId.assert(authenticatedSessionId);
      const input = { ...ClaimAdmittedContinuation.assert(proposed) };
      const reservation = await this.#db
        .selectFrom("ingest_reservations")
        .selectAll()
        .where("id", "=", input.reservationId)
        .where("tenant_id", "=", actor)
        .executeTakeFirst();
      if (reservation?.state !== "active" || reservation.worker_fence === null)
        return { kind: "reservation_unavailable" };
      const workerFence = reservation.worker_fence;
      return this.#withContextOwner(
        reservation,
        { deadline: performance.now() + 5000, measuredAt: performance.now() },
        async (owner: wr<OwnerDatabase>, current: r<() => boolean>) => {
          const known = await owner.db
            .transaction()
            .execute(async (trx: wr<Transaction<TenantSchema>>) =>
              readKnownAdmittedBatch(
                trx,
                actor,
                owner.name,
                input.batchId,
                workerFence,
              ),
            );
          if (known === null || !current()) return { kind: "pending_original" };
          if (
            known.batch.window_id !== input.windowId ||
            known.batch.window_identity_digest !== input.windowIdentityDigest ||
            known.batch.body_sha256 !== input.bodySha256
          )
            return { kind: "operation_conflict" };
          const stages = await owner.db
            .selectFrom("received_stage_attempts")
            .selectAll()
            .where("tenant_id", "=", actor)
            .where("database_name", "=", owner.name)
            .where("batch_id", "=", input.batchId)
            .limit(2)
            .execute();
          const stage = stages[0];
          if (stages.length !== 1 || stage === undefined)
            return { kind: "pending_original" };
          const claimed = await this.#db
            .transaction()
            .execute(async (trx: wr<Transaction<ControlSchema>>) => {
              const admission = await trx
                .selectFrom("ingest_stage_admissions")
                .selectAll()
                .where("id", "=", stage.claim_id)
                .executeTakeFirst();
              if (admission === undefined)
                return { kind: "pending_original" } as const;
              const original = IngestSocketGrant.assert(
                JSON.parse(admission.grant_payload),
              );
              const declaration = StageDeclaration.assert(
                JSON.parse(admission.declaration_payload),
              );
              if (
                original.scope.actorId !== actor ||
                original.reservationId !== known.batch.reservation_id ||
                original.workerFence !== known.batch.worker_fence ||
                ingestResourceKey(original.resource) !==
                  known.batch.resource_payload ||
                receivedScopeKey(original.scope) !==
                  known.batch.scope_payload ||
                receivedGrantKey(original) !== stage.grant_payload ||
                stage.grant_id !== original.grantId ||
                stage.socket_id !== original.socketId ||
                stage.operation_id !== declaration.operationId ||
                receivedDeclarationKey(declaration) !==
                  stage.declaration_payload ||
                admission.reservation_id !== original.reservationId ||
                admission.ticket_id !== original.grantId ||
                admission.operation_id !== declaration.operationId ||
                declaration.batchId !== input.batchId ||
                declaration.scopeId !== known.batch.scope_id ||
                declaration.windowId !== input.windowId ||
                declaration.windowIdentityDigest !==
                  input.windowIdentityDigest ||
                declaration.bodySha256 !== input.bodySha256 ||
                declaration.bodyBytes !== known.batch.body_bytes ||
                declaration.observationCount !==
                  known.batch.observation_count ||
                declaration.windowAfter !== known.batch.window_after ||
                declaration.windowThrough !== known.batch.window_through ||
                declaration.subsetAfter !== known.batch.subset_after ||
                declaration.subsetThrough !== known.batch.subset_through ||
                declaration.encoderVersion !== known.batch.encoder_version ||
                declaration.leaseId !== known.batch.lease_id ||
                declaration.leaseGeneration !== known.batch.lease_generation
              )
                return { kind: "operation_conflict" } as const;
              const oldReservation = await trx
                .selectFrom("ingest_reservations")
                .selectAll()
                .where("id", "=", original.reservationId)
                .executeTakeFirst();
              const replacement = await trx
                .selectFrom("ingest_replacements")
                .selectAll()
                .where("reservation_id", "=", original.reservationId)
                .executeTakeFirst();
              if (
                oldReservation?.state !== "retired" ||
                oldReservation.tenant_id !== actor ||
                oldReservation.worker_fence !== original.workerFence ||
                oldReservation.resource_payload !==
                  known.batch.resource_payload ||
                replacement?.phase !== "complete" ||
                replacement.tenant_id !== actor ||
                replacement.owner_database_name !== owner.name ||
                replacement.old_resource_payload !==
                  known.batch.resource_payload ||
                replacement.old_worker_fence !== original.workerFence ||
                replacement.tenant_terminal_generation !==
                  original.workerFence ||
                replacement.tenant_terminal_digest === null ||
                replacement.destroy_verified_at === null ||
                replacement.old_destruction_receipt_id === null ||
                replacement.old_destruction_verification_digest === null ||
                replacement.candidate_resource_payload === null ||
                replacement.candidate_clean_receipt_id === null ||
                replacement.candidate_verification_digest === null ||
                replacement.candidate_verified_at === null ||
                replacement.completed_at === null
              )
                return { kind: "pending_original" } as const;
              const accepted = await trx
                .selectFrom("batch_terminal_acceptances")
                .select("acceptance_id")
                .where("owner_tenant_id", "=", actor)
                .where("batch_id", "=", input.batchId)
                .executeTakeFirst();
              if (accepted !== undefined)
                return { kind: "already_terminal" } as const;
              const fresh = await trx
                .selectFrom("ingest_reservations")
                .selectAll()
                .where("id", "=", reservation.id)
                .executeTakeFirst();
              const slot = await trx
                .selectFrom("ingest_worker_slots")
                .selectAll()
                .where("id", "=", reservation.slot_id)
                .executeTakeFirst();
              if (
                !current() ||
                fresh?.state !== "active" ||
                fresh.tenant_id !== actor ||
                fresh.worker_fence !== reservation.worker_fence ||
                fresh.resource_payload !== reservation.resource_payload ||
                canonicalMilliseconds(fresh.expires_at) <= Date.now() ||
                slot?.state !== "active" ||
                ingestResourceKey(slotResource(slot)) !==
                  fresh.resource_payload ||
                !(await this.#sameOwner(trx, actor, owner))
              )
                return { kind: "reservation_unavailable" } as const;
              const requests = await trx
                .selectFrom("ingest_reservation_requests")
                .selectAll()
                .where("reservation_id", "=", fresh.id)
                .limit(33)
                .execute();
              if (requests.length > 32)
                return { kind: "access_changed" } as const;
              let scope: IngestScope | null = null;
              for (const request of requests) {
                const saved = IngestScope.assert(
                  JSON.parse(request.scope_payload),
                );
                if (
                  saved.actorId !== actor ||
                  saved.sessionId !== sessionId ||
                  receivedScopeKey({
                    ...original.scope,
                    sessionId,
                    connectionGeneration: saved.connectionGeneration,
                  }) !== receivedScopeKey(saved)
                )
                  continue;
                const auth = await this.#scope(
                  trx,
                  actor,
                  sessionId,
                  scopeRequest(saved, request.operation_id),
                );
                if (
                  auth.kind === "authorized" &&
                  auth.sessionUntil > Date.now() &&
                  JSON.stringify(auth.scope) === request.scope_payload
                ) {
                  scope = auth.scope;
                  break;
                }
              }
              if (scope === null) return { kind: "access_changed" } as const;
              const group = await trx
                .selectFrom("paid_groups")
                .select("source_cache_revision")
                .where("id", "=", scope.groupId)
                .executeTakeFirst();
              if (group === undefined)
                return { kind: "access_changed" } as const;
              const prior = await trx
                .selectFrom("admitted_upload_continuations")
                .selectAll()
                .where("owner_tenant_id", "=", actor)
                .where("database_name", "=", owner.name)
                .where("batch_id", "=", input.batchId)
                .executeTakeFirst();
              const operation = await trx
                .selectFrom("admitted_upload_continuations")
                .select("continuation_id")
                .where("actor_id", "=", actor)
                .where("operation_id", "=", input.operationId)
                .executeTakeFirst();
              const scopeDigest = createHash("sha256")
                .update("telephone.continuation-original-scope.v1\0")
                .update(JSON.stringify([known.batch.scope_payload]))
                .digest("hex");
              const continuationId = createHash("sha256")
                .update("telephone.admitted-upload-continuation.v1\0")
                .update(
                  JSON.stringify([
                    actor,
                    owner.name,
                    input.batchId,
                    input.operationId,
                    scopeDigest,
                    input.bodySha256,
                    known.snapshot.member_digest,
                    fresh.id,
                    fresh.resource_payload,
                    fresh.worker_fence,
                    receivedScopeKey(scope),
                  ]),
                )
                .digest("hex");
              if (
                (prior !== undefined &&
                  prior.continuation_id !== continuationId) ||
                (operation !== undefined &&
                  operation.continuation_id !== continuationId)
              )
                return { kind: "operation_conflict" } as const;
              const attempts = await trx
                .selectFrom("group_work_attempts")
                .select("attempt_id")
                .where("owner_tenant_id", "=", actor)
                .where("work_key", "=", known.use.work_key)
                .where("group_id", "=", scope.groupId)
                .limit(2)
                .execute();
              const linkedAttempt =
                prior === undefined
                  ? undefined
                  : await trx
                      .selectFrom(
                        "admitted_upload_continuation_suggestion_attempts",
                      )
                      .select("attempt_id")
                      .where("continuation_id", "=", continuationId)
                      .executeTakeFirst();
              if (
                attempts.length !== 0 &&
                (attempts.length !== 1 ||
                  attempts[0]?.attempt_id !== linkedAttempt?.attempt_id)
              )
                return { kind: "pending_original" } as const;
              const row: ControlSchema["admitted_upload_continuations"] = {
                continuation_id: continuationId,
                owner_tenant_id: actor,
                database_name: owner.name,
                batch_id: input.batchId,
                operation_id: input.operationId,
                original_scope_digest: scopeDigest,
                original_reservation_id: original.reservationId,
                original_resource_payload: known.batch.resource_payload,
                original_worker_fence: original.workerFence,
                window_identity_digest: input.windowIdentityDigest,
                body_sha256: input.bodySha256,
                body_bytes: known.batch.body_bytes,
                observation_count: known.batch.observation_count,
                member_digest: known.snapshot.member_digest,
                actor_id: actor,
                session_id: sessionId,
                group_id: scope.groupId,
                assignment_id: scope.assignmentId,
                assignment_epoch: scope.assignmentEpoch,
                access_revision: scope.accessRevision,
                rule_revision: scope.ruleRevision,
                source_link_id: scope.sourceLinkId,
                connection_generation: scope.connectionGeneration,
                link_epoch: scope.linkEpoch,
                reservation_id: fresh.id,
                resource_payload: fresh.resource_payload,
                worker_fence: workerFence,
                created_at: prior?.created_at ?? new Date().toISOString(),
              };
              if (original.workerFence >= workerFence || !current())
                return { kind: "reservation_unavailable" } as const;
              if (prior === undefined)
                await trx
                  .insertInto("admitted_upload_continuations")
                  .values(row)
                  .execute();
              else if (
                Object.keys(row).some(
                  (key: string) =>
                    Reflect.get(prior, key) !== Reflect.get(row, key),
                )
              )
                return { kind: "operation_conflict" } as const;
              if (!current()) throw new Error("Continuation claim expired");
              return {
                kind: "bound",
                row,
                original,
                declaration,
                resource: slotResource(slot),
                until: fresh.expires_at,
                sourceCacheRevision: group.source_cache_revision,
              } as const;
            });
          if (claimed.kind !== "bound") return claimed;
          const row = claimed.row;
          const priorLink = await owner.db
            .selectFrom("received_batch_continuations")
            .select("source_cache_revision")
            .where("continuation_id", "=", row.continuation_id)
            .executeTakeFirst();
          const recorded = await owner.writer.recordKnownBatchContinuation(
            {
              continuation_id: row.continuation_id,
              tenant_id: actor,
              database_name: owner.name,
              batch_id: row.batch_id,
              reservation_id: row.original_reservation_id,
              resource_payload: row.original_resource_payload,
              original_worker_fence: row.original_worker_fence,
              execution_reservation_id: row.reservation_id,
              execution_resource_payload: row.resource_payload,
              execution_worker_fence: row.worker_fence,
              original_scope_digest: row.original_scope_digest,
              window_identity_digest: row.window_identity_digest,
              body_sha256: row.body_sha256,
              member_digest: row.member_digest,
              snapshot_id: known.snapshot.snapshot_id,
              member_index: 0,
              work_key: known.use.work_key,
              extraction_receipt_id: known.extractionReceiptId,
              classification_receipt_id: known.classification.receipt_id,
              actor_id: actor,
              group_id: row.group_id,
              assignment_id: row.assignment_id,
              assignment_epoch: row.assignment_epoch,
              access_revision: row.access_revision,
              rule_revision: row.rule_revision,
              source_cache_revision:
                priorLink?.source_cache_revision ?? claimed.sourceCacheRevision,
              created_at: row.created_at,
            },
            claimed.original.scope,
            current,
          );
          if (recorded.kind === "conflict" || !current())
            return { kind: "pending_original" };
          return ClaimAdmittedContinuationResult.assert({
            kind: "claimed",
            continuationId: row.continuation_id,
            batchId: known.batch.batch_id,
            scopeId: known.batch.scope_id,
            windowId: known.batch.window_id,
            windowAfter: known.batch.window_after,
            windowThrough: known.batch.window_through,
            windowIdentityDigest: row.window_identity_digest,
            subsetAfter: known.batch.subset_after,
            subsetThrough: known.batch.subset_through,
            encoderVersion: known.batch.encoder_version,
            bodySha256: row.body_sha256,
            bodyBytes: row.body_bytes,
            observationCount: row.observation_count,
            reservationId: row.reservation_id,
            workerFence: row.worker_fence,
            reservationUntil: claimed.until,
            resource: claimed.resource,
          });
        },
      );
    } finally {
      this.#controlOperations.delete(controlPin.promise);
      controlPin.resolve();
    }
  }

  async issueTicket(
    actorId: string,
    authenticatedSessionId: string,
    proposed: r<IssueIngestTicket>,
  ): Promise<IssueIngestTicketResult | { kind: "unauthorized" }> {
    if (this.#closed || this.#closing !== null)
      return { kind: "reservation_unavailable" };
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
    if (this.#closed || this.#closing !== null)
      return { kind: "reservation_unavailable" };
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

  async #continuationGrant(
    slot: r<Slot>,
    owner: wr<OwnerDatabase>,
    continuationId: string,
    batchId: string,
    grantId: string,
    socketId: string,
    ownedCurrent: r<() => boolean>,
    deadline: number,
  ): Promise<ContinuationGrant | IngestDenial> {
    let firstCapability = owner.continuationExecutions.get(continuationId);
    const retryCurrent = (delay = 0): boolean => {
      const capability = owner.continuationExecutions.get(continuationId);
      if (firstCapability === undefined && capability !== undefined)
        firstCapability = capability;
      return (
        ownedCurrent() &&
        !this.#closed &&
        this.#closing === null &&
        !owner.retiring &&
        capability === firstCapability &&
        performance.now() + delay <
          Math.min(deadline, capability?.deadline ?? Infinity)
      );
    };
    if (!retryCurrent()) return { kind: "lease_expired" };
    const stages = await owner.db
      .selectFrom("received_stage_attempts")
      .selectAll()
      .where("database_name", "=", owner.name)
      .where("batch_id", "=", batchId)
      .limit(2)
      .execute();
    const stage = stages[0];
    if (stages.length !== 1 || stage === undefined)
      return { kind: "batch_conflict" };
    let control: Omit<ContinuationGrant, "tenant"> | IngestDenial;
    for (let retry = 0; ; retry++) {
      if (!retryCurrent()) return { kind: "lease_expired" };
      let callbackEntered = false;
      try {
        control = await this.#db
          .transaction()
          .execute(
            async (
              trx: wr<Transaction<ControlSchema>>,
            ): Promise<Omit<ContinuationGrant, "tenant"> | IngestDenial> => {
              callbackEntered = true;
              if (!retryCurrent()) return { kind: "lease_expired" };
              const auth = await this.#socketGrant(
                trx,
                slot,
                grantId,
                socketId,
              );
              if (auth.kind !== "authorized") return auth;
              const grant = auth.grant;
              const link = await trx
                .selectFrom("admitted_upload_continuations")
                .selectAll()
                .where("continuation_id", "=", continuationId)
                .executeTakeFirst();
              if (
                link === undefined ||
                link.batch_id !== batchId ||
                link.owner_tenant_id !== grant.scope.actorId ||
                link.database_name !== owner.name ||
                link.actor_id !== grant.scope.actorId ||
                link.session_id !== grant.scope.sessionId ||
                link.reservation_id !== grant.reservationId ||
                link.resource_payload !== ingestResourceKey(grant.resource) ||
                link.worker_fence !== grant.workerFence ||
                link.group_id !== grant.scope.groupId ||
                link.assignment_id !== grant.scope.assignmentId ||
                link.assignment_epoch !== grant.scope.assignmentEpoch ||
                link.access_revision !== grant.scope.accessRevision ||
                link.rule_revision !== grant.scope.ruleRevision ||
                link.source_link_id !== grant.scope.sourceLinkId ||
                link.connection_generation !==
                  grant.scope.connectionGeneration ||
                link.link_epoch !== grant.scope.linkEpoch
              )
                return { kind: "batch_conflict" };
              const admission = await trx
                .selectFrom("ingest_stage_admissions")
                .selectAll()
                .where("id", "=", stage.claim_id)
                .executeTakeFirst();
              if (admission === undefined) return { kind: "batch_conflict" };
              const original = IngestSocketGrant.assert(
                JSON.parse(admission.grant_payload),
              );
              const declaration = StageDeclaration.assert(
                JSON.parse(admission.declaration_payload),
              );
              if (
                original.reservationId !== link.original_reservation_id ||
                original.workerFence !== link.original_worker_fence ||
                ingestResourceKey(original.resource) !==
                  link.original_resource_payload ||
                stage.tenant_id !== grant.scope.actorId ||
                stage.grant_id !== original.grantId ||
                stage.socket_id !== original.socketId ||
                stage.operation_id !== declaration.operationId ||
                admission.ticket_id !== original.grantId ||
                admission.reservation_id !== original.reservationId ||
                admission.operation_id !== declaration.operationId ||
                receivedGrantKey(original) !== stage.grant_payload ||
                receivedDeclarationKey(declaration) !==
                  stage.declaration_payload ||
                declaration.batchId !== batchId ||
                declaration.bodySha256 !== link.body_sha256 ||
                declaration.bodyBytes !== link.body_bytes ||
                declaration.observationCount !== link.observation_count ||
                declaration.windowIdentityDigest !==
                  link.window_identity_digest ||
                createHash("sha256")
                  .update("telephone.continuation-original-scope.v1\0")
                  .update(JSON.stringify([receivedScopeKey(original.scope)]))
                  .digest("hex") !== link.original_scope_digest ||
                receivedScopeKey({
                  ...original.scope,
                  sessionId: grant.scope.sessionId,
                  connectionGeneration: grant.scope.connectionGeneration,
                }) !== receivedScopeKey(grant.scope)
              )
                return { kind: "batch_conflict" };
              if (!retryCurrent()) return { kind: "lease_expired" };
              return {
                kind: "authorized",
                grant,
                link,
                original,
                declaration,
                originalAdmissionId: admission.id,
                sessionUntil: auth.sessionUntil,
              };
            },
          );
        break;
      } catch (error) {
        if (
          !(
            error instanceof Error &&
            "code" in error &&
            error.code === "SQLITE_BUSY"
          ) ||
          callbackEntered
        )
          throw error;
        if (retry === 4) return { kind: "reservation_unavailable" };
        const delay = 25 * (retry + 1);
        if (!retryCurrent(delay)) return { kind: "lease_expired" };
        await Bun.sleep(delay);
      }
    }
    if (control.kind !== "authorized") return control;
    if (!retryCurrent()) return { kind: "lease_expired" };
    const { grant, link } = control;
    const tenant = await owner.db
      .transaction()
      .execute(async (tenantTrx: wr<Transaction<TenantSchema>>) =>
        checkKnownBatchContinuation(tenantTrx, continuationId, grant),
      );
    if (
      tenant === null ||
      tenant.link.original_scope_digest !== link.original_scope_digest ||
      tenant.link.reservation_id !== link.original_reservation_id ||
      tenant.link.resource_payload !== link.original_resource_payload ||
      tenant.link.original_worker_fence !== link.original_worker_fence ||
      tenant.link.window_identity_digest !== link.window_identity_digest ||
      tenant.link.body_sha256 !== link.body_sha256 ||
      tenant.link.member_digest !== link.member_digest ||
      tenant.link.created_at !== link.created_at ||
      tenant.known.batch.body_bytes !== link.body_bytes ||
      tenant.known.batch.observation_count !== link.observation_count
    )
      return { kind: "batch_conflict" };
    let fresh: { sessionUntil: number } | null;
    for (let retry = 0; ; retry++) {
      if (!retryCurrent()) return { kind: "lease_expired" };
      let callbackEntered = false;
      try {
        fresh = await this.#db
          .transaction()
          .execute(async (trx: wr<Transaction<ControlSchema>>) => {
            callbackEntered = true;
            if (!retryCurrent()) return null;
            const checked = await this.#currentContinuationGrant(
              trx,
              slot,
              control,
            );
            return retryCurrent() ? checked : null;
          });
        break;
      } catch (error) {
        if (
          !(
            error instanceof Error &&
            "code" in error &&
            error.code === "SQLITE_BUSY"
          ) ||
          callbackEntered
        )
          throw error;
        if (retry === 4) return { kind: "reservation_unavailable" };
        const delay = 25 * (retry + 1);
        if (!retryCurrent(delay)) return { kind: "lease_expired" };
        await Bun.sleep(delay);
      }
    }
    if (fresh === null) return { kind: "reservation_unavailable" };
    return {
      ...control,
      sessionUntil: Math.min(control.sessionUntil, fresh.sessionUntil),
      tenant,
    };
  }

  async #currentContinuationGrant(
    trx: wr<Transaction<ControlSchema>>,
    slot: r<Slot>,
    verified: r<Omit<ContinuationGrant, "tenant">>,
  ): Promise<{ sessionUntil: number } | null> {
    const current = await this.#socketGrant(
      trx,
      slot,
      verified.grant.grantId,
      verified.grant.socketId,
    );
    if (
      current.kind !== "authorized" ||
      receivedGrantKey(current.grant) !== receivedGrantKey(verified.grant)
    )
      return null;
    const link = await trx
      .selectFrom("admitted_upload_continuations")
      .selectAll()
      .where("continuation_id", "=", verified.link.continuation_id)
      .executeTakeFirst();
    const stage = await trx
      .selectFrom("ingest_stage_admissions")
      .selectAll()
      .where("id", "=", verified.originalAdmissionId)
      .executeTakeFirst();
    return link !== undefined &&
      stage !== undefined &&
      JSON.stringify(link) === JSON.stringify(verified.link) &&
      stage.reservation_id === verified.original.reservationId &&
      stage.ticket_id === verified.original.grantId &&
      stage.operation_id === verified.declaration.operationId &&
      receivedGrantKey(
        IngestSocketGrant.assert(JSON.parse(stage.grant_payload)),
      ) === receivedGrantKey(verified.original) &&
      receivedDeclarationKey(
        StageDeclaration.assert(JSON.parse(stage.declaration_payload)),
      ) === receivedDeclarationKey(verified.declaration)
      ? { sessionUntil: current.sessionUntil }
      : null;
  }

  async admitSavedUploadContinuation(
    credential: string,
    proposed: r<AdmitSavedUploadContinuation>,
  ): Promise<AdmitSavedUploadContinuationResult> {
    const entered = performance.now();
    if (this.#closed || this.#closing !== null)
      return { kind: "reservation_unavailable" };
    const input = AdmitSavedUploadContinuation.assert(
      JSON.parse(JSON.stringify(proposed)),
    );
    const continuationId =
      input.kind === "bind_saved_upload"
        ? input.frame.continuationId
        : input.continuationId;
    const batchId =
      input.kind === "bind_saved_upload" ? input.frame.batchId : input.batchId;
    const leaseId =
      input.kind === "bind_saved_upload" ? input.frame.leaseId : input.leaseId;
    const leaseGeneration =
      input.kind === "bind_saved_upload"
        ? input.frame.leaseGeneration
        : input.leaseGeneration;
    const controlPin = Promise.withResolvers<void>();
    this.#controlOperations.add(controlPin.promise);
    try {
      const slot = await this.#authenticatedSlot(credential);
      if (slot?.state !== "active") return { kind: "reservation_unavailable" };
      const reservation = await this.#db
        .selectFrom("ingest_tickets as ticket")
        .innerJoin(
          "ingest_reservations as reservation",
          "reservation.id",
          "ticket.reservation_id",
        )
        .selectAll("reservation")
        .where("ticket.id", "=", input.grantId)
        .where("ticket.socket_id", "=", input.socketId)
        .where("reservation.slot_id", "=", slot.id)
        .executeTakeFirst();
      if (reservation === undefined) return { kind: "reservation_unavailable" };
      const operationDeadline = entered + 5000;
      const execution: { current: (() => boolean) | null } = { current: null };
      const result = await this.#withContextOwner(
        reservation,
        { deadline: operationDeadline, measuredAt: entered },
        async (
          owner: wr<OwnerDatabase>,
          ownedCurrent: r<() => boolean>,
        ): Promise<AdmitSavedUploadContinuationResult> => {
          const authorized = await this.#continuationGrant(
            slot,
            owner,
            continuationId,
            batchId,
            input.grantId,
            input.socketId,
            ownedCurrent,
            Math.min(
              operationDeadline,
              input.kind === "bind_saved_upload"
                ? entered + input.leaseRemainingMs
                : operationDeadline,
            ),
          );
          if (authorized.kind !== "authorized")
            return {
              kind:
                authorized.kind === "batch_conflict" ||
                authorized.kind === "lease_expired"
                  ? authorized.kind
                  : "reservation_unavailable",
            };
          const { grant, link, original, declaration } = authorized;
          if (
            input.kind === "bind_saved_upload" &&
            (input.frame.operationId !== link.operation_id ||
              input.frame.bodySha256 !== link.body_sha256)
          )
            return { kind: "operation_conflict" };
          const checked = authorized.tenant;
          const tenantSocket = await owner.db
            .selectFrom("received_batch_continuation_sockets")
            .selectAll()
            .where("continuation_id", "=", continuationId)
            .executeTakeFirst();
          let bound: {
            capability: ContinuationExecutionCapability;
            current: () => boolean;
            createdAt: string;
          } | null = null;
          let firstCapability =
            owner.continuationExecutions.get(continuationId);
          const retryCurrent = (delay = 0): boolean => {
            const capability = owner.continuationExecutions.get(continuationId);
            if (firstCapability === undefined && capability !== undefined)
              firstCapability = capability;
            const until = Math.min(
              operationDeadline,
              capability?.deadline ??
                (input.kind === "bind_saved_upload"
                  ? entered + input.leaseRemainingMs
                  : entered),
            );
            return (
              ownedCurrent() &&
              !this.#closed &&
              this.#closing === null &&
              !owner.retiring &&
              this.#owners.get(grant.reservationId) === owner &&
              capability === firstCapability &&
              performance.now() + delay < until
            );
          };
          for (let retry = 0; ; retry++) {
            if (!retryCurrent()) return { kind: "lease_expired" };
            let callbackEntered = false;
            try {
              bound = await this.#db
                .transaction()
                .execute(async (trx: wr<Transaction<ControlSchema>>) => {
                  callbackEntered = true;
                  const auth = await this.#currentContinuationGrant(
                    trx,
                    slot,
                    authorized,
                  );
                  if (
                    auth === null ||
                    !ownedCurrent() ||
                    this.#closing !== null
                  )
                    return null;
                  const socket = await trx
                    .selectFrom("admitted_upload_continuation_sockets")
                    .selectAll()
                    .where("continuation_id", "=", continuationId)
                    .executeTakeFirst();
                  let capability =
                    owner.continuationExecutions.get(continuationId);
                  if (capability === undefined) {
                    if (
                      input.kind !== "bind_saved_upload" ||
                      socket !== undefined ||
                      tenantSocket !== undefined ||
                      owner.continuationExecutions.size >= 64
                    )
                      return null;
                    const now = performance.now();
                    const wall = Date.now();
                    const fixedDeadline = Math.min(
                      entered + input.leaseRemainingMs,
                      now + auth.sessionUntil - wall,
                      now + canonicalMilliseconds(grant.socketUntil) - wall,
                      now +
                        canonicalMilliseconds(grant.reservationUntil) -
                        wall,
                    );
                    if (
                      !Number.isFinite(fixedDeadline) ||
                      fixedDeadline <= now ||
                      !ownedCurrent() ||
                      this.#closing !== null
                    )
                      return null;
                    capability = {
                      reservationId: grant.reservationId,
                      resourcePayload: ingestResourceKey(grant.resource),
                      workerFence: grant.workerFence,
                      grantId: grant.grantId,
                      socketId: grant.socketId,
                      leaseId,
                      leaseGeneration,
                      deadline: fixedDeadline,
                    };
                    // No await separates the first identity check and installation.
                    owner.continuationExecutions.set(
                      continuationId,
                      capability,
                    );
                  }
                  const current = (): boolean =>
                    ownedCurrent() &&
                    this.#closing === null &&
                    owner.continuationExecutions.get(continuationId) ===
                      capability &&
                    performance.now() < capability.deadline &&
                    performance.now() < operationDeadline;
                  if (
                    !current() ||
                    capability.reservationId !== grant.reservationId ||
                    capability.resourcePayload !==
                      ingestResourceKey(grant.resource) ||
                    capability.workerFence !== grant.workerFence ||
                    capability.grantId !== grant.grantId ||
                    capability.socketId !== grant.socketId ||
                    capability.leaseId !== leaseId ||
                    capability.leaseGeneration !== leaseGeneration
                  )
                    return null;
                  if (
                    socket !== undefined &&
                    (socket.grant_id !== grant.grantId ||
                      socket.socket_id !== grant.socketId ||
                      socket.lease_id !== leaseId ||
                      socket.lease_generation !== leaseGeneration)
                  )
                    return null;
                  if (
                    input.kind === "verify_saved_body" &&
                    socket === undefined
                  )
                    return null;
                  const createdAt =
                    socket?.created_at ?? new Date().toISOString();
                  if (socket === undefined) {
                    await trx
                      .insertInto("admitted_upload_continuation_sockets")
                      .values({
                        continuation_id: continuationId,
                        grant_id: grant.grantId,
                        socket_id: grant.socketId,
                        lease_id: leaseId,
                        lease_generation: leaseGeneration,
                        created_at: createdAt,
                      })
                      .execute();
                    if (!current())
                      throw new Error("Continuation execution expired");
                  }
                  if (!current())
                    throw new Error("Continuation execution expired");
                  return { capability, current, createdAt };
                });
              break;
            } catch (error) {
              if (
                !(
                  error instanceof Error &&
                  "code" in error &&
                  error.code === "SQLITE_BUSY"
                ) ||
                callbackEntered
              )
                throw error;
              if (retry === 4) return { kind: "reservation_unavailable" };
              const delay = 25 * (retry + 1);
              if (!retryCurrent(delay)) return { kind: "lease_expired" };
              await Bun.sleep(delay);
            }
          }
          if (bound === null || !bound.current())
            return { kind: "lease_expired" };
          execution.current = bound.current;
          if (input.kind === "bind_saved_upload") {
            const recorded = await owner.writer.recordBatchContinuationSocket(
              continuationId,
              grant,
              {
                leaseId,
                generation: leaseGeneration,
                remainingMs: Math.max(
                  1,
                  Math.min(
                    30_000,
                    Math.floor(bound.capability.deadline - performance.now()),
                  ),
                ),
              },
              bound.createdAt,
              bound.current,
            );
            if (recorded.kind === "conflict" || !bound.current())
              return { kind: "lease_expired" };
          } else if (
            tenantSocket === undefined ||
            tenantSocket.grant_id !== grant.grantId ||
            tenantSocket.socket_id !== grant.socketId ||
            tenantSocket.lease_id !== leaseId ||
            tenantSocket.lease_generation !== leaseGeneration
          )
            return { kind: "batch_conflict" };
          const batch = checked.known.batch;
          const metadata = {
            batchId: batch.batch_id,
            scopeId: batch.scope_id,
            windowId: batch.window_id,
            windowAfter: batch.window_after,
            windowThrough: batch.window_through,
            windowIdentityDigest: batch.window_identity_digest,
            subsetAfter: batch.subset_after,
            subsetThrough: batch.subset_through,
            encoderVersion: declaration.encoderVersion,
            bodySha256: batch.body_sha256,
            bodyBytes: batch.body_bytes,
            observationCount: batch.observation_count,
          };
          const memberDigest = createHash("sha256")
            .update(
              terminalMemberBytes([
                terminalReceivedMember(checked.known.member),
              ]),
            )
            .digest("hex");
          if (input.kind === "verify_saved_body") {
            if (
              input.bodySha256 !== batch.body_sha256 ||
              input.bodyBytes !== batch.body_bytes ||
              input.observationCount !== batch.observation_count ||
              input.memberDigest !== memberDigest
            )
              return { kind: "batch_conflict" };
            if (!bound.current()) return { kind: "lease_expired" };
            return {
              kind: "saved_body_received",
              continuationId,
              batchId,
              bodySha256: batch.body_sha256,
              workerFence: grant.workerFence,
            };
          }
          const lookup = LookupIngestTerminal.assert({
            registrationId: original.scope.registrationId,
            sourceLinkId: original.scope.sourceLinkId,
            ownerConnectionId: original.scope.ownerConnectionId,
            localConnectionId: original.scope.connectionId,
            connectionGeneration: original.scope.connectionGeneration,
            linkEpoch: original.scope.linkEpoch,
            batchId,
            windowId: batch.window_id,
            windowIdentityDigest: batch.window_identity_digest,
            bodySha256: batch.body_sha256,
          });
          const result = AdmittedContinuationAuthority.assert({
            kind: "continuation_ready",
            ...metadata,
            continuationId,
            lookupDigest: createHash("sha256")
              .update(terminalLookupBytes(lookup))
              .digest("hex"),
            bindingDigest: createHash("sha256")
              .update(
                terminalBindingBytes({
                  scope: original.scope,
                  reservationId: original.reservationId,
                  workerFence: original.workerFence,
                  declaration: {
                    ...metadata,
                    leaseId: declaration.leaseId,
                    leaseGeneration: declaration.leaseGeneration,
                  },
                }),
              )
              .digest("hex"),
            memberDigest,
            executionDigest: createHash("sha256")
              .update("telephone.continuation-execution.v1\0")
              .update(
                JSON.stringify([
                  continuationId,
                  receivedGrantKey(grant),
                  leaseId,
                  leaseGeneration,
                ]),
              )
              .digest("hex"),
          });
          return bound.current() ? result : { kind: "lease_expired" };
        },
      );
      if (
        (result.kind === "continuation_ready" ||
          result.kind === "saved_body_received") &&
        (execution.current === null || !execution.current())
      )
        return { kind: "lease_expired" };
      return result;
    } finally {
      this.#controlOperations.delete(controlPin.promise);
      controlPin.resolve();
    }
  }

  async authorizeSocket(
    credential: string,
    grantId: string,
    socketId: string,
  ): Promise<IngestSocketGrant | IngestDenial> {
    if (this.#closed || this.#closing !== null)
      return { kind: "reservation_unavailable" };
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
    if (this.#closed || this.#closing !== null)
      return { kind: "reservation_unavailable" };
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
    if (this.#closed || this.#closing !== null)
      return { kind: "reservation_unavailable" };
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
    if (this.#closed || this.#closing !== null)
      return { kind: "reservation_unavailable" };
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

  async #observedGroupMaterial(
    owner: wr<OwnerDatabase>,
    grant: r<IngestSocketGrant>,
    workKey: string,
    classificationReceiptId: string,
  ): Promise<ObservedGroupMaterial | null> {
    const work = await owner.db
      .selectFrom("extraction_work_seals")
      .selectAll()
      .where("work_key", "=", workKey)
      .executeTakeFirst();
    if (
      work === undefined ||
      work.tenant_id !== grant.scope.actorId ||
      work.database_name !== owner.name
    )
      return null;
    const verified = await owner.db
      .transaction()
      .execute(
        async (trx: wr<Transaction<TenantSchema>>) =>
          (await checkObservedWorkSources(trx, workKey, grant.workerFence)) &&
          (await readVerifiedExtractionOutcome(trx, workKey)).kind ===
            "complete",
      );
    if (!verified) return null;
    const source = await owner.db
      .selectFrom("extraction_work_sources as work_source")
      .innerJoin(
        "source_refs as source",
        "source.id",
        "work_source.source_ref_id",
      )
      .innerJoin(
        "source_heads as head",
        "head.message_key",
        "source.message_key",
      )
      .innerJoin(
        "source_parent_heads as parent",
        "parent.parent_key",
        "source.parent_key",
      )
      .innerJoin(
        "replyable_messages as replyable",
        "replyable.message_key",
        "source.parent_key",
      )
      .select([
        "source.id",
        "replyable.replyable",
        "work_source.parent_generation",
        "work_source.normalized_content_digest",
      ])
      .where("work_source.work_key", "=", workKey)
      .where("work_source.role", "=", "source")
      .where("source.status", "=", "present")
      .where("parent.status", "=", "active")
      .whereRef("head.current_source_ref_id", "=", "source.id")
      .whereRef("parent.generation", "=", "work_source.parent_generation")
      .executeTakeFirst();
    if (source === undefined) return null;
    const classified = await owner.db
      .selectFrom("classification_receipts as receipt")
      .innerJoin(
        "classification_attempts as attempt",
        "attempt.attempt_id",
        "receipt.attempt_id",
      )
      .select("receipt.receipt_id")
      .where("receipt.receipt_id", "=", classificationReceiptId)
      .where("receipt.source_ref_id", "=", source.id)
      .where("attempt.state", "=", "known")
      .where("attempt.result_kind", "=", "ready")
      .whereRef("receipt.source_ref_id", "=", "attempt.source_ref_id")
      .whereRef(
        "receipt.classification_revision",
        "=",
        "attempt.classification_revision",
      )
      .whereRef("receipt.model_revision", "=", "attempt.model_revision")
      .whereRef("receipt.prompt_revision", "=", "attempt.prompt_revision")
      .whereRef("receipt.input_digest", "=", "attempt.input_digest")
      .executeTakeFirst();
    if (classified === undefined) return null;
    const assignments = await this.#db
      .selectFrom("chat_assignments as assignment")
      .innerJoin(
        "owner_chat_bindings as chat",
        "chat.chat_key",
        "assignment.chat_key",
      )
      .select([
        "assignment.id",
        "assignment.owner_tenant_id",
        "assignment.epoch",
        "assignment.chat_key",
        "chat.network",
        "chat.account_id",
        "chat.realm_id",
        "chat.conversation_id",
      ])
      .where("assignment.group_id", "=", grant.scope.groupId)
      .where("assignment.active", "=", 1)
      .whereRef("chat.owner_tenant_id", "=", "assignment.owner_tenant_id")
      .orderBy("assignment.id")
      .limit(9)
      .execute();
    if (
      assignments.length < 1 ||
      assignments.length > 8 ||
      assignments.some(
        (assignment: r<(typeof assignments)[number]>) =>
          assignment.owner_tenant_id !== grant.scope.actorId,
      )
    )
      return null;
    const reads = new Set<Promise<void>>();
    let window: Awaited<ReturnType<typeof readGroupCandidateWindow>>;
    try {
      window = await readGroupCandidateWindow(
        this.#db,
        async (
          tenantId: string,
          databaseName: string,
        ): Promise<Kysely<TenantSchema>> => {
          if (
            tenantId !== grant.scope.actorId ||
            databaseName !== owner.name ||
            owner.retiring ||
            this.#closed
          )
            throw new Error("Observed group owner unavailable");
          return owner.db;
        },
        grant.scope.actorId,
        grant.scope.groupId,
        null,
        Date.now() + 5000,
        reads,
      );
    } finally {
      while (reads.size !== 0) await Promise.allSettled([...reads]);
    }
    if (
      window.kind !== "candidates" ||
      window.next !== null ||
      window.scope.accessRevision !== grant.scope.accessRevision ||
      window.coverage.knownChats !== assignments.length ||
      window.coverage.readyChats !== assignments.length ||
      window.coverage.visitedChats !== assignments.length ||
      window.coverage.readChats !== assignments.length ||
      window.coverage.unavailableChats !== 0 ||
      window.coverage.unvisitedChats !== 0 ||
      window.coverage.furtherMemoryPages !== 0 ||
      window.coverage.overBudgetChats !== 0
    )
      return null;
    const chats = assignments.map(
      (assignment: r<(typeof assignments)[number]>) =>
        CanonicalChatRef.assert({
          network: assignment.network,
          accountId: assignment.account_id,
          conversationId: assignment.conversation_id,
          ...(assignment.realm_id === null
            ? {}
            : { realmId: assignment.realm_id }),
        }),
    );
    const heads = await readObservedChatMemoryHeads(owner.db, chats);
    if (
      heads === null ||
      heads.some((head: r<(typeof heads)[number]>, index: number) => {
        const assignment = assignments[index];
        const candidates = window.candidates.filter(
          (item: r<(typeof window.candidates)[number]>) =>
            item.assignmentId === assignment?.id,
        );
        return (
          candidates.length !== head.memories.length ||
          candidates.some(
            (candidate: r<(typeof candidates)[number]>, memoryIndex: number) =>
              candidate.assignmentEpoch !== assignment?.epoch ||
              candidate.ownerTenantId !== assignment?.owner_tenant_id ||
              canonicalChatKey(candidate.chat) !==
                canonicalChatKey(head.chat) ||
              candidate.memory.id !== head.memories[memoryIndex]?.memoryId ||
              observedMemoryProjectionDigest(candidate.memory) !==
                head.memories[memoryIndex]?.projectionDigest,
          )
        );
      })
    )
      return null;
    const target = {
      groupId: grant.scope.groupId,
      targetKey: `v1:${createHash("sha256")
        .update("telephone.group-target.v1\0")
        .update(
          JSON.stringify([
            grant.scope.groupId,
            grant.scope.actorId,
            canonicalChatKey(grant.scope.chat),
            source.id,
          ]),
        )
        .digest("hex")}`,
      mappings: [
        {
          ownerTenantId: grant.scope.actorId,
          chatKey: canonicalChatKey(grant.scope.chat),
          sourceRefId: source.id,
        },
      ],
      sourceRevision: createHash("sha256")
        .update("telephone.observed-suggestion-source.v1\0")
        .update(
          JSON.stringify([
            source.id,
            source.parent_generation,
            source.normalized_content_digest,
          ]),
        )
        .digest("hex"),
      contextRevision: work.context_material_digest,
      memoryRevision: createHash("sha256")
        .update("telephone.observed-suggestion-memory.v2\0")
        .update(
          JSON.stringify(
            heads.map((head: r<(typeof heads)[number]>) => [
              canonicalChatKey(head.chat),
              head.memories.map((memory: r<(typeof head.memories)[number]>) => [
                memory.memoryId,
                memory.projectionDigest,
                memory.headDigest,
              ]),
            ]),
          ),
        )
        .digest("hex"),
      modelRevision: OPENAI_SUGGESTION_MODEL,
      promptRevision: OPENAI_SUGGESTION_PROMPT,
      replyLanguage: "the language of the target message",
    };
    const materialDigest = createHash("sha256")
      .update("telephone.observed-group-material.v2\0")
      .update(
        JSON.stringify([
          workKey,
          classificationReceiptId,
          source.replyable === 1,
          [
            target.groupId,
            target.targetKey,
            target.mappings.map(
              (mapping: r<(typeof target.mappings)[number]>) => [
                mapping.ownerTenantId,
                mapping.chatKey,
                mapping.sourceRefId,
              ],
            ),
            target.sourceRevision,
            target.contextRevision,
            target.memoryRevision,
            target.modelRevision,
            target.promptRevision,
            target.replyLanguage,
          ],
          [
            window.scope.actorId,
            window.scope.groupId,
            window.scope.accessRevision,
            window.candidates.map(
              (candidate: r<(typeof window.candidates)[number]>) => [
                candidate.assignmentId,
                candidate.assignmentEpoch,
                candidate.ownerTenantId,
                canonicalChatKey(candidate.chat),
                candidate.memory.id,
                candidate.memory.content,
                candidate.memory.recordedAt,
                candidate.memory.sourceStartAt,
                candidate.memory.sourceEndAt,
                candidate.memory.extractionVersion,
                [...candidate.memory.sourceRefIds].sort(
                  (left: string, right: string) =>
                    Buffer.compare(Buffer.from(left), Buffer.from(right)),
                ),
              ],
            ),
            window.coverage.knownChats,
            window.coverage.readyChats,
            window.coverage.visitedChats,
            window.coverage.readChats,
            window.coverage.unavailableChats,
            window.coverage.unvisitedChats,
            window.coverage.furtherMemoryPages,
            window.coverage.overBudgetChats,
          ],
          heads.map((head: r<(typeof heads)[number]>) => [
            canonicalChatKey(head.chat),
            head.memories.map((memory: r<(typeof head.memories)[number]>) => [
              memory.memoryId,
              memory.projectionDigest,
              memory.headDigest,
            ]),
          ]),
        ]),
      )
      .digest("hex");
    const result = {
      kind: "group_material",
      workKey,
      classificationReceiptId,
      effectiveReplyable: source.replyable === 1,
      materialDigest,
      target,
      window,
      heads,
    };
    return ObservedGroupMaterial.allows(result)
      ? ObservedGroupMaterial.assert(result)
      : null;
  }

  async #reserveObservedSuggestion(
    trx: wr<Transaction<ControlSchema>>,
    grant: r<IngestSocketGrant>,
    material: r<ObservedGroupMaterial>,
    input: r<
      Pick<
        Extract<ObservedWorkStep, { kind: "reserve_suggestion" }>,
        "workKey" | "inputDigest" | "materialDigest" | "deadlineAt"
      >
    >,
    fundingClaimId: string,
    sourceCacheRevision: number,
    current: r<() => boolean>,
  ): Promise<
    | import("@telephone/contracts/observed-work").ObservedSuggestionAttempt
    | { kind: "pending" | "conflict" }
  > {
    if (!current()) return { kind: "pending" };
    const attemptId = createHash("sha256")
      .update("telephone.observed-group-attempt.v1\0")
      .update(
        JSON.stringify([
          grant.scope.actorId,
          input.workKey,
          grant.scope.groupId,
          grant.scope.assignmentId,
          grant.scope.assignmentEpoch,
          grant.scope.accessRevision,
          grant.scope.ruleRevision,
          sourceCacheRevision,
          input.materialDigest,
          input.inputDigest,
        ]),
      )
      .digest("hex");
    const reservedAt = new Date().toISOString();
    const currentGroup = await trx
      .selectFrom("paid_groups")
      .select("source_cache_revision")
      .where("id", "=", grant.scope.groupId)
      .executeTakeFirst();
    const barrier = await trx
      .selectFrom("source_cache_barriers as barrier")
      .innerJoin(
        "chat_assignments as assignment",
        "assignment.owner_tenant_id",
        "barrier.owner_tenant_id",
      )
      .select("barrier.operation_id")
      .where("assignment.group_id", "=", grant.scope.groupId)
      .where("assignment.active", "=", 1)
      .whereRef("assignment.chat_key", "=", "barrier.chat_key")
      .where("barrier.state", "=", "pending")
      .limit(1)
      .executeTakeFirst();
    if (
      currentGroup?.source_cache_revision !== sourceCacheRevision ||
      barrier !== undefined
    )
      return { kind: "pending" };
    const prior = await trx
      .selectFrom("group_work_attempts")
      .selectAll()
      .where("attempt_id", "=", attemptId)
      .executeTakeFirst();
    if (prior !== undefined) {
      if (
        prior.owner_tenant_id !== grant.scope.actorId ||
        prior.work_key !== input.workKey ||
        prior.group_id !== grant.scope.groupId ||
        prior.assignment_id !== grant.scope.assignmentId ||
        prior.assignment_epoch !== grant.scope.assignmentEpoch ||
        prior.access_revision !== grant.scope.accessRevision ||
        prior.rule_revision !== grant.scope.ruleRevision ||
        prior.source_cache_revision !== sourceCacheRevision ||
        prior.funding_claim_id !== fundingClaimId ||
        prior.input_digest !== input.inputDigest ||
        prior.target_key !== material.target.targetKey ||
        prior.source_revision !== material.target.sourceRevision ||
        prior.context_revision !== material.target.contextRevision ||
        prior.memory_revision !== material.target.memoryRevision ||
        prior.model_revision !== material.target.modelRevision ||
        prior.prompt_revision !== material.target.promptRevision ||
        prior.reply_language !== material.target.replyLanguage ||
        prior.provider !== (material.effectiveReplyable ? "openai" : null) ||
        (!material.effectiveReplyable &&
          (prior.state !== "not_requested" ||
            prior.result_kind !== "no_suggestion" ||
            prior.cache_revision !== 0))
      )
        return { kind: "conflict" };
      const receipt = await trx
        .selectFrom("group_suggestion_receipts")
        .select("receipt_id")
        .where("attempt_id", "=", attemptId)
        .executeTakeFirst();
      return {
        kind:
          receipt !== undefined
            ? "group_complete"
            : prior.state === "not_requested"
              ? "reserved"
              : "existing_pending",
        attemptId,
        inputDigest: input.inputDigest,
      };
    }
    if (
      input.deadlineAt <= reservedAt ||
      Date.parse(input.deadlineAt) - Date.parse(reservedAt) > 20_000
    )
      return { kind: "conflict" };
    const reserved = material.effectiveReplyable
      ? await reserveSuggestionInTransaction(
          trx,
          grant.scope.actorId,
          material.target,
        )
      : null;
    if (reserved !== null && reserved.kind !== "reserved")
      return { kind: "pending" };
    const reservation =
      reserved?.kind === "reserved" ? reserved.reservation : null;
    if (
      reservation !== null &&
      (reservation.accessRevision !== grant.scope.accessRevision ||
        reservation.sourceCacheRevision !== sourceCacheRevision ||
        reservation.assignmentId !== grant.scope.assignmentId ||
        reservation.assignmentEpoch !== grant.scope.assignmentEpoch)
    )
      throw new Error("Observed reservation authority changed");
    if (!current()) throw new Error("Observed reservation expired");
    await trx
      .insertInto("group_work_attempts")
      .values({
        attempt_id: attemptId,
        owner_tenant_id: grant.scope.actorId,
        work_key: input.workKey,
        group_id: grant.scope.groupId,
        assignment_id: grant.scope.assignmentId,
        assignment_epoch: grant.scope.assignmentEpoch,
        access_revision: grant.scope.accessRevision,
        rule_revision: grant.scope.ruleRevision,
        funding_claim_id: fundingClaimId,
        target_key: material.target.targetKey,
        cache_revision: reservation?.generation ?? 0,
        source_cache_revision: sourceCacheRevision,
        source_revision: material.target.sourceRevision,
        context_revision: material.target.contextRevision,
        memory_revision: material.target.memoryRevision,
        model_revision: material.target.modelRevision,
        prompt_revision: material.target.promptRevision,
        reply_language: material.target.replyLanguage,
        provider: material.effectiveReplyable ? "openai" : null,
        input_digest: input.inputDigest,
        reserved_at: reservedAt,
        deadline_at: input.deadlineAt,
        state: material.effectiveReplyable ? "reserved" : "not_requested",
        input_tokens: null,
        output_tokens: null,
        total_tokens: null,
        result_kind: material.effectiveReplyable ? null : "no_suggestion",
        settled_at: material.effectiveReplyable ? null : reservedAt,
      })
      .execute();
    if (!current()) throw new Error("Observed reservation expired");
    return {
      kind: "reserved",
      attemptId,
      inputDigest: input.inputDigest,
    };
  }

  async #publishObservedSuggestion(
    trx: wr<Transaction<ControlSchema>>,
    grant: r<IngestSocketGrant>,
    material: r<ObservedGroupMaterial>,
    attempt: r<Selectable<ControlSchema["group_work_attempts"]>>,
    classificationReceiptId: string,
    text: string | null,
    controlCurrent: r<
      (trx: wr<Transaction<ControlSchema>>) => Promise<boolean>
    >,
  ): Promise<ObservedGroupReceipt | { kind: "pending" }> {
    if (!(await controlCurrent(trx))) return { kind: "pending" };
    const dependencies = material.window.candidates.map(
      (candidate: r<(typeof material.window.candidates)[number]>) => ({
        ownerTenantId: candidate.ownerTenantId,
        memoryId: candidate.memory.id,
      }),
    );
    const prior = await trx
      .selectFrom("group_suggestion_receipts")
      .selectAll()
      .where("attempt_id", "=", attempt.attempt_id)
      .executeTakeFirst();
    if (prior !== undefined) {
      if (
        prior.disposition !==
        (material.effectiveReplyable ? "published" : "no_suggestion")
      )
        return { kind: "pending" };
      if (prior.disposition === "published") {
        const publication = await trx
          .selectFrom("group_suggestions as suggestion")
          .innerJoin(
            "suggestion_publications as publication",
            "publication.suggestion_id",
            "suggestion.id",
          )
          .innerJoin(
            "suggestion_slot_generations as slot",
            "slot.group_id",
            "suggestion.group_id",
          )
          .select([
            "suggestion.id",
            "suggestion.text",
            "publication.slot_generation",
          ])
          .where("suggestion.id", "=", prior.publication_id ?? "")
          .where("suggestion.group_id", "=", grant.scope.groupId)
          .where("suggestion.target_key", "=", material.target.targetKey)
          .whereRef("slot.target_key", "=", "suggestion.target_key")
          .whereRef("slot.generation", "=", "publication.slot_generation")
          .where("publication.slot_generation", "=", attempt.cache_revision)
          .where("suggestion.assignment_id", "=", grant.scope.assignmentId)
          .where(
            "suggestion.assignment_epoch",
            "=",
            grant.scope.assignmentEpoch,
          )
          .where(
            "suggestion.group_access_revision",
            "=",
            grant.scope.accessRevision,
          )
          .where(
            "suggestion.group_source_cache_revision",
            "=",
            attempt.source_cache_revision,
          )
          .where(
            "publication.source_revision",
            "=",
            material.target.sourceRevision,
          )
          .where(
            "publication.context_revision",
            "=",
            material.target.contextRevision,
          )
          .where(
            "publication.memory_revision",
            "=",
            material.target.memoryRevision,
          )
          .where(
            "publication.model_revision",
            "=",
            material.target.modelRevision,
          )
          .where(
            "publication.prompt_revision",
            "=",
            material.target.promptRevision,
          )
          .where(
            "publication.reply_language",
            "=",
            material.target.replyLanguage,
          )
          .executeTakeFirst();
        if (
          publication === undefined ||
          prior.slot_generation !== publication.slot_generation ||
          (text !== null && text !== publication.text)
        )
          return { kind: "pending" };
        const savedDependencies = await trx
          .selectFrom("suggestion_dependencies")
          .select(["owner_tenant_id", "memory_id"])
          .where("suggestion_id", "=", publication.id)
          .orderBy("owner_tenant_id")
          .orderBy("memory_id")
          .limit(33)
          .execute();
        const expected = dependencies
          .map((dependency: r<(typeof dependencies)[number]>) => [
            dependency.ownerTenantId,
            dependency.memoryId,
          ])
          .sort((left: r<string[]>, right: r<string[]>) =>
            Buffer.compare(
              Buffer.from(JSON.stringify(left)),
              Buffer.from(JSON.stringify(right)),
            ),
          );
        if (
          JSON.stringify(
            savedDependencies.map(
              (dependency: r<(typeof savedDependencies)[number]>) => [
                dependency.owner_tenant_id,
                dependency.memory_id,
              ],
            ),
          ) !== JSON.stringify(expected)
        )
          return { kind: "pending" };
        const digest = createHash("sha256")
          .update("telephone.observed-group-result.v1\0")
          .update(
            JSON.stringify([
              attempt.attempt_id,
              publication.id,
              publication.slot_generation,
              publication.text,
              expected,
            ]),
          )
          .digest("hex");
        if (digest !== prior.result_digest) return { kind: "pending" };
      } else {
        const digest = createHash("sha256")
          .update("telephone.observed-group-result.v1\0")
          .update(
            JSON.stringify([
              attempt.attempt_id,
              "no_suggestion",
              classificationReceiptId,
              false,
            ]),
          )
          .digest("hex");
        if (
          prior.publication_id !== null ||
          prior.slot_generation !== null ||
          prior.result_digest !== digest
        )
          return { kind: "pending" };
      }
      if (!(await controlCurrent(trx)))
        throw new Error("Observed publication authority changed");
      return {
        kind: "group_receipt",
        receiptId: prior.receipt_id,
        attemptId: attempt.attempt_id,
        disposition: prior.disposition,
        resultDigest: prior.result_digest,
      };
    }
    let publicationId: string | null = null;
    let slotGeneration: number | null = null;
    let resultDigest: string;
    if (material.effectiveReplyable) {
      if (text === null) return { kind: "pending" };
      const published = await publishSuggestionInTransaction(
        trx,
        {
          actorTenantId: grant.scope.actorId,
          target: material.target,
          generation: attempt.cache_revision,
          accessRevision: grant.scope.accessRevision,
          sourceCacheRevision: attempt.source_cache_revision,
          assignmentId: grant.scope.assignmentId,
          assignmentEpoch: grant.scope.assignmentEpoch,
        },
        { text: text, dependencies },
      );
      if (published.kind !== "published") return { kind: "pending" };
      publicationId = published.publicationId;
      slotGeneration = published.slotGeneration;
      const sorted = dependencies
        .map((dependency: r<(typeof dependencies)[number]>) => [
          dependency.ownerTenantId,
          dependency.memoryId,
        ])
        .sort((left: r<string[]>, right: r<string[]>) =>
          Buffer.compare(
            Buffer.from(JSON.stringify(left)),
            Buffer.from(JSON.stringify(right)),
          ),
        );
      resultDigest = createHash("sha256")
        .update("telephone.observed-group-result.v1\0")
        .update(
          JSON.stringify([
            attempt.attempt_id,
            publicationId,
            slotGeneration,
            text,
            sorted,
          ]),
        )
        .digest("hex");
    } else
      resultDigest = createHash("sha256")
        .update("telephone.observed-group-result.v1\0")
        .update(
          JSON.stringify([
            attempt.attempt_id,
            "no_suggestion",
            classificationReceiptId,
            false,
          ]),
        )
        .digest("hex");
    if (!(await controlCurrent(trx)))
      throw new Error("Observed publication authority changed");
    const receiptId = createHash("sha256")
      .update("telephone.observed-group-receipt.v1\0")
      .update(JSON.stringify([attempt.attempt_id, resultDigest]))
      .digest("hex");
    await trx
      .insertInto("group_suggestion_receipts")
      .values({
        receipt_id: receiptId,
        attempt_id: attempt.attempt_id,
        disposition: material.effectiveReplyable
          ? "published"
          : "no_suggestion",
        publication_id: publicationId,
        slot_generation: slotGeneration,
        result_digest: resultDigest,
        created_at: new Date().toISOString(),
      })
      .execute();
    if (!(await controlCurrent(trx)))
      throw new Error("Observed publication authority changed");
    return {
      kind: "group_receipt",
      receiptId,
      attemptId: attempt.attempt_id,
      disposition: material.effectiveReplyable ? "published" : "no_suggestion",
      resultDigest,
    };
  }

  async #readContinuedTerminalEvidence(
    db: wr<Kysely<TenantSchema>>,
    continuationId: string,
  ): Promise<ContinuedTerminalEvidence | null> {
    return db
      .transaction()
      .execute(async (trx: wr<Transaction<TenantSchema>>) => {
        const link = await trx
          .selectFrom("received_batch_continuations")
          .selectAll()
          .where("continuation_id", "=", continuationId)
          .executeTakeFirst();
        const socket = await trx
          .selectFrom("received_batch_continuation_sockets")
          .selectAll()
          .where("continuation_id", "=", continuationId)
          .executeTakeFirst();
        const context = await trx
          .selectFrom("received_batch_continuation_context_proofs")
          .selectAll()
          .where("continuation_id", "=", continuationId)
          .executeTakeFirst();
        if (link === undefined || socket === undefined || context === undefined)
          return null;
        const batch = await trx
          .selectFrom("received_batches")
          .selectAll()
          .where("tenant_id", "=", link.tenant_id)
          .where("database_name", "=", link.database_name)
          .where("batch_id", "=", link.batch_id)
          .executeTakeFirst();
        const snapshot = await trx
          .selectFrom("observed_snapshots")
          .selectAll()
          .where("snapshot_id", "=", link.snapshot_id)
          .executeTakeFirst();
        if (
          batch === undefined ||
          snapshot === undefined ||
          batch.observation_count !== 1 ||
          batch.reservation_id !== link.reservation_id ||
          batch.resource_payload !== link.resource_payload ||
          batch.worker_fence !== link.original_worker_fence ||
          batch.body_sha256 !== link.body_sha256 ||
          batch.window_identity_digest !== link.window_identity_digest ||
          snapshot.tenant_id !== link.tenant_id ||
          snapshot.database_name !== link.database_name ||
          snapshot.batch_id !== link.batch_id ||
          snapshot.body_sha256 !== link.body_sha256 ||
          snapshot.member_digest !== link.member_digest ||
          snapshot.member_count !== 1 ||
          snapshot.window_identity_digest !== link.window_identity_digest ||
          link.original_scope_digest !==
            createHash("sha256")
              .update("telephone.continuation-original-scope.v1\0")
              .update(JSON.stringify([batch.scope_payload]))
              .digest("hex")
        )
          return null;
        const oldContext = await trx
          .selectFrom("observed_snapshot_context_proofs")
          .selectAll()
          .where("snapshot_id", "=", link.snapshot_id)
          .where("member_index", "=", link.member_index)
          .executeTakeFirst();
        const use = await trx
          .selectFrom("snapshot_work_uses")
          .selectAll()
          .where("tenant_id", "=", link.tenant_id)
          .where("database_name", "=", link.database_name)
          .where("batch_id", "=", link.batch_id)
          .where("member_index", "=", link.member_index)
          .executeTakeFirst();
        const source = await trx
          .selectFrom("observed_snapshot_admitted_sources")
          .selectAll()
          .where("snapshot_id", "=", link.snapshot_id)
          .where("member_index", "=", link.member_index)
          .executeTakeFirst();
        const classification = await trx
          .selectFrom("classification_receipts")
          .selectAll()
          .where("receipt_id", "=", link.classification_receipt_id)
          .executeTakeFirst();
        const attempts = await trx
          .selectFrom("classification_attempts")
          .selectAll()
          .where("work_key", "=", link.work_key)
          .limit(2)
          .execute();
        const extraction = await readVerifiedExtractionOutcome(
          trx,
          link.work_key,
        );
        if (
          oldContext === undefined ||
          use === undefined ||
          source === undefined ||
          classification === undefined ||
          attempts.length !== 1 ||
          attempts[0]?.attempt_id !== classification.attempt_id ||
          attempts[0].state !== "known" ||
          attempts[0].result_kind !== "ready" ||
          classification.source_ref_id !== source.source_ref_id ||
          extraction.kind !== "complete" ||
          extraction.outcome.processing_receipt_id !==
            link.extraction_receipt_id ||
          use.snapshot_id !== link.snapshot_id ||
          use.snapshot_ordinal !== 0 ||
          use.work_key !== link.work_key ||
          link.member_index !== 0 ||
          oldContext.work_key !== link.work_key ||
          oldContext.snapshot_ordinal !== 0 ||
          context.tenant_id !== link.tenant_id ||
          context.database_name !== link.database_name ||
          context.batch_id !== link.batch_id ||
          context.member_index !== link.member_index ||
          context.snapshot_id !== link.snapshot_id ||
          context.work_key !== link.work_key ||
          context.semantic_digest !== source.semantic_digest ||
          context.grant_id !== socket.grant_id ||
          context.socket_id !== socket.socket_id ||
          continuationContextProofDigest(context) !== context.proof_digest
        )
          return null;
        return {
          link,
          socket,
          context,
          oldContext,
          admittedSourceRefId: source.source_ref_id,
        };
      });
  }

  async #continuedTerminalProof(
    trx: wr<Transaction<ControlSchema>>,
    evidence: r<ContinuedTerminalEvidence>,
    original: r<IngestSocketGrant>,
    originalAdmissionId: string,
  ): Promise<ContinuedTerminalProof | null> {
    const {
      link: tenant,
      socket: tenantSocket,
      context,
      oldContext,
    } = evidence;
    const link = await trx
      .selectFrom("admitted_upload_continuations")
      .selectAll()
      .where("continuation_id", "=", tenant.continuation_id)
      .executeTakeFirst();
    const socket = await trx
      .selectFrom("admitted_upload_continuation_sockets")
      .selectAll()
      .where("continuation_id", "=", tenant.continuation_id)
      .executeTakeFirst();
    const linkedAttempt = await trx
      .selectFrom("admitted_upload_continuation_suggestion_attempts")
      .selectAll()
      .where("continuation_id", "=", tenant.continuation_id)
      .executeTakeFirst();
    if (
      link === undefined ||
      socket === undefined ||
      linkedAttempt === undefined
    )
      return null;
    const admission = await trx
      .selectFrom("ingest_stage_admissions")
      .selectAll()
      .where("id", "=", originalAdmissionId)
      .executeTakeFirst();
    if (
      admission === undefined ||
      admission.reservation_id !== original.reservationId ||
      admission.ticket_id !== original.grantId ||
      receivedGrantKey(
        IngestSocketGrant.assert(JSON.parse(admission.grant_payload)),
      ) !== receivedGrantKey(original)
    )
      return null;
    const declaration = StageDeclaration.assert(
      JSON.parse(admission.declaration_payload),
    );
    if (
      declaration.batchId !== link.batch_id ||
      declaration.windowIdentityDigest !== link.window_identity_digest ||
      declaration.bodySha256 !== link.body_sha256 ||
      declaration.bodyBytes !== link.body_bytes ||
      declaration.observationCount !== link.observation_count
    )
      return null;
    const ticket = await trx
      .selectFrom("ingest_tickets")
      .selectAll()
      .where("id", "=", socket.grant_id)
      .executeTakeFirst();
    const reservation = await trx
      .selectFrom("ingest_reservations")
      .selectAll()
      .where("id", "=", link.reservation_id)
      .executeTakeFirst();
    const attempt = await trx
      .selectFrom("group_work_attempts")
      .selectAll()
      .where("attempt_id", "=", linkedAttempt.attempt_id)
      .executeTakeFirst();
    const receipt = await trx
      .selectFrom("group_suggestion_receipts")
      .selectAll()
      .where("attempt_id", "=", linkedAttempt.attempt_id)
      .executeTakeFirst();
    if (
      ticket === undefined ||
      reservation === undefined ||
      attempt === undefined ||
      receipt === undefined
    )
      return null;
    const freshScope = IngestScope.assert(JSON.parse(ticket.scope_payload));
    if (
      link.owner_tenant_id !== tenant.tenant_id ||
      link.database_name !== tenant.database_name ||
      link.batch_id !== tenant.batch_id ||
      link.original_scope_digest !== tenant.original_scope_digest ||
      link.original_reservation_id !== tenant.reservation_id ||
      link.original_resource_payload !== tenant.resource_payload ||
      link.original_worker_fence !== tenant.original_worker_fence ||
      link.window_identity_digest !== tenant.window_identity_digest ||
      link.body_sha256 !== tenant.body_sha256 ||
      link.member_digest !== tenant.member_digest ||
      link.reservation_id !== tenant.execution_reservation_id ||
      link.resource_payload !== tenant.execution_resource_payload ||
      link.worker_fence !== tenant.execution_worker_fence ||
      link.created_at !== tenant.created_at ||
      link.actor_id !== tenant.actor_id ||
      link.group_id !== tenant.group_id ||
      link.assignment_id !== tenant.assignment_id ||
      link.assignment_epoch !== tenant.assignment_epoch ||
      link.access_revision !== tenant.access_revision ||
      link.rule_revision !== tenant.rule_revision ||
      link.observation_count !== 1 ||
      link.original_reservation_id !== original.reservationId ||
      link.original_worker_fence !== original.workerFence ||
      link.original_resource_payload !== ingestResourceKey(original.resource) ||
      link.original_scope_digest !==
        createHash("sha256")
          .update("telephone.continuation-original-scope.v1\0")
          .update(JSON.stringify([receivedScopeKey(original.scope)]))
          .digest("hex") ||
      receivedScopeKey(freshScope) !==
        receivedScopeKey({
          ...original.scope,
          sessionId: link.session_id,
          connectionGeneration: link.connection_generation,
        }) ||
      freshScope.actorId !== link.actor_id ||
      freshScope.sourceLinkId !== link.source_link_id ||
      freshScope.linkEpoch !== link.link_epoch ||
      ticket.reservation_id !== link.reservation_id ||
      ticket.actor_id !== link.actor_id ||
      ticket.socket_id !== socket.socket_id ||
      ticket.consumed_at === null ||
      ticket.socket_expires_at === null ||
      reservation.tenant_id !== link.owner_tenant_id ||
      reservation.resource_payload !== link.resource_payload ||
      reservation.worker_fence !== link.worker_fence ||
      socket.grant_id !== tenantSocket.grant_id ||
      socket.socket_id !== tenantSocket.socket_id ||
      socket.lease_id !== tenantSocket.lease_id ||
      socket.lease_generation !== tenantSocket.lease_generation ||
      socket.created_at !== tenantSocket.created_at ||
      context.grant_id !== socket.grant_id ||
      context.socket_id !== socket.socket_id ||
      linkedAttempt.reservation_id !== link.reservation_id ||
      linkedAttempt.resource_payload !== link.resource_payload ||
      linkedAttempt.worker_fence !== link.worker_fence ||
      linkedAttempt.funding_claim_id !== attempt.funding_claim_id ||
      linkedAttempt.input_digest !== attempt.input_digest ||
      linkedAttempt.model_revision !== attempt.model_revision ||
      linkedAttempt.prompt_revision !== attempt.prompt_revision ||
      attempt.target_key !==
        "v1:" +
          createHash("sha256")
            .update("telephone.group-target.v1\0")
            .update(
              JSON.stringify([
                original.scope.groupId,
                original.scope.actorId,
                canonicalChatKey(original.scope.chat),
                evidence.admittedSourceRefId,
              ]),
            )
            .digest("hex") ||
      attempt.work_key !== tenant.work_key ||
      attempt.owner_tenant_id !== tenant.tenant_id ||
      attempt.group_id !== tenant.group_id ||
      attempt.assignment_id !== tenant.assignment_id ||
      attempt.assignment_epoch !== tenant.assignment_epoch ||
      attempt.access_revision !== tenant.access_revision ||
      attempt.rule_revision !== tenant.rule_revision ||
      (receipt.disposition === "published"
        ? attempt.state !== "known" ||
          attempt.result_kind !== "ready" ||
          attempt.provider !== "openai" ||
          receipt.publication_id === null ||
          receipt.slot_generation !== attempt.cache_revision
        : attempt.state !== "not_requested" ||
          attempt.result_kind !== "no_suggestion" ||
          attempt.provider !== null ||
          receipt.publication_id !== null ||
          receipt.slot_generation !== null)
    )
      return null;
    const oldProof = readObservedContextProof(oldContext.proof_payload);
    if (oldProof === null) return null;
    const oldCall = await this.#historicalContextCall(
      trx,
      original,
      oldProof.callId,
      oldProof.ordinal,
    );
    const resourceTuple = IngestResourceTuple.assert(
      JSON.parse(link.resource_payload),
    );
    const freshGrant = IngestSocketGrant.assert({
      scope: freshScope,
      resource: {
        slotId: resourceTuple[0],
        workerId: resourceTuple[1],
        machineId: resourceTuple[2],
        volumeId: resourceTuple[3],
        resourceGeneration: resourceTuple[4],
      },
      reservationId: link.reservation_id,
      reservationUntil: reservation.expires_at,
      workerFence: link.worker_fence,
      grantId: socket.grant_id,
      socketId: socket.socket_id,
      socketUntil: ticket.socket_expires_at,
    });
    const freshCall = await this.#historicalContextCall(
      trx,
      freshGrant,
      context.call_id,
      context.ordinal,
    );
    if (
      oldCall === null ||
      freshCall === null ||
      oldCall.ticket_id !== oldProof.grantId ||
      oldCall.socket_id !== oldProof.socketId
    )
      return null;
    const oldContextTuple = [
      oldContext.member_index,
      oldContext.work_key,
      oldContext.proof_digest,
      oldCall.ticket_id,
      oldCall.socket_id,
      oldProof.callId,
      oldProof.ordinal,
      oldProof.requestDigest,
      oldProof.resultDigest,
      oldCall.authorized_at,
      oldCall.expires_at,
      oldCall.terminal_at,
    ];
    const freshContextTuple = [
      context.member_index,
      context.work_key,
      context.proof_digest,
      freshCall.ticket_id,
      freshCall.socket_id,
      context.call_id,
      context.ordinal,
      context.request_digest,
      context.result_digest,
      freshCall.authorized_at,
      freshCall.expires_at,
      freshCall.terminal_at,
      context.semantic_digest,
      context.found_row_digest,
    ];
    const executionTuple = [
      link.actor_id,
      link.session_id,
      receivedScopeKey(freshScope),
      link.reservation_id,
      link.resource_payload,
      link.worker_fence,
      socket.grant_id,
      socket.socket_id,
      socket.lease_id,
      socket.lease_generation,
    ];
    const continuationProofDigest = createHash("sha256")
      .update("telephone.admitted-upload-continuation-proof.v1\0")
      .update(
        JSON.stringify([
          [
            link.continuation_id,
            tenant.continuation_id,
            link.owner_tenant_id,
            link.database_name,
            link.batch_id,
            link.operation_id,
          ],
          [
            link.original_scope_digest,
            link.original_reservation_id,
            link.original_resource_payload,
            link.original_worker_fence,
            originalAdmissionId,
            link.window_identity_digest,
            link.body_sha256,
            link.body_bytes,
            link.observation_count,
            link.member_digest,
            tenant.snapshot_id,
            tenant.member_index,
            tenant.work_key,
            tenant.extraction_receipt_id,
            tenant.classification_receipt_id,
          ],
          executionTuple,
          [oldContextTuple],
          freshContextTuple,
          [
            tenant.group_id,
            tenant.assignment_id,
            tenant.assignment_epoch,
            tenant.access_revision,
            tenant.rule_revision,
            tenant.source_cache_revision,
            attempt.source_cache_revision,
          ],
          [
            linkedAttempt.attempt_id,
            linkedAttempt.funding_claim_id,
            linkedAttempt.input_digest,
            linkedAttempt.material_digest,
            linkedAttempt.model_revision,
            linkedAttempt.prompt_revision,
            attempt.state,
            attempt.result_kind,
            attempt.input_tokens,
            attempt.output_tokens,
            attempt.total_tokens,
            receipt.receipt_id,
            receipt.disposition,
            receipt.publication_id,
            receipt.slot_generation,
            receipt.result_digest,
          ],
        ]),
      )
      .digest("hex");
    return {
      continuationId: link.continuation_id,
      contextProofDigest: context.proof_digest,
      continuationProofDigest,
      executionTuple,
      receipt: {
        kind: "group_receipt",
        receiptId: receipt.receipt_id,
        attemptId: receipt.attempt_id,
        disposition: receipt.disposition,
        resultDigest: receipt.result_digest,
      },
    };
  }

  async #historicalContextCall(
    db: r<Kysely<ControlSchema>>,
    grant: r<IngestSocketGrant>,
    callId: string,
    ordinal: number,
  ) {
    const call = await db
      .selectFrom("ingest_context_calls as call")
      .innerJoin(
        "ingest_context_tickets as ticket",
        "ticket.id",
        "call.ticket_id",
      )
      .selectAll("call")
      .select([
        "ticket.actor_id",
        "ticket.scope_payload",
        "ticket.resource_payload",
        "ticket.worker_fence",
        "ticket.socket_id",
        "ticket.socket_expires_at",
        "ticket.consumed_at",
        "ticket.issued_at as ticket_issued_at",
        "ticket.expires_at as ticket_expires_at",
      ])
      .where("call.call_id", "=", callId)
      .where("call.reservation_id", "=", grant.reservationId)
      .where("ticket.reservation_id", "=", grant.reservationId)
      .executeTakeFirst();
    if (
      call === undefined ||
      call.state !== "settled" ||
      call.ordinal !== ordinal ||
      call.terminal_at === null ||
      call.socket_id === null ||
      call.socket_expires_at === null ||
      call.consumed_at === null ||
      call.consumed_at < call.ticket_issued_at ||
      call.consumed_at >= call.ticket_expires_at ||
      call.authorized_at < call.consumed_at ||
      call.authorized_at >= call.socket_expires_at ||
      call.expires_at > call.socket_expires_at ||
      call.expires_at > grant.reservationUntil ||
      call.terminal_at < call.authorized_at ||
      call.terminal_at >= call.expires_at ||
      call.actor_id !== grant.scope.actorId ||
      receivedScopeKey(IngestScope.assert(JSON.parse(call.scope_payload))) !==
        receivedScopeKey(grant.scope) ||
      call.resource_payload !== ingestResourceKey(grant.resource) ||
      call.worker_fence !== grant.workerFence
    )
      return null;
    return call;
  }

  async #acceptObservedCandidate(
    trx: wr<Transaction<ControlSchema>>,
    ownerName: string,
    grant: r<IngestSocketGrant>,
    batchId: string,
    attempt: r<ControlSchema["group_work_attempts"]>,
    candidate: r<ObservedTerminalCandidate>,
    groupReceipt: r<ObservedGroupReceipt>,
    authority: r<ObservedAcceptanceAuthority>,
    controlCurrent: r<
      (trx: wr<Transaction<ControlSchema>>) => Promise<boolean>
    >,
  ): Promise<AcceptedPaidChatTerminal | { kind: "pending" | "conflict" }> {
    const bindingGrant =
      authority.kind === "original" ? grant : authority.original;
    if (!(await controlCurrent(trx))) return { kind: "pending" } as const;
    if (authority.kind === "continued") {
      const proof = await this.#continuedTerminalProof(
        trx,
        authority.evidence,
        authority.original,
        authority.originalAdmissionId,
      );
      if (
        proof === null ||
        JSON.stringify(proof) !== JSON.stringify(authority.proof) ||
        proof.receipt.receiptId !== groupReceipt.receiptId ||
        !(await controlCurrent(trx))
      )
        return { kind: "pending" };
    }
    const snapshot = candidate.snapshot;
    const batchProof = candidate.batch;
    if (
      snapshot.tenant_id !== bindingGrant.scope.actorId ||
      snapshot.database_name !== ownerName ||
      snapshot.batch_id !== batchId ||
      snapshot.snapshot_id !== candidate.candidate.snapshot_id ||
      snapshot.member_count !== batchProof.observation_count ||
      snapshot.member_digest !== candidate.candidate.member_digest ||
      candidate.members.length !== batchProof.observation_count ||
      candidate.observationTerminals.length !== batchProof.observation_count ||
      candidate.members.some(
        (member: r<(typeof candidate.members)[number]>, index: number) =>
          member.member_index !== index ||
          candidate.observationTerminals[index]?.member_index !== index,
      )
    )
      return { kind: "conflict" } as const;
    const proofUses = candidate.observationTerminals.map(
      (terminal: r<(typeof candidate.observationTerminals)[number]>) => ({
        tenant_id: bindingGrant.scope.actorId,
        database_name: ownerName,
        batch_id: batchId,
        member_index: terminal.member_index,
        snapshot_id: snapshot.snapshot_id,
        snapshot_ordinal: terminal.member_index,
        work_key: terminal.work_key,
      }),
    );
    const proofSetDigest = observedContextProofSetDigest(
      {
        tenantId: bindingGrant.scope.actorId,
        databaseName: ownerName,
        batchId: batchId,
        snapshotId: snapshot.snapshot_id,
      },
      batchProof.observation_count,
      snapshot.context_proof_payload,
      proofUses,
      candidate.contextProofs,
    );
    if (proofSetDigest === null) return { kind: "conflict" } as const;
    const candidateDomain =
      authority.kind === "continued"
        ? "telephone.batch-terminal-candidate.v3\0"
        : batchProof.observation_count === 1
          ? "telephone.batch-terminal-candidate.v1\0"
          : "telephone.batch-terminal-candidate.v2\0";
    const candidateDigest = createHash("sha256")
      .update(candidateDomain)
      .update(
        JSON.stringify([
          bindingGrant.scope.actorId,
          ownerName,
          batchId,
          snapshot.snapshot_id,
          snapshot.member_digest,
          snapshot.source_head_digest,
          batchProof.scope_payload,
          batchProof.body_sha256,
          batchProof.observation_count,
          candidate.observationTerminals.map(
            (terminal: r<(typeof candidate.observationTerminals)[number]>) => [
              terminal.member_index,
              terminal.terminal_id,
              terminal.terminal_digest,
            ],
          ),
          ...(authority.kind === "continued"
            ? [
                proofSetDigest,
                authority.proof.contextProofDigest,
                authority.proof.continuationProofDigest,
              ]
            : batchProof.observation_count === 1
              ? []
              : [proofSetDigest]),
        ]),
      )
      .digest("hex");
    if (
      candidateDigest !== candidate.candidate.candidate_digest ||
      createHash("sha256")
        .update(candidateDomain)
        .update(JSON.stringify([candidateDigest]))
        .digest("hex") !== candidate.candidate.candidate_id
    )
      return { kind: "conflict" } as const;
    for (const obligation of candidate.observationTerminals) {
      const row = await trx
        .selectFrom("group_suggestion_receipts as receipt")
        .innerJoin(
          "group_work_attempts as attempt",
          "attempt.attempt_id",
          "receipt.attempt_id",
        )
        .selectAll("receipt")
        .select([
          "attempt.target_key",
          "attempt.cache_revision",
          "attempt.source_cache_revision",
          "attempt.state",
          "attempt.result_kind",
          "attempt.source_revision",
          "attempt.context_revision",
          "attempt.memory_revision",
          "attempt.model_revision",
          "attempt.prompt_revision",
          "attempt.reply_language",
        ])
        .where("receipt.receipt_id", "=", obligation.group_receipt_id)
        .where("attempt.work_key", "=", obligation.work_key)
        .where("attempt.owner_tenant_id", "=", bindingGrant.scope.actorId)
        .where("attempt.group_id", "=", bindingGrant.scope.groupId)
        .where("attempt.assignment_id", "=", bindingGrant.scope.assignmentId)
        .where(
          "attempt.assignment_epoch",
          "=",
          bindingGrant.scope.assignmentEpoch,
        )
        .where(
          "attempt.access_revision",
          "=",
          bindingGrant.scope.accessRevision,
        )
        .where("attempt.rule_revision", "=", bindingGrant.scope.ruleRevision)
        .where(
          "attempt.source_cache_revision",
          "=",
          attempt.source_cache_revision,
        )
        .executeTakeFirst();
      if (row === undefined || row.disposition !== obligation.disposition)
        return { kind: "pending" } as const;
      if (row.disposition === "published") {
        const slot = await trx
          .selectFrom("suggestion_slot_generations")
          .select("generation")
          .where("group_id", "=", bindingGrant.scope.groupId)
          .where("target_key", "=", row.target_key)
          .executeTakeFirst();
        const publication = await trx
          .selectFrom("group_suggestions as suggestion")
          .innerJoin(
            "suggestion_publications as publication",
            "publication.suggestion_id",
            "suggestion.id",
          )
          .select("suggestion.id")
          .where("suggestion.id", "=", row.publication_id ?? "")
          .where("publication.slot_generation", "=", row.cache_revision)
          .where("suggestion.group_id", "=", bindingGrant.scope.groupId)
          .where("suggestion.target_key", "=", row.target_key)
          .where(
            "suggestion.assignment_id",
            "=",
            bindingGrant.scope.assignmentId,
          )
          .where(
            "suggestion.assignment_epoch",
            "=",
            bindingGrant.scope.assignmentEpoch,
          )
          .where(
            "suggestion.group_access_revision",
            "=",
            bindingGrant.scope.accessRevision,
          )
          .where(
            "suggestion.group_source_cache_revision",
            "=",
            row.source_cache_revision,
          )
          .where("publication.source_revision", "=", row.source_revision)
          .where("publication.context_revision", "=", row.context_revision)
          .where("publication.memory_revision", "=", row.memory_revision)
          .where("publication.model_revision", "=", row.model_revision)
          .where("publication.prompt_revision", "=", row.prompt_revision)
          .where("publication.reply_language", "=", row.reply_language)
          .executeTakeFirst();
        if (
          row.state !== "known" ||
          row.result_kind !== "ready" ||
          row.slot_generation !== row.cache_revision ||
          slot?.generation !== row.cache_revision ||
          publication === undefined
        )
          return { kind: "pending" } as const;
      } else if (
        row.state !== "not_requested" ||
        row.result_kind !== "no_suggestion" ||
        row.publication_id !== null ||
        row.slot_generation !== null
      )
        return { kind: "pending" } as const;
    }
    const batch = candidate.batch;
    if (
      batch.reservation_id !== bindingGrant.reservationId ||
      batch.worker_fence !== bindingGrant.workerFence ||
      batch.resource_payload !== ingestResourceKey(bindingGrant.resource) ||
      batch.scope_payload !== receivedScopeKey(bindingGrant.scope)
    )
      return { kind: "conflict" } as const;
    const lookup = LookupIngestTerminal.assert({
      registrationId: bindingGrant.scope.registrationId,
      sourceLinkId: bindingGrant.scope.sourceLinkId,
      ownerConnectionId: bindingGrant.scope.ownerConnectionId,
      localConnectionId: bindingGrant.scope.connectionId,
      connectionGeneration: bindingGrant.scope.connectionGeneration,
      linkEpoch: bindingGrant.scope.linkEpoch,
      batchId: batch.batch_id,
      windowId: batch.window_id,
      windowIdentityDigest: batch.window_identity_digest,
      bodySha256: batch.body_sha256,
    });
    const lookupDigest = createHash("sha256")
      .update(terminalLookupBytes(lookup))
      .digest("hex");
    const bindingDigest = createHash("sha256")
      .update(
        terminalBindingBytes({
          scope: bindingGrant.scope,
          reservationId: bindingGrant.reservationId,
          workerFence: bindingGrant.workerFence,
          declaration: StageDeclaration.omit(
            "version",
            "kind",
            "operationId",
          ).assert({
            scopeId: batch.scope_id,
            batchId: batch.batch_id,
            windowId: batch.window_id,
            windowAfter: batch.window_after,
            windowThrough: batch.window_through,
            windowIdentityDigest: batch.window_identity_digest,
            subsetAfter: batch.subset_after,
            subsetThrough: batch.subset_through,
            encoderVersion: batch.encoder_version,
            bodySha256: batch.body_sha256,
            bodyBytes: batch.body_bytes,
            observationCount: batch.observation_count,
            leaseId: batch.lease_id,
            leaseGeneration: batch.lease_generation,
          }),
        }),
      )
      .digest("hex");
    const memberDigest = createHash("sha256")
      .update(
        terminalMemberBytes(
          candidate.members.map(
            (member: r<(typeof candidate.members)[number]>) =>
              terminalReceivedMember(member),
          ),
        ),
      )
      .digest("hex");
    const acceptanceDigest = createHash("sha256")
      .update(
        authority.kind === "original"
          ? "telephone.observed-batch-acceptance.v1\0"
          : "telephone.observed-batch-acceptance.v2\0",
      )
      .update(
        JSON.stringify([
          bindingGrant.scope.actorId,
          ownerName,
          batch.batch_id,
          candidate.candidate.candidate_id,
          candidate.candidate.candidate_digest,
          lookupDigest,
          bindingDigest,
          memberDigest,
          batch.observation_count,
          bindingGrant.scope.groupId,
          bindingGrant.scope.assignmentId,
          bindingGrant.scope.assignmentEpoch,
          bindingGrant.scope.accessRevision,
          bindingGrant.scope.ruleRevision,
          attempt.source_cache_revision,
          bindingGrant.reservationId,
          ingestResourceKey(bindingGrant.resource),
          bindingGrant.workerFence,
          candidate.observationTerminals.map(
            (obligation: r<(typeof candidate.observationTerminals)[number]>) =>
              obligation.group_receipt_id,
          ),
          groupReceipt.receiptId,
          "complete_for_job",
          "local_partial",
          ...(authority.kind === "continued"
            ? [
                proofSetDigest,
                authority.proof.contextProofDigest,
                authority.proof.continuationProofDigest,
                authority.proof.executionTuple,
              ]
            : []),
        ]),
      )
      .digest("hex");
    const acceptanceId = createHash("sha256")
      .update(
        authority.kind === "original"
          ? "telephone.observed-batch-acceptance-id.v1\0"
          : "telephone.observed-batch-acceptance-id.v2\0",
      )
      .update(acceptanceDigest)
      .digest("hex");
    const prior = await trx
      .selectFrom("batch_terminal_acceptances")
      .selectAll()
      .where("owner_tenant_id", "=", bindingGrant.scope.actorId)
      .where("batch_id", "=", batch.batch_id)
      .executeTakeFirst();
    if (prior !== undefined) {
      if (authority.kind === "continued") {
        const linked = await trx
          .selectFrom("batch_terminal_continuation_acceptances")
          .selectAll()
          .where("acceptance_id", "=", prior.acceptance_id)
          .executeTakeFirst();
        if (
          linked?.continuation_id !== authority.proof.continuationId ||
          linked.continuation_proof_digest !==
            authority.proof.continuationProofDigest
        )
          return { kind: "conflict" };
      }
      return prior.acceptance_id === acceptanceId &&
        prior.acceptance_digest === acceptanceDigest &&
        prior.candidate_id === candidate.candidate.candidate_id &&
        prior.candidate_digest === candidate.candidate.candidate_digest
        ? AcceptedPaidChatTerminal.assert(JSON.parse(prior.terminal_payload))
        : ({ kind: "conflict" } as const);
    }
    const acceptedAt = new Date().toISOString();
    const accepted = AcceptedPaidChatTerminal.assert({
      version: 1,
      kind: "committed",
      disposition: "complete_for_job",
      historyCoverage: "local_partial",
      lookupDigest,
      bindingDigest,
      memberDigest,
      observationCount: batch.observation_count,
      candidateId: candidate.candidate.candidate_id,
      candidateDigest: candidate.candidate.candidate_digest,
      acceptanceId,
      acceptanceDigest,
      acceptedAt,
    });
    if (!(await controlCurrent(trx))) return { kind: "pending" } as const;
    await trx
      .insertInto("batch_terminal_acceptances")
      .values({
        acceptance_id: acceptanceId,
        owner_tenant_id: bindingGrant.scope.actorId,
        database_name: ownerName,
        batch_id: batch.batch_id,
        candidate_id: candidate.candidate.candidate_id,
        candidate_digest: candidate.candidate.candidate_digest,
        acceptance_digest: acceptanceDigest,
        registration_id: bindingGrant.scope.registrationId,
        source_link_id: bindingGrant.scope.sourceLinkId,
        owner_connection_id: bindingGrant.scope.ownerConnectionId,
        local_connection_id: bindingGrant.scope.connectionId,
        connection_generation: bindingGrant.scope.connectionGeneration,
        link_epoch: bindingGrant.scope.linkEpoch,
        group_id: bindingGrant.scope.groupId,
        assignment_id: bindingGrant.scope.assignmentId,
        assignment_epoch: bindingGrant.scope.assignmentEpoch,
        access_revision: bindingGrant.scope.accessRevision,
        rule_revision: bindingGrant.scope.ruleRevision,
        source_cache_revision: attempt.source_cache_revision,
        reservation_id: bindingGrant.reservationId,
        resource_payload: ingestResourceKey(bindingGrant.resource),
        worker_fence: bindingGrant.workerFence,
        terminal_payload: JSON.stringify(accepted),
        accepted_at: acceptedAt,
      })
      .execute();
    if (authority.kind === "continued") {
      if (!(await controlCurrent(trx)))
        throw new Error("Continuation terminal authority changed");
      await trx
        .insertInto("batch_terminal_continuation_acceptances")
        .values({
          acceptance_id: acceptanceId,
          continuation_id: authority.proof.continuationId,
          owner_tenant_id: bindingGrant.scope.actorId,
          batch_id: batch.batch_id,
          continuation_proof_digest: authority.proof.continuationProofDigest,
        })
        .execute();
      if (!(await controlCurrent(trx)))
        throw new Error("Continuation terminal authority changed");
    }
    return accepted;
  }

  async #currentContinuationPublication(
    trx: wr<Transaction<ControlSchema>>,
    slot: r<Slot>,
    auth: r<ContinuationGrant>,
    sourceCacheRevision: number,
    current: r<() => boolean>,
  ): Promise<boolean> {
    if (!current() || !(await this.#currentContinuationGrant(trx, slot, auth)))
      return false;
    const group = await trx
      .selectFrom("paid_groups")
      .select("source_cache_revision")
      .where("id", "=", auth.grant.scope.groupId)
      .executeTakeFirst();
    const barrier = await trx
      .selectFrom("source_cache_barriers as barrier")
      .innerJoin(
        "chat_assignments as assignment",
        "assignment.owner_tenant_id",
        "barrier.owner_tenant_id",
      )
      .select("barrier.operation_id")
      .where("assignment.group_id", "=", auth.grant.scope.groupId)
      .where("assignment.active", "=", 1)
      .whereRef("assignment.chat_key", "=", "barrier.chat_key")
      .where("barrier.state", "=", "pending")
      .limit(1)
      .executeTakeFirst();
    return (
      group?.source_cache_revision === sourceCacheRevision &&
      barrier === undefined &&
      current()
    );
  }

  async observedContinuationStep(
    credential: string,
    proposed: r<ObservedContinuationStep>,
  ): Promise<ObservedContinuationStepResult | IngestDenial> {
    const entered = performance.now();
    if (this.#closed || this.#closing !== null)
      return { kind: "reservation_unavailable" };
    const input = ObservedContinuationStep.assert(
      JSON.parse(JSON.stringify(proposed)),
    );
    const controlPin = Promise.withResolvers<void>();
    this.#controlOperations.add(controlPin.promise);
    try {
      const slot = await this.#authenticatedSlot(credential);
      if (slot?.state !== "active") return { kind: "reservation_unavailable" };
      const reservation = await this.#db
        .selectFrom("ingest_reservations")
        .selectAll()
        .where("id", "=", input.reservationId)
        .where("slot_id", "=", slot.id)
        .executeTakeFirst();
      if (reservation === undefined) return { kind: "reservation_unavailable" };
      const execution: { current: (() => boolean) | null } = { current: null };
      const result = await this.#withContextOwner(
        reservation,
        { deadline: entered + 5000, measuredAt: entered },
        async (
          owner: wr<OwnerDatabase>,
          ownedCurrent: r<() => boolean>,
        ): Promise<ObservedContinuationStepResult | IngestDenial> => {
          const auth = await this.#continuationGrant(
            slot,
            owner,
            input.continuationId,
            input.batchId,
            input.grantId,
            input.socketId,
            ownedCurrent,
            entered + 5000,
          );
          if (auth.kind !== "authorized") return auth;
          const { grant, tenant } = auth;
          const capability = owner.continuationExecutions.get(
            input.continuationId,
          );
          const current = (): boolean =>
            ownedCurrent() &&
            capability !== undefined &&
            owner.continuationExecutions.get(input.continuationId) ===
              capability &&
            performance.now() < capability.deadline;
          const socket = await this.#db
            .selectFrom("admitted_upload_continuation_sockets")
            .selectAll()
            .where("continuation_id", "=", input.continuationId)
            .executeTakeFirst();
          const tenantSocket = await owner.db
            .selectFrom("received_batch_continuation_sockets")
            .selectAll()
            .where("continuation_id", "=", input.continuationId)
            .executeTakeFirst();
          if (
            !current() ||
            capability === undefined ||
            socket === undefined ||
            tenantSocket === undefined ||
            capability.reservationId !== grant.reservationId ||
            capability.resourcePayload !== ingestResourceKey(grant.resource) ||
            capability.workerFence !== grant.workerFence ||
            capability.grantId !== grant.grantId ||
            capability.socketId !== grant.socketId ||
            socket.grant_id !== grant.grantId ||
            socket.socket_id !== grant.socketId ||
            socket.lease_id !== capability.leaseId ||
            socket.lease_generation !== capability.leaseGeneration ||
            tenantSocket.grant_id !== socket.grant_id ||
            tenantSocket.socket_id !== socket.socket_id ||
            tenantSocket.lease_id !== socket.lease_id ||
            tenantSocket.lease_generation !== socket.lease_generation ||
            tenantSocket.created_at !== socket.created_at ||
            input.semanticDigest !== tenant.known.semanticDigest
          )
            return { kind: "pending" };
          execution.current = current;
          if (input.kind === "continue_context_proof") {
            const call = await this.#historicalContextCall(
              this.#db,
              grant,
              input.context.callId,
              input.context.ordinal,
            );
            if (
              call === null ||
              call.ticket_id !== input.context.grantId ||
              call.socket_id !== input.context.socketId ||
              call.expires_at <= new Date().toISOString() ||
              !current()
            )
              return { kind: "pending" };
            const row = {
              continuation_id: input.continuationId,
              tenant_id: tenant.link.tenant_id,
              database_name: owner.name,
              batch_id: input.batchId,
              member_index: 0,
              snapshot_id: tenant.link.snapshot_id,
              work_key: tenant.link.work_key,
              semantic_digest: input.semanticDigest,
              grant_id: grant.grantId,
              socket_id: grant.socketId,
              call_id: input.context.callId,
              ordinal: input.context.ordinal,
              request_digest: input.context.requestDigest,
              result_digest: input.context.resultDigest,
              found_row_digest: input.foundRowDigest,
              proof_digest: "",
              created_at: new Date().toISOString(),
            };
            row.proof_digest = continuationContextProofDigest(row);
            const recorded = await owner.writer.recordContinuationContextProof(
              row,
              grant,
              current,
            );
            return recorded.kind === "conflict" || !current()
              ? { kind: "pending" }
              : {
                  kind: "context_verified",
                  continuationId: input.continuationId,
                  proofDigest: row.proof_digest,
                };
          }
          const context = await owner.db
            .selectFrom("received_batch_continuation_context_proofs")
            .selectAll()
            .where("continuation_id", "=", input.continuationId)
            .executeTakeFirst();
          if (
            context === undefined ||
            context.grant_id !== grant.grantId ||
            context.socket_id !== grant.socketId ||
            context.snapshot_id !== tenant.link.snapshot_id ||
            context.work_key !== tenant.link.work_key ||
            context.tenant_id !== tenant.link.tenant_id ||
            context.database_name !== owner.name ||
            context.batch_id !== input.batchId ||
            context.member_index !== 0 ||
            context.semantic_digest !== input.semanticDigest ||
            continuationContextProofDigest(context) !== context.proof_digest ||
            !current()
          )
            return { kind: "pending" };
          const known = tenant.known;
          const funding = await this.#db
            .selectFrom("first_funding_claims")
            .selectAll()
            .where("owner_tenant_id", "=", grant.scope.actorId)
            .where("work_key", "=", known.work.work_key)
            .executeTakeFirst();
          if (
            funding === undefined ||
            funding.owner_connection_id !== grant.scope.ownerConnectionId ||
            funding.chat_key !== canonicalChatKey(grant.scope.chat) ||
            !current()
          )
            return { kind: "pending" };
          if (input.kind === "continue_known_work") {
            return ContinuedKnownWork.assert({
              kind: "known_work",
              continuationId: input.continuationId,
              sealed: {
                kind: "reused_complete",
                workKey: known.work.work_key,
                snapshotId: known.snapshot.snapshot_id,
                sourceRefId: known.admitted.source_ref_id,
                semanticDigest: known.semanticDigest,
                parentGeneration: known.admitted.parent_generation,
                originalMessageAtExact:
                  known.admitted.original_message_at_exact,
                occurredAt: new Date(
                  known.admitted.original_message_at_exact,
                ).toISOString(),
                sourceStartAt: known.work.source_start_at,
                sourceEndAt: known.work.source_end_at,
                fundingClaimId: funding.claim_id,
              },
              classification: {
                kind: "classified",
                receiptId: known.classification.receipt_id,
                effectiveReplyable: known.effectiveReplyable,
              },
            });
          }
          if (
            input.workKey !== known.work.work_key ||
            input.classificationReceiptId !== known.classification.receipt_id ||
            input.groupId !== grant.scope.groupId ||
            input.targetChatId !== grant.scope.chat.conversationId ||
            input.leaseId !== capability.leaseId ||
            input.leaseGeneration !== capability.leaseGeneration
          )
            return { kind: "conflict" };
          const material = await this.#observedGroupMaterial(
            owner,
            grant,
            input.workKey,
            input.classificationReceiptId,
          );
          if (material === null || !current()) return { kind: "pending" };
          if (input.kind === "continue_group_material") return material;
          if (input.materialDigest !== material.materialDigest)
            return { kind: "conflict" };
          if (input.kind === "continue_reserve_suggestion") {
            return this.#db
              .transaction()
              .execute(async (trx: wr<Transaction<ControlSchema>>) => {
                const checked = await this.#currentContinuationGrant(
                  trx,
                  slot,
                  auth,
                );
                if (checked === null || !current()) return { kind: "pending" };
                const group = await trx
                  .selectFrom("paid_groups")
                  .select("source_cache_revision")
                  .where("id", "=", grant.scope.groupId)
                  .executeTakeFirst();
                if (group === undefined) return { kind: "pending" };
                const priorLink = await trx
                  .selectFrom(
                    "admitted_upload_continuation_suggestion_attempts",
                  )
                  .selectAll()
                  .where("continuation_id", "=", input.continuationId)
                  .executeTakeFirst();
                const attempts = await trx
                  .selectFrom("group_work_attempts")
                  .select("attempt_id")
                  .where("owner_tenant_id", "=", grant.scope.actorId)
                  .where("work_key", "=", input.workKey)
                  .where("group_id", "=", grant.scope.groupId)
                  .limit(2)
                  .execute();
                if (
                  priorLink === undefined
                    ? attempts.length !== 0
                    : attempts.length !== 1 ||
                      attempts[0]?.attempt_id !== priorLink.attempt_id ||
                      priorLink.reservation_id !== grant.reservationId ||
                      priorLink.resource_payload !==
                        ingestResourceKey(grant.resource) ||
                      priorLink.worker_fence !== grant.workerFence ||
                      priorLink.funding_claim_id !== funding.claim_id ||
                      priorLink.material_digest !== input.materialDigest ||
                      priorLink.input_digest !== input.inputDigest ||
                      priorLink.model_revision !==
                        material.target.modelRevision ||
                      priorLink.prompt_revision !==
                        material.target.promptRevision
                )
                  return { kind: "conflict" };
                const reserved = await this.#reserveObservedSuggestion(
                  trx,
                  grant,
                  material,
                  input,
                  funding.claim_id,
                  group.source_cache_revision,
                  current,
                );
                if (!("attemptId" in reserved)) return reserved;
                if (
                  priorLink !== undefined &&
                  priorLink.attempt_id !== reserved.attemptId
                )
                  throw new Error("Continuation suggestion identity changed");
                if (priorLink === undefined) {
                  const attempt = await trx
                    .selectFrom("group_work_attempts")
                    .select("reserved_at")
                    .where("attempt_id", "=", reserved.attemptId)
                    .executeTakeFirstOrThrow();
                  if (!current())
                    throw new Error("Continuation execution expired");
                  await trx
                    .insertInto(
                      "admitted_upload_continuation_suggestion_attempts",
                    )
                    .values({
                      continuation_id: input.continuationId,
                      attempt_id: reserved.attemptId,
                      reservation_id: grant.reservationId,
                      resource_payload: ingestResourceKey(grant.resource),
                      worker_fence: grant.workerFence,
                      funding_claim_id: funding.claim_id,
                      input_digest: input.inputDigest,
                      material_digest: input.materialDigest,
                      model_revision: material.target.modelRevision,
                      prompt_revision: material.target.promptRevision,
                      created_at: attempt.reserved_at,
                    })
                    .execute();
                }
                if (!current())
                  throw new Error("Continuation execution expired");
                return reserved;
              });
          }
          if (input.kind === "continue_settle_suggestion") {
            const ready =
              input.usage.kind === "known" && input.resultKind === "ready";
            if (!ready && input.text !== null) return { kind: "conflict" };
            const settle = async (trx: wr<Transaction<ControlSchema>>) => {
              if (
                !(await this.#currentContinuationGrant(trx, slot, auth)) ||
                !current()
              )
                return { kind: "pending" } as const;
              const linked = await trx
                .selectFrom("admitted_upload_continuation_suggestion_attempts")
                .selectAll()
                .where("continuation_id", "=", input.continuationId)
                .executeTakeFirst();
              const attempt = await trx
                .selectFrom("group_work_attempts")
                .selectAll()
                .where("attempt_id", "=", input.attemptId)
                .executeTakeFirst();
              if (
                linked === undefined ||
                attempt === undefined ||
                linked.attempt_id !== input.attemptId ||
                linked.reservation_id !== grant.reservationId ||
                linked.resource_payload !== ingestResourceKey(grant.resource) ||
                linked.worker_fence !== grant.workerFence ||
                linked.funding_claim_id !== funding.claim_id ||
                linked.input_digest !== input.inputDigest ||
                linked.material_digest !== input.materialDigest ||
                linked.model_revision !== material.target.modelRevision ||
                linked.prompt_revision !== material.target.promptRevision ||
                attempt.owner_tenant_id !== grant.scope.actorId ||
                attempt.work_key !== input.workKey ||
                attempt.group_id !== grant.scope.groupId ||
                attempt.assignment_id !== grant.scope.assignmentId ||
                attempt.assignment_epoch !== grant.scope.assignmentEpoch ||
                attempt.access_revision !== grant.scope.accessRevision ||
                attempt.rule_revision !== grant.scope.ruleRevision ||
                attempt.funding_claim_id !== funding.claim_id ||
                attempt.input_digest !== input.inputDigest ||
                attempt.target_key !== material.target.targetKey ||
                attempt.source_revision !== material.target.sourceRevision ||
                attempt.context_revision !== material.target.contextRevision ||
                attempt.memory_revision !== material.target.memoryRevision ||
                attempt.model_revision !== material.target.modelRevision ||
                attempt.prompt_revision !== material.target.promptRevision ||
                attempt.reply_language !== material.target.replyLanguage ||
                attempt.provider !== "openai"
              )
                return { kind: "conflict" } as const;
              const controlCurrent = (
                tx: wr<Transaction<ControlSchema>>,
              ): Promise<boolean> =>
                this.#currentContinuationPublication(
                  tx,
                  slot,
                  auth,
                  attempt.source_cache_revision,
                  current,
                );
              if (!(await controlCurrent(trx)))
                return { kind: "pending" } as const;
              const values =
                input.usage.kind === "known"
                  ? {
                      state: "known" as const,
                      input_tokens: input.usage.inputTokens,
                      output_tokens: input.usage.outputTokens,
                      total_tokens: input.usage.totalTokens,
                    }
                  : {
                      state:
                        input.usage.kind === "unknown"
                          ? ("unknown" as const)
                          : ("failed" as const),
                      input_tokens: null,
                      output_tokens: null,
                      total_tokens: null,
                    };
              let settled = attempt;
              if (attempt.state !== "reserved") {
                if (
                  attempt.state !== values.state ||
                  attempt.input_tokens !== values.input_tokens ||
                  attempt.output_tokens !== values.output_tokens ||
                  attempt.total_tokens !== values.total_tokens ||
                  attempt.result_kind !== input.resultKind
                )
                  return { kind: "conflict" } as const;
              } else {
                settled = {
                  ...attempt,
                  ...values,
                  result_kind: input.resultKind,
                  settled_at: new Date().toISOString(),
                };
                const changed = await trx
                  .updateTable("group_work_attempts")
                  .set({
                    ...values,
                    result_kind: input.resultKind,
                    settled_at: settled.settled_at,
                  })
                  .where("attempt_id", "=", input.attemptId)
                  .where("state", "=", "reserved")
                  .executeTakeFirst();
                if (changed.numUpdatedRows !== 1n || !current())
                  throw new Error("Continuation settlement changed");
              }
              if (!ready) {
                if (!current())
                  throw new Error("Continuation execution expired");
                return { kind: "settled" } as const;
              }
              const receipt = await this.#publishObservedSuggestion(
                trx,
                grant,
                material,
                settled,
                input.classificationReceiptId,
                input.text,
                controlCurrent,
              );
              if (receipt.kind !== "group_receipt" || !current())
                throw new Error("Continuation known result was not published");
              return receipt;
            };
            if (!ready) return this.#db.transaction().execute(settle);
            return owner.writer.publishContinuationSuggestion(
              {
                tenantId: grant.scope.actorId,
                databaseName: owner.name,
                batchId: input.batchId,
                memberIndex: input.memberIndex,
                workKey: input.workKey,
                workerFence: grant.workerFence,
                classificationReceiptId: input.classificationReceiptId,
                heads: material.heads,
              },
              input.continuationId,
              context.proof_digest,
              grant,
              current,
              async (
                proof: r<
                  import("../../storage/src/observed-work.js").ObservedFinalProof
                >,
              ) => {
                if (
                  proof.sourceRefId !== known.admitted.source_ref_id ||
                  proof.classificationReceiptId !==
                    input.classificationReceiptId ||
                  proof.effectiveReplyable !== material.effectiveReplyable ||
                  !current()
                )
                  return { kind: "pending" };
                const receipt = await this.#db.transaction().execute(settle);
                if (receipt.kind !== "group_receipt")
                  return { kind: "pending" };
                return receipt;
              },
            );
          }
          if (input.kind === "continue_finalize") {
            const evidence = await this.#readContinuedTerminalEvidence(
              owner.db,
              input.continuationId,
            );
            if (evidence === null || !current()) return { kind: "pending" };
            const attempt = await this.#db
              .selectFrom("group_work_attempts")
              .selectAll()
              .where("attempt_id", "=", input.attemptId)
              .executeTakeFirst();
            const linked = await this.#db
              .selectFrom("admitted_upload_continuation_suggestion_attempts")
              .selectAll()
              .where("continuation_id", "=", input.continuationId)
              .executeTakeFirst();
            if (
              attempt === undefined ||
              linked === undefined ||
              linked.attempt_id !== input.attemptId ||
              linked.reservation_id !== grant.reservationId ||
              linked.resource_payload !== ingestResourceKey(grant.resource) ||
              linked.worker_fence !== grant.workerFence ||
              linked.funding_claim_id !== funding.claim_id ||
              linked.model_revision !== material.target.modelRevision ||
              linked.prompt_revision !== material.target.promptRevision ||
              attempt.owner_tenant_id !== grant.scope.actorId ||
              attempt.work_key !== input.workKey ||
              attempt.group_id !== grant.scope.groupId ||
              attempt.assignment_id !== grant.scope.assignmentId ||
              attempt.assignment_epoch !== grant.scope.assignmentEpoch ||
              attempt.access_revision !== grant.scope.accessRevision ||
              attempt.rule_revision !== grant.scope.ruleRevision ||
              attempt.funding_claim_id !== funding.claim_id ||
              linked.material_digest !== input.materialDigest ||
              linked.input_digest !== input.inputDigest ||
              attempt.input_digest !== input.inputDigest ||
              attempt.target_key !== material.target.targetKey ||
              attempt.source_revision !== material.target.sourceRevision ||
              attempt.context_revision !== material.target.contextRevision ||
              attempt.memory_revision !== material.target.memoryRevision ||
              attempt.model_revision !== material.target.modelRevision ||
              attempt.prompt_revision !== material.target.promptRevision ||
              attempt.reply_language !== material.target.replyLanguage ||
              !current()
            )
              return { kind: "pending" };
            const controlCurrent = (
              trx: wr<Transaction<ControlSchema>>,
            ): Promise<boolean> =>
              this.#currentContinuationPublication(
                trx,
                slot,
                auth,
                attempt.source_cache_revision,
                current,
              );
            if (!material.effectiveReplyable) {
              if (
                attempt.state !== "not_requested" ||
                attempt.result_kind !== "no_suggestion" ||
                attempt.provider !== null
              )
                return { kind: "pending" };
              const receipt = await owner.writer.publishContinuationSuggestion(
                {
                  tenantId: grant.scope.actorId,
                  databaseName: owner.name,
                  batchId: input.batchId,
                  memberIndex: input.memberIndex,
                  workKey: input.workKey,
                  workerFence: grant.workerFence,
                  classificationReceiptId: input.classificationReceiptId,
                  heads: material.heads,
                },
                input.continuationId,
                context.proof_digest,
                grant,
                current,
                (
                  finalProof: r<
                    import("../../storage/src/observed-work.js").ObservedFinalProof
                  >,
                ) => {
                  if (
                    finalProof.sourceRefId !== known.admitted.source_ref_id ||
                    finalProof.effectiveReplyable ||
                    !current()
                  )
                    return Promise.resolve({ kind: "pending" } as const);
                  return this.#db
                    .transaction()
                    .execute((trx: wr<Transaction<ControlSchema>>) =>
                      this.#publishObservedSuggestion(
                        trx,
                        grant,
                        material,
                        attempt,
                        input.classificationReceiptId,
                        null,
                        controlCurrent,
                      ),
                    );
                },
              );
              if (receipt.kind !== "group_receipt" || !current())
                return { kind: "pending" };
            }
            const proof = await this.#db
              .transaction()
              .execute((trx: wr<Transaction<ControlSchema>>) =>
                this.#continuedTerminalProof(
                  trx,
                  evidence,
                  auth.original,
                  auth.originalAdmissionId,
                ),
              );
            if (
              proof === null ||
              proof.receipt.attemptId !== input.attemptId ||
              !current()
            )
              return { kind: "pending" };
            return owner.writer.finalizeContinuedObservedWork(
              {
                tenantId: grant.scope.actorId,
                databaseName: owner.name,
                batchId: input.batchId,
                memberIndex: input.memberIndex,
                workKey: input.workKey,
                workerFence: grant.workerFence,
                classificationReceiptId: input.classificationReceiptId,
                heads: material.heads,
              },
              {
                continuationId: input.continuationId,
                contextProofDigest: proof.contextProofDigest,
                continuationProofDigest: proof.continuationProofDigest,
                grant,
              },
              current,
              async (
                finalProof: r<
                  import("../../storage/src/observed-work.js").ObservedFinalProof
                >,
              ) => {
                if (
                  finalProof.sourceRefId !== known.admitted.source_ref_id ||
                  finalProof.classificationReceiptId !==
                    input.classificationReceiptId ||
                  finalProof.effectiveReplyable !==
                    material.effectiveReplyable ||
                  !current()
                )
                  return { kind: "pending" };
                return this.#db
                  .transaction()
                  .execute(async (trx: wr<Transaction<ControlSchema>>) => {
                    if (!(await controlCurrent(trx)))
                      return { kind: "pending" };
                    const checked = await this.#continuedTerminalProof(
                      trx,
                      evidence,
                      auth.original,
                      auth.originalAdmissionId,
                    );
                    return checked !== null &&
                      JSON.stringify(checked) === JSON.stringify(proof) &&
                      current()
                      ? checked.receipt
                      : { kind: "pending" };
                  });
              },
              (
                candidate: r<ObservedTerminalCandidate>,
                receipt: r<ObservedGroupReceipt>,
              ) =>
                this.#db
                  .transaction()
                  .execute((trx: wr<Transaction<ControlSchema>>) =>
                    this.#acceptObservedCandidate(
                      trx,
                      owner.name,
                      grant,
                      input.batchId,
                      attempt,
                      candidate,
                      receipt,
                      {
                        kind: "continued",
                        original: auth.original,
                        evidence,
                        proof,
                        originalAdmissionId: auth.originalAdmissionId,
                      },
                      controlCurrent,
                    ),
                  ),
            );
          }
          return { kind: "pending" };
        },
      );
      if (execution.current !== null && !execution.current())
        return { kind: "pending" };
      return result;
    } finally {
      this.#controlOperations.delete(controlPin.promise);
      controlPin.resolve();
    }
  }

  async observedWorkStep(
    credential: string,
    proposed: r<ObservedWorkStep>,
  ): Promise<ObservedWorkStepResult | IngestDenial> {
    if (this.#closed || this.#closing !== null)
      return { kind: "reservation_unavailable" };
    const controlPin = Promise.withResolvers<void>();
    this.#controlOperations.add(controlPin.promise);
    try {
      const input = ObservedWorkStep.assert(
        JSON.parse(JSON.stringify(proposed)),
      );
      const owner = this.#owners.get(input.reservationId);
      if (owner === undefined || owner.retiring || owner.operations.size >= 64)
        return { kind: "reservation_unavailable" };
      const pin = Promise.withResolvers<void>();
      owner.operations.add(pin.promise);
      const deadline = performance.now() + 5000;
      try {
        const slot = await this.#authenticatedSlot(credential);
        if (slot === null || slot.state !== "active")
          return { kind: "reservation_unavailable" };
        const auth = await this.#db
          .transaction()
          .execute(async (trx: wr<Transaction<ControlSchema>>) => {
            if (
              input.kind !== "settle_extraction" &&
              input.kind !== "settle_classification" &&
              input.kind !== "settle_suggestion"
            )
              return this.#firstOriginalGrant(trx, slot, input);
            // Usage settlement authenticates an already dispatched attempt. Current
            // group/source authority remains mandatory for every derived commit.
            const stage = await trx
              .selectFrom("ingest_stage_admissions")
              .selectAll()
              .where("id", "=", input.claimId)
              .where("reservation_id", "=", input.reservationId)
              .where("ticket_id", "=", input.grantId)
              .executeTakeFirst();
            const reservation = await trx
              .selectFrom("ingest_reservations")
              .selectAll()
              .where("id", "=", input.reservationId)
              .where("slot_id", "=", slot.id)
              .executeTakeFirst();
            if (
              stage === undefined ||
              reservation === undefined ||
              reservation.state !== "active" ||
              !(await this.#sameSlot(trx, slot, "active")) ||
              !(await this.#sameOwner(trx, reservation.tenant_id, owner))
            )
              return { kind: "reservation_unavailable" } as const;
            const saved = IngestSocketGrant.assert(
              JSON.parse(stage.grant_payload),
            );
            const declaration = StageDeclaration.assert(
              JSON.parse(stage.declaration_payload),
            );
            if (
              saved.reservationId !== reservation.id ||
              saved.grantId !== input.grantId ||
              saved.socketId !== input.socketId ||
              saved.scope.actorId !== reservation.tenant_id ||
              saved.workerFence !== reservation.worker_fence ||
              ingestResourceKey(saved.resource) !==
                reservation.resource_payload ||
              reservation.resource_payload !==
                ingestResourceKey(slotResource(slot)) ||
              declaration.batchId !== input.batchId ||
              declaration.operationId !== stage.operation_id ||
              input.memberIndex >= declaration.observationCount
            )
              return { kind: "batch_conflict" } as const;
            if (
              !(await this.#pinnedContextFence(reservation, owner)) ||
              owner.retiring ||
              this.#closed
            )
              return { kind: "reservation_unavailable" } as const;
            return {
              kind: "authorized",
              grant: saved,
              sessionUntil: 0,
            } as const;
          });
        if (auth.kind !== "authorized") return auth;
        const grant = auth.grant;
        const current = async (): Promise<boolean> => {
          if (
            this.#closed ||
            owner.retiring ||
            this.#owners.get(input.reservationId) !== owner ||
            performance.now() >= deadline
          )
            return false;
          const checked = await this.#db
            .transaction()
            .execute(async (trx: wr<Transaction<ControlSchema>>) =>
              this.#firstOriginalGrant(trx, slot, input),
            );
          const reservation = await this.#db
            .selectFrom("ingest_reservations")
            .selectAll()
            .where("id", "=", input.reservationId)
            .executeTakeFirst();
          return (
            checked.kind === "authorized" &&
            receivedGrantKey(checked.grant) === receivedGrantKey(grant) &&
            reservation !== undefined &&
            (await this.#pinnedContextFence(reservation, owner)) &&
            !this.#closed &&
            !owner.retiring &&
            performance.now() < deadline
          );
        };
        if (
          input.kind !== "settle_extraction" &&
          input.kind !== "settle_classification" &&
          input.kind !== "settle_suggestion" &&
          !(await current())
        )
          return { kind: "pending" };
        if (input.kind === "seal") {
          const proof = await this.#db
            .selectFrom("ingest_context_calls as call")
            .innerJoin(
              "ingest_context_tickets as ticket",
              "ticket.id",
              "call.ticket_id",
            )
            .select([
              "call.state",
              "call.ordinal",
              "call.expires_at",
              "ticket.scope_payload",
              "ticket.resource_payload",
              "ticket.worker_fence",
              "ticket.socket_id",
            ])
            .where("call.call_id", "=", input.context.callId)
            .where("call.ticket_id", "=", input.context.grantId)
            .where("call.reservation_id", "=", input.reservationId)
            .executeTakeFirst();
          if (
            proof === undefined ||
            proof.state !== "settled" ||
            proof.ordinal !== input.context.ordinal ||
            proof.socket_id !== input.context.socketId ||
            proof.expires_at <= new Date().toISOString() ||
            receivedScopeKey(
              IngestScope.assert(JSON.parse(proof.scope_payload)),
            ) !== receivedScopeKey(grant.scope) ||
            proof.resource_payload !== ingestResourceKey(grant.resource) ||
            proof.worker_fence !== grant.workerFence
          )
            return { kind: "pending" };
          const sealed = await owner.writer.resolveOrSealRequiredWork({
            tenantId: grant.scope.actorId,
            databaseName: owner.name,
            reservationId: input.reservationId,
            resourcePayload: ingestResourceKey(grant.resource),
            workerFence: grant.workerFence,
            batchId: input.batchId,
            memberIndex: input.memberIndex,
            eligibleMemberIndices: input.eligibleMemberIndices,
            scope: grant.scope,
            context: input.context,
            modelRevision: OPENAI_EXTRACTION_MODEL,
            promptRevision: OPENAI_EXTRACTION_PROMPT,
            extractionVersion: "observed-extraction-v1",
          });
          if (!("work" in sealed))
            return {
              kind: sealed.kind === "conflict" ? "conflict" : "pending",
            };
          if (sealed.semanticDigest !== input.semanticDigest)
            return { kind: "conflict" };
          if (!(await current())) return { kind: "pending" };
          const claim = await this.#db
            .transaction()
            .execute(async (trx: wr<Transaction<ControlSchema>>) => {
              const checked = await this.#firstOriginalGrant(trx, slot, input);
              if (
                checked.kind !== "authorized" ||
                receivedGrantKey(checked.grant) !== receivedGrantKey(grant)
              )
                return null;
              const prior = await trx
                .selectFrom("first_funding_claims")
                .selectAll()
                .where("owner_tenant_id", "=", grant.scope.actorId)
                .where("work_key", "=", sealed.work.work_key)
                .executeTakeFirst();
              if (prior !== undefined)
                return prior.owner_connection_id ===
                  grant.scope.ownerConnectionId &&
                  prior.chat_key === canonicalChatKey(grant.scope.chat)
                  ? prior
                  : null;
              const claimId = createHash("sha256")
                .update("telephone.first-funding-claim.v1\0")
                .update(
                  JSON.stringify([
                    grant.scope.actorId,
                    sealed.work.work_key,
                    grant.scope.groupId,
                    grant.scope.assignmentId,
                    grant.scope.assignmentEpoch,
                    grant.scope.accessRevision,
                    grant.scope.ruleRevision,
                  ]),
                )
                .digest("hex");
              const row = {
                claim_id: claimId,
                owner_tenant_id: grant.scope.actorId,
                work_key: sealed.work.work_key,
                group_id: grant.scope.groupId,
                assignment_id: grant.scope.assignmentId,
                assignment_epoch: grant.scope.assignmentEpoch,
                access_revision: grant.scope.accessRevision,
                rule_revision: grant.scope.ruleRevision,
                owner_connection_id: grant.scope.ownerConnectionId,
                chat_key: canonicalChatKey(grant.scope.chat),
                request_operation_id: input.claimId,
                reservation_id: input.reservationId,
                resource_payload: ingestResourceKey(grant.resource),
                worker_fence: grant.workerFence,
                created_at: new Date().toISOString(),
              };
              await trx
                .insertInto("first_funding_claims")
                .values(row)
                .execute();
              return row;
            });
          if (claim === null || !(await current())) return { kind: "pending" };
          return SealedObservedWork.assert({
            kind: sealed.kind,
            workKey: sealed.work.work_key,
            snapshotId: sealed.snapshotId,
            sourceRefId: sealed.sourceRefId,
            semanticDigest: sealed.semanticDigest,
            parentGeneration: sealed.parentGeneration,
            originalMessageAtExact: sealed.originalMessageAtExact,
            occurredAt: new Date(sealed.originalMessageAtExact).toISOString(),
            sourceStartAt: sealed.work.source_start_at,
            sourceEndAt: sealed.work.source_end_at,
            fundingClaimId: claim.claim_id,
          });
        }
        const use = await owner.db
          .selectFrom("snapshot_work_uses as use")
          .innerJoin(
            "observed_snapshot_admitted_sources as source",
            (
              join: r<
                import("kysely").JoinBuilder<
                  TenantSchema & { use: TenantSchema["snapshot_work_uses"] } & {
                    source: TenantSchema["observed_snapshot_admitted_sources"];
                  },
                  "use" | "source"
                >
              >,
            ) =>
              join
                .onRef("source.snapshot_id", "=", "use.snapshot_id")
                .onRef("source.ordinal", "=", "use.snapshot_ordinal"),
          )
          .innerJoin(
            "extraction_work_seals as work",
            "work.work_key",
            "use.work_key",
          )
          .selectAll("work")
          .select([
            "source.source_ref_id",
            "source.semantic_digest",
            "source.original_message_at_exact",
          ])
          .where("use.tenant_id", "=", grant.scope.actorId)
          .where("use.database_name", "=", owner.name)
          .where("use.batch_id", "=", input.batchId)
          .where("use.member_index", "=", input.memberIndex)
          .where("use.work_key", "=", input.workKey)
          .executeTakeFirst();
        if (
          use === undefined ||
          use.semantic_digest !== input.semanticDigest ||
          use.owner_connection_id !== grant.scope.ownerConnectionId ||
          use.chat_key !== canonicalChatKey(grant.scope.chat)
        )
          return { kind: "conflict" };
        const funding = await this.#db
          .selectFrom("first_funding_claims")
          .selectAll()
          .where("owner_tenant_id", "=", grant.scope.actorId)
          .where("work_key", "=", input.workKey)
          .executeTakeFirst();
        if (
          funding === undefined ||
          funding.owner_connection_id !== use.owner_connection_id ||
          funding.chat_key !== use.chat_key
        )
          return { kind: "pending" };
        if (input.kind === "settle_suggestion") {
          const values =
            input.usage.kind === "known"
              ? {
                  state: "known" as const,
                  input_tokens: input.usage.inputTokens,
                  output_tokens: input.usage.outputTokens,
                  total_tokens: input.usage.totalTokens,
                }
              : {
                  state:
                    input.usage.kind === "unknown"
                      ? ("unknown" as const)
                      : ("failed" as const),
                  input_tokens: null,
                  output_tokens: null,
                  total_tokens: null,
                };
          return this.#db
            .transaction()
            .execute(async (trx: wr<Transaction<ControlSchema>>) => {
              const attempt = await trx
                .selectFrom("group_work_attempts")
                .selectAll()
                .where("attempt_id", "=", input.attemptId)
                .where("owner_tenant_id", "=", grant.scope.actorId)
                .where("work_key", "=", input.workKey)
                .where("funding_claim_id", "=", funding.claim_id)
                .where("group_id", "=", grant.scope.groupId)
                .where("assignment_id", "=", grant.scope.assignmentId)
                .where("assignment_epoch", "=", grant.scope.assignmentEpoch)
                .where("input_digest", "=", input.inputDigest)
                .where("provider", "=", "openai")
                .executeTakeFirst();
              if (
                attempt === undefined ||
                this.#closed ||
                owner.retiring ||
                performance.now() >= deadline
              )
                return { kind: "pending" };
              if (attempt.state !== "reserved")
                return attempt.state === values.state &&
                  attempt.input_tokens === values.input_tokens &&
                  attempt.output_tokens === values.output_tokens &&
                  attempt.total_tokens === values.total_tokens &&
                  attempt.result_kind === input.resultKind
                  ? { kind: "settled" }
                  : { kind: "conflict" };
              await trx
                .updateTable("group_work_attempts")
                .set({
                  ...values,
                  result_kind: input.resultKind,
                  settled_at: new Date().toISOString(),
                })
                .where("attempt_id", "=", input.attemptId)
                .where("state", "=", "reserved")
                .executeTakeFirstOrThrow();
              return { kind: "settled" };
            });
        }
        if (
          input.kind === "group_material" ||
          input.kind === "reserve_suggestion"
        ) {
          const material = await this.#observedGroupMaterial(
            owner,
            grant,
            input.workKey,
            input.classificationReceiptId,
          );
          if (material === null || !(await current()))
            return { kind: "pending" };
          if (input.kind === "group_material") return material;
          if (material.materialDigest !== input.materialDigest)
            return { kind: "conflict" };
          const group = await this.#db
            .selectFrom("paid_groups")
            .select("source_cache_revision")
            .where("id", "=", grant.scope.groupId)
            .executeTakeFirst();
          if (group === undefined) return { kind: "pending" };
          return this.#db
            .transaction()
            .execute(async (trx: wr<Transaction<ControlSchema>>) => {
              const checked = await this.#firstOriginalGrant(trx, slot, input);
              if (
                checked.kind !== "authorized" ||
                receivedGrantKey(checked.grant) !== receivedGrantKey(grant) ||
                this.#closed ||
                owner.retiring ||
                performance.now() >= deadline
              )
                return { kind: "pending" };
              return this.#reserveObservedSuggestion(
                trx,
                grant,
                material,
                input,
                funding.claim_id,
                group.source_cache_revision,
                () =>
                  !this.#closed &&
                  !owner.retiring &&
                  performance.now() < deadline,
              );
            });
        }
        if (input.kind === "finalize") {
          const material = await this.#observedGroupMaterial(
            owner,
            grant,
            input.workKey,
            input.classificationReceiptId,
          );
          if (
            material === null ||
            material.materialDigest !== input.materialDigest ||
            !(await current())
          )
            return { kind: "pending" };
          const attempt = await this.#db
            .selectFrom("group_work_attempts")
            .selectAll()
            .where("attempt_id", "=", input.attemptId)
            .executeTakeFirst();
          if (
            attempt === undefined ||
            attempt.work_key !== input.workKey ||
            attempt.owner_tenant_id !== grant.scope.actorId ||
            attempt.group_id !== grant.scope.groupId ||
            attempt.assignment_id !== grant.scope.assignmentId ||
            attempt.assignment_epoch !== grant.scope.assignmentEpoch ||
            attempt.access_revision !== grant.scope.accessRevision ||
            attempt.rule_revision !== grant.scope.ruleRevision ||
            attempt.funding_claim_id !== funding.claim_id ||
            attempt.input_digest !== input.inputDigest ||
            attempt.target_key !== material.target.targetKey ||
            attempt.source_revision !== material.target.sourceRevision ||
            attempt.context_revision !== material.target.contextRevision ||
            attempt.memory_revision !== material.target.memoryRevision ||
            attempt.model_revision !== material.target.modelRevision ||
            attempt.prompt_revision !== material.target.promptRevision ||
            attempt.reply_language !== material.target.replyLanguage ||
            (material.effectiveReplyable
              ? attempt.state !== "known" ||
                attempt.result_kind !== "ready" ||
                attempt.provider !== "openai"
              : attempt.state !== "not_requested" ||
                attempt.result_kind !== "no_suggestion" ||
                attempt.provider !== null)
          )
            return { kind: "pending" };
          const controlCurrent = async (
            trx: wr<Transaction<ControlSchema>>,
          ): Promise<boolean> => {
            if (
              this.#closed ||
              owner.retiring ||
              this.#owners.get(input.reservationId) !== owner ||
              performance.now() >= deadline
            )
              return false;
            const auth = await this.#firstOriginalGrant(trx, slot, input);
            const group = await trx
              .selectFrom("paid_groups")
              .select("source_cache_revision")
              .where("id", "=", grant.scope.groupId)
              .executeTakeFirst();
            const barrier = await trx
              .selectFrom("source_cache_barriers as barrier")
              .innerJoin(
                "chat_assignments as assignment",
                "assignment.owner_tenant_id",
                "barrier.owner_tenant_id",
              )
              .select("barrier.operation_id")
              .where("assignment.group_id", "=", grant.scope.groupId)
              .where("assignment.active", "=", 1)
              .whereRef("assignment.chat_key", "=", "barrier.chat_key")
              .where("barrier.state", "=", "pending")
              .limit(1)
              .executeTakeFirst();
            return (
              auth.kind === "authorized" &&
              receivedGrantKey(auth.grant) === receivedGrantKey(grant) &&
              group?.source_cache_revision === attempt.source_cache_revision &&
              barrier === undefined &&
              !this.#closed &&
              !owner.retiring &&
              performance.now() < deadline
            );
          };
          const finalized = await owner.writer.finalizeObservedWork(
            {
              tenantId: grant.scope.actorId,
              databaseName: owner.name,
              batchId: input.batchId,
              memberIndex: input.memberIndex,
              workKey: input.workKey,
              workerFence: grant.workerFence,
              classificationReceiptId: input.classificationReceiptId,
              heads: material.heads,
            },
            async (
              proof: r<
                import("../../storage/src/observed-work.js").ObservedFinalProof
              >,
            ): Promise<ObservedGroupReceipt | { kind: "pending" }> => {
              if (
                proof.sourceRefId !== use.source_ref_id ||
                proof.classificationReceiptId !==
                  input.classificationReceiptId ||
                proof.effectiveReplyable !== material.effectiveReplyable
              )
                return { kind: "pending" };
              return this.#db
                .transaction()
                .execute(
                  async (
                    trx: wr<Transaction<ControlSchema>>,
                  ): Promise<ObservedGroupReceipt | { kind: "pending" }> => {
                    return this.#publishObservedSuggestion(
                      trx,
                      grant,
                      material,
                      attempt,
                      input.classificationReceiptId,
                      input.text,
                      controlCurrent,
                    );
                  },
                );
            },
            async (
              candidate: r<
                import("../../storage/src/observed-work.js").ObservedTerminalCandidate
              >,
              groupReceipt: r<ObservedGroupReceipt>,
            ) =>
              this.#db
                .transaction()
                .execute(async (trx: wr<Transaction<ControlSchema>>) => {
                  return this.#acceptObservedCandidate(
                    trx,
                    owner.name,
                    grant,
                    input.batchId,
                    attempt,
                    candidate,
                    groupReceipt,
                    { kind: "original" },
                    controlCurrent,
                  );
                }),
          );
          if (
            finalized.kind === "member_committed" &&
            !(await this.#db
              .transaction()
              .execute((trx: wr<Transaction<ControlSchema>>) =>
                controlCurrent(trx),
              ))
          )
            return { kind: "pending" };
          return finalized;
        }
        if (input.kind === "prior_heads") {
          const result = await owner.writer.readSealedPriorHeads(
            input.workKey,
            grant.workerFence,
            grant.scope.chat,
          );
          return (await current()) ? result : { kind: "pending" };
        }
        if (
          input.kind === "reserve_extraction" ||
          input.kind === "reserve_classification"
        ) {
          const base = {
            workKey: input.workKey,
            fundingClaimId: funding.claim_id,
            workerFence: grant.workerFence,
            inputDigest: input.inputDigest,
            deadlineAt: input.deadlineAt,
          };
          const result =
            input.kind === "reserve_extraction"
              ? await owner.writer.reserveExtractionAttempt({
                  ...base,
                  modelRevision: OPENAI_EXTRACTION_MODEL,
                  promptRevision: OPENAI_EXTRACTION_PROMPT,
                })
              : await owner.writer.reserveClassificationAttempt({
                  ...base,
                  sourceRefId: use.source_ref_id,
                  classificationRevision: input.classificationRevision,
                  modelRevision: OPENAI_REPLYABILITY_MODEL,
                  promptRevision: OPENAI_REPLYABILITY_PROMPT,
                });
          if (!(await current())) return { kind: "pending" };
          if (result.kind === "reserved" || result.kind === "existing_pending")
            return {
              kind: result.kind,
              attemptId: result.attemptId,
              workKey: input.workKey,
              fundingClaimId: funding.claim_id,
              inputDigest: input.inputDigest,
            };
          if (result.kind === "reused_complete") {
            if (input.kind === "reserve_extraction") return result;
            const receipt = await owner.db
              .selectFrom("classification_receipts")
              .selectAll()
              .where("receipt_id", "=", result.receiptId)
              .executeTakeFirst();
            if (receipt === undefined) return { kind: "conflict" };
            const checked = await owner.writer.recordClassificationReceipt(
              { tenantId: grant.scope.actorId, workerFence: grant.workerFence },
              {
                workKey: input.workKey,
                attemptId: result.attemptId,
                inputDigest: input.inputDigest,
                modelRevision: OPENAI_REPLYABILITY_MODEL,
                promptRevision: OPENAI_REPLYABILITY_PROMPT,
              },
              {
                sourceRefId: use.source_ref_id,
                classificationRevision: input.classificationRevision,
                replyable: receipt.replyable === 1,
              },
            );
            if (!(await current())) return { kind: "pending" };
            return "receiptId" in checked
              ? {
                  kind: "classified",
                  receiptId: checked.receiptId,
                  effectiveReplyable: checked.effectiveReplyable,
                }
              : { kind: "pending" };
          }
          return { kind: result.kind === "conflict" ? "conflict" : "pending" };
        }
        if (
          input.kind === "settle_extraction" ||
          input.kind === "settle_classification"
        ) {
          const settled = {
            workerFence: grant.workerFence,
            attemptId: input.attemptId,
            workKey: input.workKey,
            fundingClaimId: funding.claim_id,
            inputDigest: input.inputDigest,
            resultKind: input.resultKind,
            usage: input.usage,
          };
          const result =
            input.kind === "settle_extraction"
              ? await owner.writer.settleExtractionAttempt(settled)
              : await owner.writer.settleClassificationAttempt(settled);
          return result === "conflict"
            ? { kind: "conflict" }
            : { kind: "settled" };
        }
        if (input.kind === "commit_classification") {
          const result = await owner.writer.recordClassificationReceipt(
            { tenantId: grant.scope.actorId, workerFence: grant.workerFence },
            {
              workKey: input.workKey,
              attemptId: input.attemptId,
              inputDigest: input.inputDigest,
              modelRevision: OPENAI_REPLYABILITY_MODEL,
              promptRevision: OPENAI_REPLYABILITY_PROMPT,
            },
            {
              sourceRefId: use.source_ref_id,
              classificationRevision: input.classificationRevision,
              replyable: input.replyable,
            },
          );
          if (!(await current())) return { kind: "pending" };
          return "receiptId" in result
            ? {
                kind: "classified",
                receiptId: result.receiptId,
                effectiveReplyable: result.effectiveReplyable,
              }
            : { kind: result.kind === "conflict" ? "conflict" : "pending" };
        }
        if (input.kind !== "commit_extraction") return { kind: "conflict" };
        const attempt = await owner.db
          .selectFrom("extraction_attempts")
          .selectAll()
          .where("attempt_id", "=", input.attemptId)
          .where("work_key", "=", input.workKey)
          .executeTakeFirst();
        if (
          attempt === undefined ||
          attempt.funding_claim_id !== funding.claim_id ||
          attempt.input_digest !== input.inputDigest ||
          attempt.state !== "known" ||
          attempt.model_revision !== use.model_revision ||
          attempt.prompt_revision !== use.prompt_revision ||
          attempt.settled_at === null
        )
          return { kind: "pending" };
        const parsedResultDigest = createHash("sha256")
          .update("telephone.observed-extraction-result.v1\0")
          .update(
            JSON.stringify(
              input.candidate === null
                ? ["no_candidate"]
                : [
                    "candidate",
                    input.candidate.content,
                    [...input.candidate.sourceRefIds].sort(
                      (left: string, right: string) =>
                        Buffer.compare(Buffer.from(left), Buffer.from(right)),
                    ),
                    [...input.candidate.supersedesIds].sort(
                      (left: string, right: string) =>
                        Buffer.compare(Buffer.from(left), Buffer.from(right)),
                    ),
                    input.candidate.calendar.map(
                      (entry: r<(typeof input.candidate.calendar)[number]>) =>
                        entry.kind === "cancel"
                          ? [entry.kind, [1, entry.previousEntryId]]
                          : entry.kind === "date"
                            ? [
                                entry.kind,
                                entry.previousEntryId === null
                                  ? [0]
                                  : [1, entry.previousEntryId],
                                entry.fromDate,
                                entry.toDate,
                              ]
                            : [
                                entry.kind,
                                entry.previousEntryId === null
                                  ? [0]
                                  : [1, entry.previousEntryId],
                                entry.fromAt,
                                entry.toAt,
                                entry.timeZone,
                                entry.timeZoneSourceRefId,
                              ],
                    ),
                  ],
            ),
          )
          .digest("hex");
        const receiptId = createHash("sha256")
          .update("telephone.observed-extraction-receipt.v1\0")
          .update(JSON.stringify([input.workKey, parsedResultDigest]))
          .digest("hex");
        const source = {
          sourceRefId: use.source_ref_id,
          occurredAt: new Date(use.original_message_at_exact).toISOString(),
          primary: true,
        };
        const outcome = {
          workKey: input.workKey,
          attemptId: input.attemptId,
          parsedResultDigest,
        };
        if (input.candidate === null) {
          const result = await owner.writer.commitNoMemoryOutcome(
            {
              jobKey: input.workKey,
              receiptId,
              fundingGroupId: funding.group_id,
              workerFence: grant.workerFence,
              connectionId: grant.scope.ownerConnectionId,
              chat: grant.scope.chat,
              sourceStartAt: use.source_start_at,
              sourceEndAt: use.source_end_at,
              sources: [source],
              model: use.model_revision,
              promptVersion: use.prompt_revision,
              extractionVersion: use.extraction_version,
              completedAt: attempt.settled_at,
            },
            outcome,
          );
          return "receiptId" in result && (await current())
            ? { kind: "committed", receiptId: result.receiptId }
            : { kind: "pending" };
        }
        const prior = await owner.writer.readSealedPriorHeads(
          input.workKey,
          grant.workerFence,
          grant.scope.chat,
        );
        if (prior.kind !== "prior_heads") return { kind: "pending" };
        const job: MemoryCandidateJob = {
          connectionId: grant.scope.ownerConnectionId,
          chat: grant.scope.chat,
          sourceStartAt: use.source_start_at,
          sourceEndAt: use.source_end_at,
          admittedEvidence: [
            {
              ...source,
              connectionId: grant.scope.ownerConnectionId,
              chat: grant.scope.chat,
            },
          ],
          supersedableMemories: prior.memories.map(
            (head: r<(typeof prior.memories)[number]>) => ({
              id: head.id,
              connectionId: head.connectionId,
              chat: head.chat,
            }),
          ),
          admittedCalendarEntries: prior.calendarEntries.map(
            (head: r<(typeof prior.calendarEntries)[number]>) => ({
              id: head.id,
              memoryId: head.memoryId,
              connectionId: head.connectionId,
              chat: head.chat,
            }),
          ),
        };
        const candidate = input.candidate;
        const validated = validateMemoryCandidate(candidate, job, {
          jobKey: input.workKey,
          receiptId,
          fundingGroupId: funding.group_id,
          workerFence: grant.workerFence,
          memoryId: receiptId,
          calendarEntryIds: candidate.calendar.map(
            (_value: r<(typeof candidate.calendar)[number]>, index: number) =>
              createHash("sha256")
                .update("telephone.observed-calendar-id.v1\0")
                .update(JSON.stringify([receiptId, index]))
                .digest("hex"),
          ),
          recordedAt: attempt.settled_at,
          extractionVersion: use.extraction_version,
        });
        if (validated.kind !== "valid") return { kind: "conflict" };
        const result = await owner.writer.commitMemoryOutcome(
          validated.input,
          outcome,
        );
        return "receiptId" in result && (await current())
          ? { kind: "committed", receiptId: result.receiptId }
          : { kind: "pending" };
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
        .where("state", "in", ["active", "reserving", "quarantined"])
        .orderBy("id", "desc")
        .executeTakeFirst();
      if (last === undefined) return;
      let cursor = "";
      while (true) {
        const rows = await this.#db
          .selectFrom("ingest_reservations")
          .selectAll()
          .where("state", "in", ["active", "reserving", "quarantined"])
          .where("id", ">", cursor)
          .where("id", "<=", last.id)
          .orderBy("id")
          .limit(64)
          .execute();
        if (rows.length === 0) return;
        for (const row of rows) {
          await this.#quarantine(row, "startup");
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
    const completion = Promise.withResolvers<void>();
    this.#closing = completion.promise;
    for (const owner of this.#owners.values())
      owner.continuationExecutions.clear();
    for (const timer of this.#expiryTimers.values()) clearTimeout(timer);
    this.#expiryTimers.clear();
    const drain = async (): Promise<void> => {
      await this.#replacementManager?.close();
      for (const owner of this.#owners.values()) owner.retiring = true;
      await Promise.allSettled([...this.#starting.values()]);
      await Promise.allSettled([
        ...this.#activations.values(),
        ...this.#contextTasks,
        ...this.#controlOperations,
      ]);
      this.#closed = true;
      const retired = await Promise.allSettled(
        [...this.#owners.values()].map((owner: wr<OwnerDatabase>) =>
          this.#retireOwner(owner),
        ),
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
    };
    void drain().then(completion.resolve, completion.reject);
    return this.#closing;
  }
}
