import { sql, type Kysely, type Transaction } from "kysely";

import type { ControlSchema } from "../../storage/src/control.js";
import type { TenantSchema } from "../../storage/src/tenant.js";

export interface ResolvedSuggestionTarget {
  groupId: string;
  targetKey: string;
  mappings: readonly {
    ownerTenantId: string;
    chatKey: string;
    sourceRefId: string;
  }[];
  sourceRevision: string;
  contextRevision: string;
  memoryRevision: string;
  modelRevision: string;
  promptRevision: string;
  replyLanguage: string;
}

export interface SuggestionDependency {
  ownerTenantId: string;
  memoryId: string;
}

export interface SuggestionReservation {
  actorTenantId: string;
  target: ResolvedSuggestionTarget;
  generation: number;
  accessRevision: number;
  sourceCacheRevision: number;
  assignmentId: string;
  assignmentEpoch: number;
}

export type ResolveSuggestionTenant = (
  ownerTenantId: string,
  databaseName: string,
) => Promise<Kysely<TenantSchema>>;

export type SuggestionReserveResult =
  | { kind: "reserved"; reservation: SuggestionReservation }
  | { kind: "not_authorized" | "unavailable" };

export type SuggestionPublishResult =
  { kind: "published" } | { kind: "stale" | "not_authorized" | "unavailable" };

export type SuggestionReadResult =
  | { kind: "ready"; text: string; suggestionId: string }
  | { kind: "missing" | "not_authorized" | "unavailable" };

type ControlReader = Kysely<ControlSchema> | Transaction<ControlSchema>;

interface AssignedChat {
  assignmentId: string;
  epoch: number;
  databaseName: string;
  network: string;
  accountId: string;
  realmId: string | null;
  conversationId: string;
}

interface PublishedSnapshot {
  id: string;
  text: string;
  generation: number;
  dependencies: SuggestionDependency[];
}

function bounded(value: string, maximum: number): boolean {
  return value.length > 0 && value.length <= maximum;
}

function validTarget(target: r<ResolvedSuggestionTarget>): boolean {
  if (
    !target.targetKey.startsWith("v1:") ||
    target.targetKey.length === 3 ||
    !bounded(target.targetKey, 2048) ||
    target.mappings.length < 1 ||
    target.mappings.length > 16 ||
    !bounded(target.groupId, 256) ||
    !bounded(target.sourceRevision, 256) ||
    !bounded(target.contextRevision, 256) ||
    !bounded(target.memoryRevision, 256) ||
    !bounded(target.modelRevision, 256) ||
    !bounded(target.promptRevision, 256) ||
    !bounded(target.replyLanguage, 64)
  ) {
    return false;
  }
  const unique = new Set<string>();
  for (const mapping of target.mappings) {
    if (
      !bounded(mapping.ownerTenantId, 256) ||
      !bounded(mapping.chatKey, 2048) ||
      !bounded(mapping.sourceRefId, 256)
    ) {
      return false;
    }
    const key = JSON.stringify([mapping.ownerTenantId, mapping.chatKey]);
    if (unique.has(key)) return false;
    unique.add(key);
  }
  return true;
}

async function groupRevisions(
  db: r<ControlReader>,
  actorTenantId: string,
  groupId: string,
): Promise<{ accessRevision: number; sourceCacheRevision: number } | null> {
  const row = await db
    .selectFrom("paid_groups as group")
    .innerJoin(
      "group_entitlements as entitlement",
      "entitlement.group_id",
      "group.id",
    )
    .innerJoin("memberships as member", "member.group_id", "group.id")
    .innerJoin("tenants as owner", "owner.tenant_id", "group.owner_tenant_id")
    .select(["group.access_revision", "group.source_cache_revision"])
    .where("group.id", "=", groupId)
    .where("group.status", "=", "active")
    .where("entitlement.active", "=", 1)
    .where("member.tenant_id", "=", actorTenantId)
    .where("member.active", "=", 1)
    .where("owner.ready", "=", 1)
    .executeTakeFirst();
  return row === undefined
    ? null
    : {
        accessRevision: row.access_revision,
        sourceCacheRevision: row.source_cache_revision,
      };
}

