import type { CanonicalChatRef } from "@telephone/contracts/source";
import { sql, type Kysely } from "kysely";

import type { ControlSchema } from "../../storage/src/control.js";
import type { TenantSchema } from "../../storage/src/tenant.js";
import {
  readOwnerActiveMemories,
  type ActiveMemory,
  type MemoryCursor,
} from "./project.js";

export interface GroupMemoryCursor {
  afterAssignmentId: string | null;
  memory: MemoryCursor | null;
  accessRevision: number;
}

export interface GroupMemoryPage {
  kind: "page";
  assignmentId: string | null;
  ownerTenantId: string | null;
  chat: CanonicalChatRef | null;
  memories: ActiveMemory[];
  next: GroupMemoryCursor | null;
  assignedChats: number;
  availableChats: number;
  unavailableChats: number;
}

export type GroupMemoryResult =
  | GroupMemoryPage
  | { kind: "not_authorized" | "access_changed" | "tenant_identity_mismatch" };

export type ResolveTenant = (
  tenantId: string,
  databaseName: string,
) => Promise<Kysely<TenantSchema>>;

const CANDIDATE_WINDOW_VISITS = 8;
const MAX_CANDIDATE_BYTES = 8 * 1024;
const MAX_CANDIDATE_CITATIONS = 8;
const DEFAULT_CANDIDATE_DEADLINE_MS = 5_000;
const deadlineReached = Symbol("candidate_deadline_reached");

export interface GroupCandidateCursor {
  version: 1;
  actorId: string;
  groupId: string;
  accessRevision: number;
  afterAssignmentId: string;
}

export interface GroupMemoryCandidate {
  assignmentId: string;
  assignmentEpoch: number;
  ownerTenantId: string;
  chat: CanonicalChatRef;
  memory: ActiveMemory;
}

export interface GroupCandidateCoverage {
  knownChats: number;
  readyChats: number;
  visitedChats: number;
  readChats: number;
  unavailableChats: number;
  unvisitedChats: number;
  furtherMemoryPages: number;
  overBudgetChats: number;
}

export interface GroupCandidateScope {
  actorId: string;
  groupId: string;
  accessRevision: number;
}

export type GroupCandidateResult =
  | {
      kind: "candidates";
      scope: GroupCandidateScope;
      candidates: GroupMemoryCandidate[];
      coverage: GroupCandidateCoverage;
      next: GroupCandidateCursor | null;
    }
  | {
      kind:
        | "not_authorized"
        | "access_changed"
        | "invalid_cursor"
        | "tenant_identity_mismatch"
        | "deadline";
    };

interface CandidateAssignmentRow {
  id: string;
  owner_tenant_id: string;
  epoch: number;
  owner_active: number | null;
  database_name: string | null;
  tenant_ready: number | null;
  network: CanonicalChatRef["network"] | null;
  account_id: string | null;
  realm_id: string | null;
  conversation_id: string | null;
}

