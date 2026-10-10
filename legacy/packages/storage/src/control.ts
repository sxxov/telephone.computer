import type { ObservedSagaTables } from "./observed-saga.js";
import { Kysely, sql, type Generated, type Transaction } from "kysely";
import { LibsqlDialect } from "kysely-libsql";

export interface ControlSchema extends ObservedSagaTables {
  admitted_upload_continuations: {
    continuation_id: string;
    owner_tenant_id: string;
    database_name: string;
    batch_id: string;
    operation_id: string;
    original_scope_digest: string;
    original_reservation_id: string;
    original_resource_payload: string;
    original_worker_fence: number;
    window_identity_digest: string;
    body_sha256: string;
    body_bytes: number;
    observation_count: number;
    member_digest: string;
    actor_id: string;
    session_id: string;
    group_id: string;
    assignment_id: string;
    assignment_epoch: number;
    access_revision: number;
    rule_revision: number;
    source_link_id: string;
    connection_generation: string;
    link_epoch: string;
    reservation_id: string;
    resource_payload: string;
    worker_fence: number;
    created_at: string;
  };
  admitted_upload_continuation_sockets: {
    continuation_id: string;
    grant_id: string;
    socket_id: string;
    lease_id: string;
    lease_generation: number;
    created_at: string;
  };
  admitted_upload_continuation_suggestion_attempts: {
    continuation_id: string;
    attempt_id: string;
    reservation_id: string;
    resource_payload: string;
    worker_fence: number;
    funding_claim_id: string;
    input_digest: string;
    material_digest: string;
    model_revision: string;
    prompt_revision: string;
    created_at: string;
  };
  batch_terminal_continuation_acceptances: {
    acceptance_id: string;
    continuation_id: string;
    owner_tenant_id: string;
    batch_id: string;
    continuation_proof_digest: string;
  };
  planned_local_slot_upgrades: {
    upgrade_id: string;
    run_id: string;
    actor_id: string;
    group_id: string;
    tenant_id: string;
    owner_database_name: string;
    slot_id: string;
    phase:
      | "slot_quarantined"
      | "candidate_created"
      | "candidate_verified"
      | "published";
    old_resource_payload: string;
    owner_root_path: string;
    journal_path: string;
    mode_marker_path: string;
    old_worker_origin: string;
    control_origin: string;
    old_wss_path: string;
    old_lifecycle_authority_id: string;
    old_clean_receipt_id: string;
    parent_session_id: string;
    old_credential_digest: string;
    handoff_sha256: string;
    claim_sha256: string;
    tls_ca_der_sha256: string;
    control_tls_leaf_der_sha256: string;
    worker_tls_leaf_der_sha256: string;
    journal_prefix_sha256: string;
    mode_marker_sha256: string;
    historical_acceptance_bindings_sha256: string;
    unresolved_batch_body_sha256: string;
    unresolved_batch_evidence_sha256: string;
    old_owner_registry_digest: string;
    new_owner_registry_digest: string;
    old_verified_at: string;
    parent_exit_code: 0;
    owner_close_completed: 1;
    owner_root_absent: 1;
    journal_device: number;
    journal_inode: number;
    journal_byte_length: number;
    known_calls: number;
    unknown_calls: 0;
    in_flight_calls: 0;
    remaining_calls: number;
    provider_call_cap: number;
    historical_acceptance_count: number;
    historical_acceptance_ids_payload: string;
    unresolved_batch_id: string;
    created_at: string;
    candidate_resource_payload: string | null;
    candidate_worker_origin: string | null;
    candidate_control_origin: string | null;
    candidate_wss_path: string | null;
    candidate_lifecycle_authority_id: string | null;
    candidate_creation_receipt_id: string | null;
    candidate_clean_receipt_id: string | null;
    candidate_credential_digest: string | null;
    candidate_verification_digest: string | null;
    candidate_verified_at: string | null;
    published_at: string | null;
  };
  ingest_replacements: {
    id: string;
    reservation_id: string;
    slot_id: string;
    tenant_id: string;
    old_resource_payload: string;
    old_worker_fence: number | null;
    old_resource_generation: number;
    old_credential_digest: string;
    owner_database_name: string;
    owner_registry_digest: string;
    lifecycle_authority_id: string;
    candidate_operation_id: string;
    reason: "completed" | "fatal" | "expired" | "crashed" | "startup";
    phase: "fencing" | "destroying" | "creating" | "verifying" | "complete";
    created_at: string;
    updated_at: string;
    fenced_at: string | null;
    tenant_terminal_generation: number | null;
    tenant_terminal_at: string | null;
    tenant_terminal_digest: string | null;
    destroy_dispatched_at: string | null;
    destroy_verified_at: string | null;
    old_destruction_receipt_id: string | null;
    old_destruction_verification_digest: string | null;
    create_dispatched_at: string | null;
    candidate_resource_payload: string | null;
    candidate_worker_origin: string | null;
    candidate_wss_path: string | null;
    candidate_credential_digest: string | null;
    candidate_creation_receipt_id: string | null;
    candidate_clean_receipt_id: string | null;
    candidate_verification_digest: string | null;
    candidate_verified_at: string | null;
    completed_at: string | null;
    claim_id: string | null;
    claim_fence: Generated<number>;
    claim_expires_at: string | null;
    failure_code:
      | "owner_unavailable"
      | "identity_mismatch"
      | "destroy_unknown"
      | "create_unknown"
      | "candidate_invalid"
      | "deadline_exceeded"
      | "generation_exhausted"
      | null;
  };
  ingest_context_usage: {
    reservation_id: string;
    call_count: Generated<number>;
    reserved_bytes: Generated<number>;
    reserved_ms: Generated<number>;
  };
  ingest_context_tickets: {
    id: string;
    reservation_id: string;
    actor_id: string;
    operation_id: string;
    scope_payload: string;
    resource_payload: string;
    worker_fence: number;
    ticket_digest: string;
    issued_at: string;
    expires_at: string;
    socket_id: string | null;
    socket_expires_at: string | null;
    consumed_at: string | null;
    closed_at: string | null;
  };
  ingest_context_calls: {
    call_id: string;
    ticket_id: string;
    reservation_id: string;
    ordinal: number;
    request_bytes: number;
    response_bytes: number;
    reserved_ms: number;
    authorized_at: string;
    expires_at: string;
    state: "authorized" | "settled" | "cancelled" | "expired";
    terminal_at: string | null;
  };
  ingest_worker_slots: {
    id: string;
    worker_id: string;
    machine_id: string;
    volume_id: string;
    resource_generation: number;
    worker_origin: string;
    wss_path: string;
    lifecycle_authority_id: string;
    clean_receipt_id: string;
    verified_at: string;
    credential_digest: string;
    state: "available" | "reserving" | "active" | "quarantined" | "replacing";
  };
  ingest_reservations: {
    id: string;
    tenant_id: string;
    slot_id: string;
    resource_payload: string;
    state: "reserving" | "active" | "quarantined" | "retired";
    worker_fence: number | null;
    created_at: string;
    expires_at: string;
    activation_receipt: string | null;
    metadata_count: Generated<number>;
  };
  ingest_reservation_requests: {
    actor_id: string;
    operation_id: string;
    reservation_id: string;
    request_payload: string;
    scope_payload: string;
    created_at: string;
  };
  ingest_tickets: {
    id: string;
    reservation_id: string;
    actor_id: string;
    operation_id: string;
    scope_payload: string;
    ticket_digest: string;
    issued_at: string;
    expires_at: string;
    socket_id: string | null;
    socket_expires_at: string | null;
    consumed_at: string | null;
  };
  ingest_stage_admissions: {
    id: string;
    reservation_id: string;
    ticket_id: string;
    operation_id: string;
    declaration_payload: string;
    grant_payload: string;
    issued_at: string;
    expires_at: string;
  };
  session: {
    id: string;
    userId: string;
    expiresAt: string;
  };
  ingest_devices: {
    id: string;
    user_id: string;
    installation_id: string;
    created_at: string;
    revoked_at: string | null;
  };
  owner_source_connections: {
    id: string;
    user_id: string;
    network: "whatsapp";
    account_id: string;
  };
  device_source_links: {
    id: string;
    user_id: string;
    registration_id: string;
    owner_connection_id: string;
    network: "whatsapp";
    account_id: string;
    local_connection_id: string;
    link_epoch: string;
  };
  source_cache_barriers: {
    owner_tenant_id: string;
    operation_id: string;
    chat_key: string;
    operation_payload: string;
    original_message_at_exact: string | null;
    state: "pending" | "settled" | "rejected";
    prepared_at: string;
    settled_at: string | null;
  };
  paid_groups: {
    id: string;
    status: "provisioning" | "active" | "paused" | "expired";
    name: string;
    owner_tenant_id: string;
    access_revision: Generated<number>;
    source_cache_revision: Generated<number>;
    created_at: string;
  };
  memberships: {
    group_id: string;
    tenant_id: string;
    active: 0 | 1;
    role: Generated<"owner" | "admin" | "member">;
  };
  pilot_creation_grants: {
    id: string;
    tenant_id: string;
    issued_at: string;
    consumed_group_id: string | null;
  };
  tenants: {
    tenant_id: string;
    database_name: string;
    schema_version: number | null;
    ready: 0 | 1;
    updated_at: string;
  };
  tenant_operations: {
    tenant_id: string;
    operation_id: string;
    generation: number;
    state: "pending" | "failed" | "ready";
    error_code: string | null;
    updated_at: string;
    provision_claim_id: string | null;
    provision_claim_expires_at: string | null;
    provision_claim_fence: Generated<number>;
    provision_expected_organization_id: string | null;
    provision_expected_group_name: string | null;
    provision_funding_paid_group_id: string | null;
    provision_create_dispatched_at: string | null;
    provision_provider_database_id: string | null;
    provision_provider_database_name: string | null;
    provision_provider_hostname: string | null;
    provision_provider_organization_id: string | null;
    provision_provider_group_name: string | null;
  };
  group_entitlements: {
    group_id: string;
    grant_id: string;
    active: 0 | 1;
    activated_at: string;
  };
  group_creation_operations: {
    tenant_id: string;
    operation_id: string;
    name: string;
    group_id: string;
  };
  chat_selection_rules: {
    group_id: string;
    owner_tenant_id: string;
    mode: "all" | "explicit";
    revision: number;
  };
  selection_operations: {
    group_id: string;
    owner_tenant_id: string;
    operation_id: string;
    payload: string;
    resulting_revision: number;
  };
  owner_chat_bindings: {
    owner_tenant_id: string;
    chat_key: string;
    network: "whatsapp" | "instagram" | "facebook_messenger";
    account_id: string;
    realm_id: string | null;
    conversation_id: string;
  };
  chat_assignments: {
    id: string;
    group_id: string;
    owner_tenant_id: string;
    chat_key: string;
    active: 0 | 1;
    epoch: number;
  };
  group_suggestions: {
    id: string;
    group_id: string;
    assignment_id: string;
    target_key: string;
    text: string;
    assignment_epoch: number;
    group_access_revision: Generated<number>;
    group_source_cache_revision: Generated<number>;
  };
  suggestion_slot_generations: {
    group_id: string;
    target_key: string;
    generation: Generated<number>;
  };
  suggestion_publications: {
    suggestion_id: string;
    slot_generation: number;
    source_revision: string;
    context_revision: string;
    memory_revision: string;
    model_revision: string;
    prompt_revision: string;
    reply_language: string;
  };
  suggestion_dependencies: {
    suggestion_id: string;
    owner_tenant_id: string;
    memory_id: string;
  };
}