async function groupHasPendingSourceChange(
  db: r<ControlReader>,
  groupId: string,
): Promise<boolean> {
  const row = await db
    .selectFrom("source_cache_barriers as barrier")
    .innerJoin(
      "chat_assignments as assignment",
      "assignment.owner_tenant_id",
      "barrier.owner_tenant_id",
    )
    .select("barrier.operation_id")
    .where("assignment.group_id", "=", groupId)
    .whereRef("assignment.chat_key", "=", "barrier.chat_key")
    .where("assignment.active", "=", 1)
    .where("barrier.state", "=", "pending")
    .limit(1)
    .executeTakeFirst();
  return row !== undefined;
}

async function assignedChat(
  db: r<ControlReader>,
  groupId: string,
  ownerTenantId: string,
  chatKey: string,
): Promise<AssignedChat | null> {
  const row = await db
    .selectFrom("chat_assignments as assignment")
    .innerJoin("memberships as owner", "owner.group_id", "assignment.group_id")
    .innerJoin(
      "tenants as tenant",
      "tenant.tenant_id",
      "assignment.owner_tenant_id",
    )
    .innerJoin(
      "owner_chat_bindings as chat",
      "chat.chat_key",
      "assignment.chat_key",
    )
    .select([
      "assignment.id as assignmentId",
      "assignment.epoch as epoch",
      "tenant.database_name as databaseName",
      "chat.network as network",
      "chat.account_id as accountId",
      "chat.realm_id as realmId",
      "chat.conversation_id as conversationId",
    ])
    .where("assignment.group_id", "=", groupId)
    .where("assignment.owner_tenant_id", "=", ownerTenantId)
    .where("assignment.chat_key", "=", chatKey)
    .where("assignment.active", "=", 1)
    .whereRef("owner.tenant_id", "=", "assignment.owner_tenant_id")
    .where("owner.active", "=", 1)
    .where("tenant.ready", "=", 1)
    .whereRef("chat.owner_tenant_id", "=", "assignment.owner_tenant_id")
    .executeTakeFirst();
  return row ?? null;
}

async function targetAssignments(
  db: r<ControlReader>,
  target: r<ResolvedSuggestionTarget>,
): Promise<AssignedChat[] | null> {
  const assigned: AssignedChat[] = [];
  for (const mapping of target.mappings) {
    const row = await assignedChat(
      db,
      target.groupId,
      mapping.ownerTenantId,
      mapping.chatKey,
    );
    if (row === null) return null;
    assigned.push(row);
  }
  return assigned;
}

async function dependencyAssignment(
  db: r<ControlReader>,
  groupId: string,
  ownerTenantId: string,
  memory: r<{
    network: string;
    account_id: string;
    realm_id: string | null;
    conversation_id: string;
  }>,
): Promise<AssignedChat | null> {
  if (
    memory.network !== "whatsapp" &&
    memory.network !== "instagram" &&
    memory.network !== "facebook_messenger"
  ) {
    return null;
  }
  let query = db
    .selectFrom("chat_assignments as assignment")
    .innerJoin("memberships as owner", "owner.group_id", "assignment.group_id")
    .innerJoin(
      "tenants as tenant",
      "tenant.tenant_id",
      "assignment.owner_tenant_id",
    )
    .innerJoin(
      "owner_chat_bindings as chat",
      "chat.chat_key",
      "assignment.chat_key",
    )
    .select([
      "assignment.id as assignmentId",
      "assignment.epoch as epoch",
      "tenant.database_name as databaseName",
      "chat.network as network",
      "chat.account_id as accountId",
      "chat.realm_id as realmId",
      "chat.conversation_id as conversationId",
    ])
    .where("assignment.group_id", "=", groupId)
    .where("assignment.owner_tenant_id", "=", ownerTenantId)
    .where("assignment.active", "=", 1)
    .whereRef("owner.tenant_id", "=", "assignment.owner_tenant_id")
    .where("owner.active", "=", 1)
    .where("tenant.ready", "=", 1)
    .whereRef("chat.owner_tenant_id", "=", "assignment.owner_tenant_id")
    .where("chat.network", "=", memory.network)
    .where("chat.account_id", "=", memory.account_id)
    .where("chat.conversation_id", "=", memory.conversation_id);
  query =
    memory.realm_id === null
      ? query.where("chat.realm_id", "is", null)
      : query.where("chat.realm_id", "=", memory.realm_id);
  const row = await query.executeTakeFirst();
  return row ?? null;
}