async function beforeCandidateDeadline<T>(
  start: r<() => Promise<T>>,
  deadlineAtMs: number,
  inFlight?: wr<Set<Promise<void>>>,
): Promise<T | typeof deadlineReached> {
  const remainingMs = deadlineAtMs - Date.now();
  if (remainingMs <= 0) return deadlineReached;
  const completion = Promise.withResolvers<void>();
  inFlight?.add(completion.promise);
  const finish = (): void => {
    inFlight?.delete(completion.promise);
    completion.resolve();
  };
  let pending: Promise<T>;
  try {
    pending = start();
  } catch (error: unknown) {
    finish();
    throw error;
  }
  void pending.then(finish, finish);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      pending,
      new Promise<typeof deadlineReached>(
        (resolve: r<(value: typeof deadlineReached) => void>) => {
          timer = setTimeout(() => resolve(deadlineReached), remainingMs);
        },
      ),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

async function readScope(
  db: r<Kysely<ControlSchema>>,
  actor: string,
  groupId: string,
): Promise<{ accessRevision: number } | null> {
  const row = await db
    .selectFrom("paid_groups as paid_group")
    .innerJoin(
      "group_entitlements as entitlement",
      "entitlement.group_id",
      "paid_group.id",
    )
    .innerJoin("memberships as member", "member.group_id", "paid_group.id")
    .innerJoin(
      "tenants as group_owner",
      "group_owner.tenant_id",
      "paid_group.owner_tenant_id",
    )
    .select("paid_group.access_revision")
    .where("paid_group.id", "=", groupId)
    .where("paid_group.status", "=", "active")
    .where("entitlement.active", "=", 1)
    .where("member.tenant_id", "=", actor)
    .where("member.active", "=", 1)
    .where("group_owner.ready", "=", 1)
    .executeTakeFirst();
  return row === undefined ? null : { accessRevision: row.access_revision };
}

export async function readGroupMemoryPage(
  db: r<Kysely<ControlSchema>>,
  resolveTenant: r<ResolveTenant>,
  actor: string,
  groupId: string,
  limit: number,
  cursor: r<GroupMemoryCursor> | null = null,
): Promise<GroupMemoryResult> {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error("Group memory page limit must be between 1 and 100");
  }
  if (cursor?.memory !== null && cursor?.afterAssignmentId === null) {
    throw new Error("Memory cursor requires an assignment");
  }
  const scope = await readScope(db, actor, groupId);
  if (scope === null) return { kind: "not_authorized" };
  if (cursor !== null && cursor.accessRevision !== scope.accessRevision) {
    return { kind: "access_changed" };
  }

  let assignmentQuery = db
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
      "assignment.id",
      "assignment.owner_tenant_id",
      "assignment.epoch",
      "tenant.database_name",
      "chat.network",
      "chat.account_id",
      "chat.realm_id",
      "chat.conversation_id",
    ])
    .where("assignment.group_id", "=", groupId)
    .where("assignment.active", "=", 1)
    .whereRef("owner.tenant_id", "=", "assignment.owner_tenant_id")
    .where("owner.active", "=", 1)
    .where("tenant.ready", "=", 1)
    .whereRef("chat.owner_tenant_id", "=", "assignment.owner_tenant_id");
  if (
    cursor?.afterAssignmentId !== null &&
    cursor?.afterAssignmentId !== undefined
  ) {
    assignmentQuery =
      cursor.memory === null
        ? assignmentQuery.where("assignment.id", ">", cursor.afterAssignmentId)
        : assignmentQuery.where("assignment.id", "=", cursor.afterAssignmentId);
  }
  const assignment = await assignmentQuery
    .orderBy("assignment.id")
    .executeTakeFirst();
  const availableCount = await db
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
    .select(sql<number>`COUNT(*)`.as("total"))
    .where("assignment.group_id", "=", groupId)
    .where("assignment.active", "=", 1)
    .whereRef("owner.tenant_id", "=", "assignment.owner_tenant_id")
    .where("owner.active", "=", 1)
    .where("tenant.ready", "=", 1)
    .whereRef("chat.owner_tenant_id", "=", "assignment.owner_tenant_id")
    .executeTakeFirstOrThrow();
  const totalCount = await db
    .selectFrom("chat_assignments")
    .select(sql<number>`COUNT(*)`.as("total"))
    .where("group_id", "=", groupId)
    .where("active", "=", 1)
    .executeTakeFirstOrThrow();
  const assignedChats = Number(totalCount.total);
  const availableChats = Number(availableCount.total);

  if (assignment === undefined) {
    const current = await readScope(db, actor, groupId);
    if (
      current?.accessRevision !== scope.accessRevision ||
      (cursor?.memory !== null && cursor?.memory !== undefined)
    ) {
      return { kind: "access_changed" };
    }
    return {
      kind: "page",
      assignmentId: null,
      ownerTenantId: null,
      chat: null,
      memories: [],
      next: null,
      assignedChats,
      availableChats,
      unavailableChats: assignedChats - availableChats,
    };
  }

  const tenantDb = await resolveTenant(
    assignment.owner_tenant_id,
    assignment.database_name,
  );
  const identity = await tenantDb
    .selectFrom("tenant_identity")
    .select(["tenant_id", "database_name"])
    .where("id", "=", 1)
    .executeTakeFirst();
  if (
    identity?.tenant_id !== assignment.owner_tenant_id ||
    identity.database_name !== assignment.database_name
  ) {
    return { kind: "tenant_identity_mismatch" };
  }
  const chat: CanonicalChatRef = {
    network: assignment.network,
    accountId: assignment.account_id,
    ...(assignment.realm_id === null ? {} : { realmId: assignment.realm_id }),
    conversationId: assignment.conversation_id,
  };
  const page = await readOwnerActiveMemories(
    tenantDb,
    chat,
    limit,
    cursor?.memory ?? null,
  );

  const current = await readScope(db, actor, groupId);
  const stillAssigned = await db
    .selectFrom("chat_assignments as assignment")
    .innerJoin("memberships as owner", "owner.group_id", "assignment.group_id")
    .innerJoin(
      "tenants as tenant",
      "tenant.tenant_id",
      "assignment.owner_tenant_id",
    )
    .select("assignment.id")
    .where("assignment.id", "=", assignment.id)
    .where("assignment.group_id", "=", groupId)
    .where("assignment.active", "=", 1)
    .where("assignment.epoch", "=", assignment.epoch)
    .whereRef("owner.tenant_id", "=", "assignment.owner_tenant_id")
    .where("owner.active", "=", 1)
    .where("tenant.ready", "=", 1)
    .executeTakeFirst();
  if (
    current?.accessRevision !== scope.accessRevision ||
    stillAssigned === undefined
  ) {
    return { kind: "access_changed" };
  }
  return {
    kind: "page",
    assignmentId: assignment.id,
    ownerTenantId: assignment.owner_tenant_id,
    chat,
    memories: page.memories,
    next: {
      afterAssignmentId: assignment.id,
      memory: page.next,
      accessRevision: scope.accessRevision,
    },
    assignedChats,
    availableChats,
    unavailableChats: assignedChats - availableChats,
  };
}

