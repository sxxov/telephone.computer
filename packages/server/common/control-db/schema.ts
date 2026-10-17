import type { ChangeKind } from "@common/contracts/http/changes";
import type {
  FundingSource,
  PlanId,
  StorePlanId,
} from "@common/contracts/plans";
import type { SourceNetwork as Network } from "@common/contracts/source";
import type { Generated } from "kysely";
import type { SpaceUsageTables } from "./space-usage-schema";

/**
 * What a grant or an entitlement gives a Space (BP-01, C134): its plan, seats, monthly messages, and the store
 * billing period (both null for an operator grant, which uses UTC calendar months), and whose money pays for it.
 * A column default makes a row written without them a Company grant from the operator.
 */
type Terms = {
  plan: Generated<PlanId>;
  seats: Generated<number>;
  monthly_messages: Generated<number>;
  period_start: Generated<number | null>;
  period_end: Generated<number | null>;
  source: Generated<FundingSource>;
};

export interface ControlSchema extends SpaceUsageTables {
  user: {
    id: string;
    name: string;
    email: string;
    emailVerified: number;
    image: string | null;
    createdAt: string;
    updatedAt: string;
    // App-owned tombstone columns (P3-15); Better Auth does not own or expose them.
    /** When the user deleted their account; the row then holds no name or email. */
    deleted_at: Generated<number | null>;
    /** When erasure removed the deleted user's last row and database. */
    erased_at: Generated<number | null>;
    /** Attempts to confirm an account deletion in the current window; the password check counts every one. */
    deletion_failures: Generated<number>;
    /** Until when further attempts are refused, once the window's limit was reached. */
    deletion_locked_until: Generated<number | null>;
  };
  session: {
    id: string;
    expiresAt: string;
    token: string;
    createdAt: string;
    updatedAt: string;
    ipAddress: string | null;
    userAgent: string | null;
    userId: string;
    // App-owned session binding; Better Auth does not own or expose this field.
    device_id: Generated<string | null>;
  };
  account: {
    id: string;
    accountId: string;
    providerId: string;
    userId: string;
    accessToken: string | null;
    refreshToken: string | null;
    idToken: string | null;
    accessTokenExpiresAt: string | null;
    refreshTokenExpiresAt: string | null;
    scope: string | null;
    password: string | null;
    createdAt: string;
    updatedAt: string;
  };
  verification: {
    id: string;
    identifier: string;
    value: string;
    expiresAt: string;
    createdAt: string;
    updatedAt: string;
  };
  tenants: {
    user_id: string;
    db_name: string;
    db_host: string | null;
    schema_version: number | null;
    state: "pending" | "ready" | "failed";
  };
  tenant_fleet_rollouts: {
    target_version: number;
    phase: "canary" | "remainder" | "complete";
    created_at: number;
    updated_at: number;
  };
  tenant_fleet_canaries: {
    target_version: number;
    tenant_id: string;
  };
  tenant_migration_claim_guard: {
    id: 1;
    generation: number;
  };
  devices: {
    id: string;
    user_id: string;
    installation_id: string;
    created_at: number;
    revoked_at: number | null;
    // When the notification relay revoked the revoked device's push registrations (M4b).
    push_revoked_at: number | null;
    /** The model the app reported, such as "Pixel 8"; null when it reported none (M13). */
    model: Generated<string | null>;
    /** When the device last registered or made an authenticated request, to within the touch window (M13). */
    last_active_at: Generated<number>;
    /** The setup summaries the device's sync services sent, a JSON object keyed by network, each `{ reportedAt, facts }` (FT-08, C131); null before the first. */
    setup_summary: Generated<string | null>;
  };
  source_accounts: {
    id: string;
    user_id: string;
    network: Network;
    account_id: string;
  };
  chats: {
    id: string;
    owner_tenant_id: string;
    chat_key: string;
    network: Network;
    account_id: string;
    realm_id: string | null;
    conversation_id: string;
    /** The shared conversation's id (`canonicalChatId`); null reads as `chat_key`. */
    canonical_chat_id: string | null;
  };
  groups: {
    id: string;
    status: "provisioning" | "active" | "paused" | "expired";
    name: string;
    owner_tenant_id: string;
    access_epoch: Generated<number>;
    created_at: number;
    /** When the owner deleted the group; every read treats a deleted group as gone. */
    deleted_at: number | null;
    /** When disposal removed the deleted group's last dependent row. */
    disposed_at: number | null;
    /** The Space's icon (P3-21): a preset glyph key and colour key, both or neither. */
    icon_glyph: string | null;
    icon_color: string | null;
    /** The end of a paused group's 30-day recovery (C38, C49); null unless the group is paused. */
    recovery_until: number | null;
  };
  group_members: {
    group_id: string;
    tenant_id: string;
    role: Generated<"owner" | "admin" | "member">;
    joined_at: number;
    /** When the member paused their own history import in this Space (BP-04); null while it runs. */
    history_paused_at: number | null;
  };
  group_creation_operations: {
    actor_tenant_id: string;
    operation_id: string;
    name: string;
    group_id: string;
  };
  group_invitations: {
    id: string;
    group_id: string;
    invited_by: string;
    email: string;
    role: "admin" | "member";
    token_hash: string;
    created_at: number;
    expires_at: number;
    consumed_by: string | null;
    consumed_at: number | null;
    revoked_at: number | null;
  };
  group_invite_links: {
    id: string;
    group_id: string;
    created_by: string;
    token_hash: string;
    created_at: number;
    expires_at: number;
    max_uses: number;
    revoked_at: number | null;
  };
  /** One row per person a link admitted: the link's uses. */
  group_link_joins: {
    link_id: string;
    tenant_id: string;
    joined_at: number;
  };
  group_assignments: {
    id: string;
    group_id: string;
    owner_tenant_id: string;
    mode: "chat" | "select_all";
    chat_key: string | null;
    created_at: number;
  };
  entitlements: Terms & {
    group_id: string;
    grant_id: string;
    active: 0 | 1;
    activated_at: number;
  };
  /** A store subscription (P3-19): the state and paid-through time of its latest store event. */
  store_subscriptions: {
    id: string;
    store: "app_store" | "google_play";
    store_ref: string;
    tenant_id: string;
    product_id: string;
    /** What the product gives, from the API's product map (C134). */
    plan: StorePlanId;
    slot: number;
    seats: number;
    monthly_messages: number;
    state: "active" | "grace" | "lapsed" | "refunded" | "revoked";
    access_until: number;
    /** The billing period of the latest event. */
    period_start: number;
    period_end: number;
    /** The plan that renews next when it is not this one (a downgrade the store scheduled), else null. */
    pending_plan: StorePlanId | null;
    event_at: number;
    group_id: string | null;
    grant_id: string | null;
    checked_at: number;
    /** When the payer's deletion asked for a Google Play subscription to be closed at the store, until it is. */
    close_requested_at: number | null;
    created_at: number;
    updated_at: number;
  };
  store_events: {
    store: "app_store" | "google_play";
    event_id: string;
    received_at: number;
  };
  pilot_grants: Terms & {
    id: string;
    tenant_id: string;
    issued_at: number;
    consumed_group_id: string | null;
  };
  jobs: {
    id: string;
    kind:
      | "provision_tenant"
      | "migrate_tenant"
      | "apply_outbox"
      | "source_delete"
      | "embed_backfill"
      | "clear_chat_memories"
      | "window"
      | "history"
      | "source_change"
      | "suggest"
      | "refine";
    tenant_id: string | null;
    chat_key: string | null;
    group_id: string | null;
    idempotency_key: string;
    state: Generated<
      | "queued"
      | "leased"
      | "succeeded"
      | "failed_retryable"
      | "failed_final"
      | "cancelled"
    >;
    priority: number;
    attempt: Generated<number>;
    max_attempts: number;
    lease_owner: string | null;
    lease_expires_at: number | null;
    lease_generation: Generated<number>;
    run_after: number;
    progress: Generated<string>;
    payload: Generated<string>;
    result_summary: Generated<string>;
    error_code: string | null;
    created_at: number;
    updated_at: number;
  };
  history_runs: {
    id: string;
    tenant_id: string;
    chat_key: string;
    state: "active" | "paused" | "cancelled" | "done";
    windows_total: number;
    windows_committed: number;
    created_at: number;
    updated_at: number;
    plan_digest: string;
    discovered_messages: number;
    fetched_messages: number;
    processed_messages: number;
    unavailable_messages: number;
  };
  history_run_windows: {
    history_run_id: string;
    window_index: number;
    from_seq: number;
    through_seq: number;
    message_count: number;
    digest: string;
    state: Generated<"pending" | "committed" | "unavailable">;
  };
  replyable_targets: {
    target_key: string;
    network: Network;
    canonical_chat_id: string;
    source_message_id: string;
    sent_at: number;
    classified_at: number;
  };
  chat_progress: {
    tenant_id: string;
    chat_key: string;
    processed_through_seq: number;
    processed_through_at: number;
    updated_at: number;
  };
  upload_locks: {
    tenant_id: string;
    chat_key: string;
    device_id: string;
    generation: number;
    expires_at: number;
  };
  worker_machines: {
    machine_id: string;
    state: "creating" | "idle" | "assigned" | "running" | "dirty" | "destroyed";
    job_id: string | null;
    image_digest: string;
    recreated_at: number | null;
    created_at: number;
    destroyed_at: number | null;
    updated_at: Generated<number>;
  };
  suggestion_cache: {
    id: string;
    group_id: string;
    target_key: string;
    model_rev: string;
    prompt_rev: string;
    access_epoch: number;
    options: string;
    coverage: string;
    created_at: number;
    generation: string;
  };
  invalidated_memories: {
    owner_tenant_id: string;
    memory_id: string;
    invalidated_at: number;
  };
  suggestion_dependencies: {
    suggestion_id: string;
    owner_tenant_id: string;
    chat_key: string;
    memory_id: string;
  };
  usage_ledger: {
    job_id: string;
    group_id: string | null;
    tenant_id: string | null;
    task: string;
    model: string;
    input_tokens: number | null;
    output_tokens: number | null;
    reasoning_tokens: number | null;
    cached_tokens: number | null;
    cost_micros: number | null;
    usage_known: 0 | 1;
    reserved_cost_micros: number;
    attempt: number;
    created_at: number;
  };
  tenant_outbox_pending: {
    tenant_id: string;
    pending_seq: number;
    since: number;
  };
  job_lease_guards: {
    job_id: string;
    valid: 1;
  };
  change_feeds: {
    user_id: string;
    head_seq: number;
    swept_through: Generated<number>;
    /** The head position the API last rang the user's devices for; the feed is due when its head is past this (M4d). */
    rung_seq: Generated<number>;
    /** When it last rang; null before the first ring. */
    rung_at: number | null;
  };
  change_entries: {
    user_id: string;
    kind: ChangeKind;
    /** The group, device or own chat (its key) the entry names. */
    subject_id: string;
    seq: number;
    created_at: number;
  };
  remember_requests: {
    id: string;
    user_id: string;
    chat_key: string;
    source_message_id: string;
    status:
      "pending" | "processing" | "done" | "nothing_to_remember" | "failed";
    /** The window job that carries the request, once the device enqueued it. */
    job_id: string | null;
    /** The first memory citing the message; set exactly when the status is `done`. */
    memory_id: string | null;
    created_at: number;
    /** When the request reached a final status. */
    finished_at: number | null;
  };
  auth_nonces: {
    nonce_digest: string;
    expires_at: number;
    created_at: number;
  };
  stream_tickets: {
    ticket_digest: string;
    job_id: string;
    device_id: string;
    machine_id: string;
    expires_at: number;
    used_at: number | null;
    created_at: number;
  };
}