async function evidenceCurrent(
  db: r<Kysely<TenantSchema>>,
  sourceRefId: string,
  chat: r<AssignedChat>,
): Promise<boolean> {
  const source = await db
    .selectFrom("source_refs as source")
    .innerJoin("source_heads as head", "head.message_key", "source.message_key")
    .innerJoin(
      "source_parent_heads as parent",
      "parent.parent_key",
      "source.parent_key",
    )
    .select([
      "source.network",
      "source.account_id",
      "source.realm_id",
      "source.conversation_id",
    ])
    .where("source.id", "=", sourceRefId)
    .where("source.status", "=", "present")
    .where("parent.status", "=", "active")
    .where("head.current_source_ref_id", "=", sourceRefId)
    .executeTakeFirst();
  return (
    source !== undefined &&
    source.network === chat.network &&
    source.account_id === chat.accountId &&
    source.realm_id === chat.realmId &&
    source.conversation_id === chat.conversationId
  );
}

async function validateTenantEvidence(
  control: r<ControlReader>,
  resolveTenant: r<ResolveSuggestionTenant>,
  target: r<ResolvedSuggestionTarget>,
  dependencies: r<readonly SuggestionDependency[]>,
): Promise<boolean> {
  if (dependencies.length > 32) return false;
  const unique = new Set<string>();
  const tenantDbs = new Map<string, Kysely<TenantSchema>>();
  const getTenant = async (ownerTenantId: string, databaseName: string) => {
    const existing = tenantDbs.get(ownerTenantId);
    if (existing !== undefined) return existing;
    const db = await resolveTenant(ownerTenantId, databaseName);
    const identity = await db
      .selectFrom("tenant_identity")
      .select(["tenant_id", "database_name"])
      .where("id", "=", 1)
      .executeTakeFirst();
    if (
      identity?.tenant_id !== ownerTenantId ||
      identity.database_name !== databaseName
    ) {
      return null;
    }
    tenantDbs.set(ownerTenantId, db);
    return db;
  };

  try {
    const mappings = await targetAssignments(control, target);
    if (mappings === null) return false;
    for (const [index, mapping] of target.mappings.entries()) {
      const chat = mappings[index];
      if (chat === undefined) return false;
      const tenant = await getTenant(mapping.ownerTenantId, chat.databaseName);
      if (
        tenant === null ||
        !(await evidenceCurrent(tenant, mapping.sourceRefId, chat))
      ) {
        return false;
      }
    }

    for (const dependency of dependencies) {
      if (
        !bounded(dependency.ownerTenantId, 256) ||
        !bounded(dependency.memoryId, 256)
      ) {
        return false;
      }
      const key = JSON.stringify([
        dependency.ownerTenantId,
        dependency.memoryId,
      ]);
      if (unique.has(key)) return false;
      unique.add(key);
      const owner = await control
        .selectFrom("tenants")
        .select("database_name")
        .where("tenant_id", "=", dependency.ownerTenantId)
        .where("ready", "=", 1)
        .executeTakeFirst();
      if (owner === undefined) return false;
      const tenant = await getTenant(
        dependency.ownerTenantId,
        owner.database_name,
      );
      if (tenant === null) return false;
      const memory = await tenant
        .selectFrom("memory_events as memory")
        .innerJoin("memory_active as active", "active.memory_id", "memory.id")
        .select([
          "memory.network",
          "memory.account_id",
          "memory.realm_id",
          "memory.conversation_id",
        ])
        .where("memory.id", "=", dependency.memoryId)
        .executeTakeFirst();
      if (memory === undefined) return false;
      const assigned = await dependencyAssignment(
        control,
        target.groupId,
        dependency.ownerTenantId,
        memory,
      );
      if (assigned === null) return false;
      const citations = await tenant
        .selectFrom("memory_citations")
        .select("source_ref_id")
        .where("memory_id", "=", dependency.memoryId)
        .limit(65)
        .execute();
      if (citations.length < 1 || citations.length > 64) return false;
      for (const citation of citations) {
        if (
          !(await evidenceCurrent(tenant, citation.source_ref_id, assigned))
        ) {
          return false;
        }
      }
    }
    return true;
  } catch {
    return false;
  }
}