export async function readGroupCandidateWindow(
  db: r<Kysely<ControlSchema>>,
  resolveTenant: r<ResolveTenant>,
  actor: string,
  groupId: string,
  cursor: r<GroupCandidateCursor> | null = null,
  deadlineAtMs: number = Date.now() + DEFAULT_CANDIDATE_DEADLINE_MS,
  inFlight?: wr<Set<Promise<void>>>,
): Promise<GroupCandidateResult> {
  const nowMs = Date.now();
  if (!Number.isFinite(deadlineAtMs) || deadlineAtMs <= nowMs) {
    return { kind: "deadline" };
  }
  const deadline = Math.min(
    deadlineAtMs,
    nowMs + DEFAULT_CANDIDATE_DEADLINE_MS,
  );
  const scope = await beforeCandidateDeadline(
    () => readScope(db, actor, groupId),
    deadline,
    inFlight,
  );
  if (scope === deadlineReached) return { kind: "deadline" };
  if (scope === null) return { kind: "not_authorized" };

  if (cursor !== null) {
    if (
      cursor.version !== 1 ||
      cursor.actorId !== actor ||
      cursor.groupId !== groupId ||
      cursor.afterAssignmentId.length === 0
    ) {
      return { kind: "invalid_cursor" };
    }
    if (cursor.accessRevision !== scope.accessRevision) {
      return { kind: "access_changed" };
    }
    const previous = await beforeCandidateDeadline(
      () =>
        db
          .selectFrom("chat_assignments")
          .select("id")
          .where("id", "=", cursor.afterAssignmentId)
          .where("group_id", "=", groupId)
          .where("active", "=", 1)
          .executeTakeFirst(),
      deadline,
      inFlight,
    );
    if (previous === deadlineReached) return { kind: "deadline" };
    if (previous === undefined) return { kind: "invalid_cursor" };
  }

  const afterId = cursor?.afterAssignmentId ?? "";
  const summary = await beforeCandidateDeadline(
    () =>
      sql<{ total: number; ready: number; remaining: number }>`
      SELECT COUNT(*) AS total,
        COALESCE(SUM(CASE WHEN owner.active = 1 AND tenant.ready = 1
          AND chat.chat_key IS NOT NULL THEN 1 ELSE 0 END), 0) AS ready,
        COALESCE(SUM(CASE WHEN assignment.id > ${afterId}
          THEN 1 ELSE 0 END), 0) AS remaining
      FROM chat_assignments AS assignment
      LEFT JOIN memberships AS owner
        ON owner.group_id = assignment.group_id
        AND owner.tenant_id = assignment.owner_tenant_id
      LEFT JOIN tenants AS tenant
        ON tenant.tenant_id = assignment.owner_tenant_id
      LEFT JOIN owner_chat_bindings AS chat
        ON chat.owner_tenant_id = assignment.owner_tenant_id
        AND chat.chat_key = assignment.chat_key
      WHERE assignment.group_id = ${groupId} AND assignment.active = 1
    `.execute(db),
    deadline,
    inFlight,
  );
  if (summary === deadlineReached) return { kind: "deadline" };
  const counts = summary.rows[0];
  if (counts === undefined)
    throw new Error("Candidate coverage query returned no row");

  const roster = await beforeCandidateDeadline(
    () =>
      sql<CandidateAssignmentRow>`
      SELECT assignment.id, assignment.owner_tenant_id, assignment.epoch,
        owner.active AS owner_active, tenant.database_name,
        tenant.ready AS tenant_ready, chat.network, chat.account_id,
        chat.realm_id, chat.conversation_id
      FROM chat_assignments AS assignment
      LEFT JOIN memberships AS owner
        ON owner.group_id = assignment.group_id
        AND owner.tenant_id = assignment.owner_tenant_id
      LEFT JOIN tenants AS tenant
        ON tenant.tenant_id = assignment.owner_tenant_id
      LEFT JOIN owner_chat_bindings AS chat
        ON chat.owner_tenant_id = assignment.owner_tenant_id
        AND chat.chat_key = assignment.chat_key
      WHERE assignment.group_id = ${groupId} AND assignment.active = 1
        AND assignment.id > ${afterId}
      ORDER BY assignment.id
      LIMIT ${CANDIDATE_WINDOW_VISITS}
    `.execute(db),
    deadline,
    inFlight,
  );
  if (roster === deadlineReached) return { kind: "deadline" };

  const candidates: GroupMemoryCandidate[] = [];
  let readChats = 0;
  let unavailableChats = 0;
  let furtherMemoryPages = 0;
  let overBudgetChats = 0;
  for (const assignment of roster.rows) {
    if (
      assignment.owner_active !== 1 ||
      assignment.tenant_ready !== 1 ||
      assignment.database_name === null ||
      assignment.network === null ||
      assignment.account_id === null ||
      assignment.conversation_id === null
    ) {
      unavailableChats++;
      continue;
    }
    const chat: CanonicalChatRef = {
      network: assignment.network,
      accountId: assignment.account_id,
      ...(assignment.realm_id === null ? {} : { realmId: assignment.realm_id }),
      conversationId: assignment.conversation_id,
    };
    const databaseName = assignment.database_name;
    let observation:
      | typeof deadlineReached
      | { kind: "identity_mismatch" }
      | {
          kind: "page";
          page: Awaited<ReturnType<typeof readOwnerActiveMemories>>;
        };
    try {
      observation = await beforeCandidateDeadline(
        async () => {
          const tenantDb = await resolveTenant(
            assignment.owner_tenant_id,
            databaseName,
          );
          const identity = await tenantDb
            .selectFrom("tenant_identity")
            .select(["tenant_id", "database_name"])
            .where("id", "=", 1)
            .executeTakeFirst();
          if (
            identity?.tenant_id !== assignment.owner_tenant_id ||
            identity.database_name !== databaseName
          ) {
            return { kind: "identity_mismatch" as const };
          }
          return {
            kind: "page" as const,
            page: await readOwnerActiveMemories(tenantDb, chat, 1),
          };
        },
        deadline,
        inFlight,
      );
    } catch {
      unavailableChats++;
      continue;
    }
    if (observation === deadlineReached) return { kind: "deadline" };
    if (observation.kind === "identity_mismatch") {
      return { kind: "tenant_identity_mismatch" };
    }
    readChats++;
    if (observation.page.next !== null) furtherMemoryPages++;
    const memory = observation.page.memories[0];
    if (memory === undefined) continue;
    const candidate: GroupMemoryCandidate = {
      assignmentId: assignment.id,
      assignmentEpoch: assignment.epoch,
      ownerTenantId: assignment.owner_tenant_id,
      chat,
      memory,
    };
    if (
      memory.sourceRefIds.length > MAX_CANDIDATE_CITATIONS ||
      Buffer.byteLength(JSON.stringify(candidate), "utf8") > MAX_CANDIDATE_BYTES
    ) {
      overBudgetChats++;
      continue;
    }
    candidates.push(candidate);
  }

  for (const candidate of candidates) {
    const stillAssigned = await beforeCandidateDeadline(
      () =>
        db
          .selectFrom("chat_assignments as assignment")
          .innerJoin(
            "memberships as owner",
            "owner.group_id",
            "assignment.group_id",
          )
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
          .select("assignment.id")
          .where("assignment.id", "=", candidate.assignmentId)
          .where("assignment.group_id", "=", groupId)
          .where("assignment.owner_tenant_id", "=", candidate.ownerTenantId)
          .where("assignment.epoch", "=", candidate.assignmentEpoch)
          .where("assignment.active", "=", 1)
          .whereRef("owner.tenant_id", "=", "assignment.owner_tenant_id")
          .where("owner.active", "=", 1)
          .where("tenant.ready", "=", 1)
          .whereRef("chat.owner_tenant_id", "=", "assignment.owner_tenant_id")
          .executeTakeFirst(),
      deadline,
      inFlight,
    );
    if (stillAssigned === deadlineReached) return { kind: "deadline" };
    if (stillAssigned === undefined) return { kind: "access_changed" };
  }
  const current = await beforeCandidateDeadline(
    () => readScope(db, actor, groupId),
    deadline,
    inFlight,
  );
  if (current === deadlineReached) return { kind: "deadline" };
  if (current?.accessRevision !== scope.accessRevision) {
    return { kind: "access_changed" };
  }

  const visitedChats = roster.rows.length;
  const unvisitedChats = Math.max(0, Number(counts.remaining) - visitedChats);
  const last = roster.rows.at(-1);
  return {
    kind: "candidates",
    scope: {
      actorId: actor,
      groupId,
      accessRevision: scope.accessRevision,
    },
    candidates,
    coverage: {
      knownChats: Number(counts.total),
      readyChats: Number(counts.ready),
      visitedChats,
      readChats,
      unavailableChats,
      unvisitedChats,
      furtherMemoryPages,
      overBudgetChats,
    },
    next:
      unvisitedChats > 0 && last !== undefined
        ? {
            version: 1,
            actorId: actor,
            groupId,
            accessRevision: scope.accessRevision,
            afterAssignmentId: last.id,
          }
        : null,
  };
}