export async function openControlDatabase(
  trustedUrl: string,
  trustedAuthToken: string | undefined = undefined,
): Promise<Kysely<ControlSchema>> {
  const db = new Kysely<ControlSchema>({
    dialect: new LibsqlDialect({
      url: trustedUrl,
      ...(trustedAuthToken === undefined
        ? {}
        : { authToken: trustedAuthToken }),
    }),
  });
  try {
    if (trustedUrl.startsWith("file:")) {
      await sql`PRAGMA journal_mode = WAL`.execute(db);
    }
    await sql`PRAGMA foreign_keys = ON`.execute(db);
    return db;
  } catch (error: unknown) {
    await db.destroy();
    throw error;
  }
}

export async function readGroupSuggestion(
  db: r<Kysely<ControlSchema>>,
  groupId: string,
  memberTenantId: string,
  targetKey: string,
): Promise<string | null> {
  const row = await db
    .selectFrom("group_suggestions as suggestion")
    .innerJoin(
      "paid_groups as paid_group",
      "paid_group.id",
      "suggestion.group_id",
    )
    .innerJoin(
      "group_entitlements as entitlement",
      "entitlement.group_id",
      "suggestion.group_id",
    )
    .innerJoin(
      "tenants as group_owner_tenant",
      "group_owner_tenant.tenant_id",
      "paid_group.owner_tenant_id",
    )
    .innerJoin(
      "memberships as membership",
      "membership.group_id",
      "suggestion.group_id",
    )
    .innerJoin(
      "chat_assignments as assignment",
      "assignment.id",
      "suggestion.assignment_id",
    )
    .innerJoin(
      "tenants as target_tenant",
      "target_tenant.tenant_id",
      "assignment.owner_tenant_id",
    )
    .innerJoin(
      "memberships as owner_membership",
      "owner_membership.group_id",
      "assignment.group_id",
    )
    .select("suggestion.text")
    .where("suggestion.group_id", "=", groupId)
    .where("suggestion.target_key", "=", targetKey)
    .where("paid_group.status", "=", "active")
    .where("entitlement.active", "=", 1)
    .where("group_owner_tenant.ready", "=", 1)
    .where("target_tenant.ready", "=", 1)
    .where("membership.tenant_id", "=", memberTenantId)
    .where("membership.active", "=", 1)
    .whereRef("owner_membership.tenant_id", "=", "assignment.owner_tenant_id")
    .where("owner_membership.active", "=", 1)
    .where("assignment.active", "=", 1)
    .whereRef("assignment.group_id", "=", "suggestion.group_id")
    .whereRef("suggestion.assignment_epoch", "=", "assignment.epoch")
    .whereRef(
      "suggestion.group_access_revision",
      "=",
      "paid_group.access_revision",
    )
    .whereRef(
      "suggestion.group_source_cache_revision",
      "=",
      "paid_group.source_cache_revision",
    )
    .where(
      sql<boolean>`NOT EXISTS(SELECT 1 FROM source_cache_barriers AS barrier
      INNER JOIN chat_assignments AS source_assignment
        ON source_assignment.owner_tenant_id=barrier.owner_tenant_id
        AND source_assignment.chat_key=barrier.chat_key
      WHERE source_assignment.group_id=${groupId} AND source_assignment.active=1
        AND barrier.state='pending')`,
    )
    .executeTakeFirst();

  return row?.text ?? null;
}

export async function revokeAssignment(
  db: wr<Kysely<ControlSchema>>,
  assignmentId: string,
): Promise<void> {
  await db
    .transaction()
    .execute(async (trx: wr<Transaction<ControlSchema>>) => {
      const assignment = await trx
        .selectFrom("chat_assignments")
        .select("group_id")
        .where("id", "=", assignmentId)
        .where("active", "=", 1)
        .executeTakeFirst();
      if (assignment === undefined) return;
      await trx
        .updateTable("chat_assignments")
        .set({ active: 0, epoch: sql<number>`epoch + 1` })
        .where("id", "=", assignmentId)
        .where("active", "=", 1)
        .execute();
      await advanceGroupAccess(trx, assignment.group_id);
    });
}

export async function advanceGroupAccess(
  trx: wr<Transaction<ControlSchema>>,
  groupId: string,
): Promise<void> {
  await trx
    .updateTable("paid_groups")
    .set({ access_revision: sql<number>`access_revision + 1` })
    .where("id", "=", groupId)
    .execute();
  await trx
    .deleteFrom("group_suggestions")
    .where("group_id", "=", groupId)
    .execute();
}