export async function reserveSuggestion(
  db: wr<Kysely<ControlSchema>>,
  actorTenantId: string,
  target: r<ResolvedSuggestionTarget>,
): Promise<SuggestionReserveResult> {
  return db
    .transaction()
    .execute((trx: wr<Transaction<ControlSchema>>) =>
      reserveSuggestionInTransaction(trx, actorTenantId, target),
    );
}

export async function reserveSuggestionInTransaction(
  trx: wr<Transaction<ControlSchema>>,
  actorTenantId: string,
  target: r<ResolvedSuggestionTarget>,
): Promise<SuggestionReserveResult> {
  if (!validTarget(target) || !bounded(actorTenantId, 256))
    return { kind: "unavailable" };
  const revision = await groupRevisions(trx, actorTenantId, target.groupId);
  if (revision === null) return { kind: "not_authorized" };
  if (await groupHasPendingSourceChange(trx, target.groupId))
    return { kind: "unavailable" };
  const assignments = await targetAssignments(trx, target);
  const primary = assignments?.[0];
  if (primary === undefined) return { kind: "not_authorized" };
  const prior = await trx
    .selectFrom("suggestion_slot_generations")
    .select("generation")
    .where("group_id", "=", target.groupId)
    .where("target_key", "=", target.targetKey)
    .executeTakeFirst();
  if (
    prior !== undefined &&
    (!Number.isSafeInteger(prior.generation) ||
      prior.generation < 0 ||
      prior.generation >= Number.MAX_SAFE_INTEGER)
  )
    return { kind: "unavailable" };
  await sql`INSERT OR IGNORE INTO suggestion_slot_generations
    (group_id,target_key,generation) VALUES (${target.groupId},${target.targetKey},0)`.execute(
    trx,
  );
  await trx
    .updateTable("suggestion_slot_generations")
    .set({ generation: sql<number>`generation + 1` })
    .where("group_id", "=", target.groupId)
    .where("target_key", "=", target.targetKey)
    .where("generation", "<", Number.MAX_SAFE_INTEGER)
    .executeTakeFirstOrThrow();
  const slot = await trx
    .selectFrom("suggestion_slot_generations")
    .select("generation")
    .where("group_id", "=", target.groupId)
    .where("target_key", "=", target.targetKey)
    .executeTakeFirstOrThrow();
  if (!Number.isSafeInteger(slot.generation) || slot.generation < 1)
    throw new Error("Invalid suggestion generation");
  return {
    kind: "reserved",
    reservation: {
      actorTenantId,
      target,
      generation: slot.generation,
      accessRevision: revision.accessRevision,
      sourceCacheRevision: revision.sourceCacheRevision,
      assignmentId: primary.assignmentId,
      assignmentEpoch: primary.epoch,
    },
  };
}

export async function publishSuggestion(
  db: wr<Kysely<ControlSchema>>,
  resolveTenant: r<ResolveSuggestionTenant>,
  reservation: r<SuggestionReservation>,
  candidate: r<{ text: string; dependencies: readonly SuggestionDependency[] }>,
): Promise<SuggestionPublishResult> {
  const expectedAccessRevision = reservation.accessRevision;
  const expectedSourceCacheRevision = reservation.sourceCacheRevision;
  if (
    !Number.isSafeInteger(expectedAccessRevision) ||
    expectedAccessRevision < 0 ||
    !Number.isSafeInteger(expectedSourceCacheRevision) ||
    expectedSourceCacheRevision < 0
  )
    return { kind: "unavailable" };
  if (
    !validTarget(reservation.target) ||
    !bounded(candidate.text, 4000) ||
    candidate.dependencies.length > 32
  ) {
    return { kind: "unavailable" };
  }
  if (
    !(await validateTenantEvidence(
      db,
      resolveTenant,
      reservation.target,
      candidate.dependencies,
    ))
  ) {
    return { kind: "unavailable" };
  }
  const result = await db
    .transaction()
    .execute((trx: wr<Transaction<ControlSchema>>) =>
      publishSuggestionInTransaction(trx, reservation, candidate),
    );
  return result.kind === "published" ? { kind: "published" } : result;
}

// The caller must validate tenant evidence before entering this control-only
// kernel. Plan038 callers hold the owner writer sequence through this cut.
export async function publishSuggestionInTransaction(
  trx: wr<Transaction<ControlSchema>>,
  reservation: r<SuggestionReservation>,
  candidate: r<{ text: string; dependencies: readonly SuggestionDependency[] }>,
): Promise<
  | { kind: "published"; publicationId: string; slotGeneration: number }
  | { kind: "stale" | "not_authorized" | "unavailable" }
> {
  const expectedAccessRevision = reservation.accessRevision;
  const expectedSourceCacheRevision = reservation.sourceCacheRevision;
  if (
    !validTarget(reservation.target) ||
    !Number.isSafeInteger(expectedAccessRevision) ||
    expectedAccessRevision < 0 ||
    !Number.isSafeInteger(expectedSourceCacheRevision) ||
    expectedSourceCacheRevision < 0 ||
    !bounded(candidate.text, 4000) ||
    candidate.dependencies.length > 32
  )
    return { kind: "unavailable" };

  const revision = await groupRevisions(
    trx,
    reservation.actorTenantId,
    reservation.target.groupId,
  );
  if (revision === null) return { kind: "not_authorized" };
  if (await groupHasPendingSourceChange(trx, reservation.target.groupId)) {
    return { kind: "unavailable" };
  }
  if (
    revision.accessRevision !== expectedAccessRevision ||
    revision.sourceCacheRevision !== expectedSourceCacheRevision
  )
    return { kind: "stale" };
  const assignments = await targetAssignments(trx, reservation.target);
  const primary = assignments?.[0];
  if (primary === undefined) return { kind: "not_authorized" };
  if (
    primary.assignmentId !== reservation.assignmentId ||
    primary.epoch !== reservation.assignmentEpoch
  ) {
    return { kind: "stale" };
  }
  const slot = await trx
    .selectFrom("suggestion_slot_generations")
    .select("generation")
    .where("group_id", "=", reservation.target.groupId)
    .where("target_key", "=", reservation.target.targetKey)
    .executeTakeFirst();
  if (slot?.generation !== reservation.generation) return { kind: "stale" };
  await trx
    .deleteFrom("group_suggestions")
    .where("group_id", "=", reservation.target.groupId)
    .where("target_key", "=", reservation.target.targetKey)
    .execute();
  const suggestionId = crypto.randomUUID();
  await trx
    .insertInto("group_suggestions")
    .values({
      id: suggestionId,
      group_id: reservation.target.groupId,
      assignment_id: primary.assignmentId,
      target_key: reservation.target.targetKey,
      text: candidate.text,
      assignment_epoch: primary.epoch,
      group_access_revision: expectedAccessRevision,
      group_source_cache_revision: expectedSourceCacheRevision,
    })
    .execute();
  await trx
    .insertInto("suggestion_publications")
    .values({
      suggestion_id: suggestionId,
      slot_generation: reservation.generation,
      source_revision: reservation.target.sourceRevision,
      context_revision: reservation.target.contextRevision,
      memory_revision: reservation.target.memoryRevision,
      model_revision: reservation.target.modelRevision,
      prompt_revision: reservation.target.promptRevision,
      reply_language: reservation.target.replyLanguage,
    })
    .execute();
  for (const dependency of candidate.dependencies) {
    await trx
      .insertInto("suggestion_dependencies")
      .values({
        suggestion_id: suggestionId,
        owner_tenant_id: dependency.ownerTenantId,
        memory_id: dependency.memoryId,
      })
      .execute();
  }
  return {
    kind: "published",
    publicationId: suggestionId,
    slotGeneration: reservation.generation,
  };
}

async function publishedSnapshot(
  db: r<ControlReader>,
  target: r<ResolvedSuggestionTarget>,
): Promise<PublishedSnapshot | null> {
  const row = await db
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
      "suggestion.group_access_revision",
      "suggestion.group_source_cache_revision",
      "suggestion.assignment_id",
      "suggestion.assignment_epoch",
      "publication.slot_generation as generation",
    ])
    .where("suggestion.group_id", "=", target.groupId)
    .where("suggestion.target_key", "=", target.targetKey)
    .whereRef("slot.target_key", "=", "suggestion.target_key")
    .whereRef("publication.slot_generation", "=", "slot.generation")
    .where("publication.source_revision", "=", target.sourceRevision)
    .where("publication.context_revision", "=", target.contextRevision)
    .where("publication.memory_revision", "=", target.memoryRevision)
    .where("publication.model_revision", "=", target.modelRevision)
    .where("publication.prompt_revision", "=", target.promptRevision)
    .where("publication.reply_language", "=", target.replyLanguage)
    .executeTakeFirst();
  if (row === undefined) return null;
  const dependencies = await db
    .selectFrom("suggestion_dependencies")
    .select(["owner_tenant_id", "memory_id"])
    .where("suggestion_id", "=", row.id)
    .orderBy("owner_tenant_id")
    .orderBy("memory_id")
    .limit(33)
    .execute();
  if (dependencies.length > 32) return null;
  const assignments = await targetAssignments(db, target);
  const primary = assignments?.[0];
  const current = await db
    .selectFrom("paid_groups")
    .select(["access_revision", "source_cache_revision"])
    .where("id", "=", target.groupId)
    .executeTakeFirst();
  if (
    primary === undefined ||
    current?.access_revision !== row.group_access_revision ||
    current.source_cache_revision !== row.group_source_cache_revision ||
    primary.assignmentId !== row.assignment_id ||
    primary.epoch !== row.assignment_epoch
  ) {
    return null;
  }
  return {
    id: row.id,
    text: row.text,
    generation: row.generation,
    dependencies: dependencies.map(
      (dependency: r<(typeof dependencies)[number]>) => ({
        ownerTenantId: dependency.owner_tenant_id,
        memoryId: dependency.memory_id,
      }),
    ),
  };
}

export async function readSuggestion(
  db: r<Kysely<ControlSchema>>,
  resolveTenant: r<ResolveSuggestionTenant>,
  actorTenantId: string,
  target: r<ResolvedSuggestionTarget>,
): Promise<SuggestionReadResult> {
  if (!validTarget(target) || !bounded(actorTenantId, 256)) {
    return { kind: "unavailable" };
  }
  if ((await groupRevisions(db, actorTenantId, target.groupId)) === null) {
    return { kind: "not_authorized" };
  }
  if (await groupHasPendingSourceChange(db, target.groupId)) {
    return { kind: "unavailable" };
  }
  const snapshot = await publishedSnapshot(db, target);
  if (snapshot === null) return { kind: "missing" };
  if (
    !(await validateTenantEvidence(
      db,
      resolveTenant,
      target,
      snapshot.dependencies,
    ))
  ) {
    return { kind: "unavailable" };
  }
  return db
    .transaction()
    .execute(async (trx: wr<Transaction<ControlSchema>>) => {
      if ((await groupRevisions(trx, actorTenantId, target.groupId)) === null) {
        return { kind: "not_authorized" };
      }
      if (await groupHasPendingSourceChange(trx, target.groupId)) {
        return { kind: "unavailable" };
      }
      const current = await publishedSnapshot(trx, target);
      if (
        current === null ||
        current.id !== snapshot.id ||
        current.generation !== snapshot.generation ||
        current.text !== snapshot.text ||
        JSON.stringify(current.dependencies) !==
          JSON.stringify(snapshot.dependencies)
      ) {
        return { kind: "missing" };
      }
      return { kind: "ready", text: current.text, suggestionId: current.id };
    });
}
