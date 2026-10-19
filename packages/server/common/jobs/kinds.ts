import { MAX_HISTORY_JOB_WINDOWS } from "@common/contracts/limits";
import { RejectedMemories } from "@common/contracts/memory";
import { ChatKey } from "@common/contracts/primitives";
import { OpaqueId } from "@common/contracts/source";
import { type } from "arktype";
import { JOB_TOKEN_MAX_LENGTH } from "./limits";

export const JOB_CLASSES = {
  provision_tenant: "control",
  migrate_tenant: "control",
  apply_outbox: "control",
  source_delete: "control",
  embed_backfill: "control",
  clear_chat_memories: "control",
  send_invite_email: "control",
  window: "worker",
  history: "worker",
  source_change: "worker",
  suggest: "worker",
  refine: "worker",
} as const;

export const JobKind = type(
  "'provision_tenant' | 'migrate_tenant' | 'apply_outbox' | 'source_delete' | 'embed_backfill' | 'clear_chat_memories' | 'send_invite_email' | 'window' | 'history' | 'source_change' | 'suggest' | 'refine'",
);
export type JobKind = typeof JobKind.infer;
export type ControlKind = {
  [K in JobKind]: (typeof JOB_CLASSES)[K] extends "control" ? K : never;
}[JobKind];

export const JobToken = type("string > 0")
  .atMostLength(JOB_TOKEN_MAX_LENGTH)
  .matching(/^[A-Za-z0-9_.:/-]+$/)
  .narrow((value) => !/[\r\n]/.test(value));
const Count = type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER);
const Policy = type({
  "+": "reject",
  maxAttempts: type("number.integer > 0").atMost(Number.MAX_SAFE_INTEGER),
  leaseMs: type("number.integer > 0").atMost(Number.MAX_SAFE_INTEGER),
});
const Policies = type({
  "+": "reject",
  provision_tenant: Policy,
  migrate_tenant: Policy,
  apply_outbox: Policy,
  source_delete: Policy,
  embed_backfill: Policy,
  clear_chat_memories: Policy,
  send_invite_email: Policy,
  window: Policy,
  history: Policy,
  source_change: Policy,
  suggest: Policy,
  refine: Policy,
});

/** The progress of a job that pages through its work: a count and the last id it finished. */
export const PagedProgress = type({
  "+": "reject",
  "processedCount?": Count,
  "committedCount?": Count,
  "lastId?": JobToken,
  "lastRef?": JobToken,
});
const HistoryProgress = type({
  "+": "reject",
  windowsTotal: Count,
  windowsCommitted: Count,
  messagesProcessed: Count,
  lastWindowRef: JobToken,
});
export const ProvisionTenantProgress = type({
  "+": "reject",
  "createDispatched?": "true",
  "database?": {
    "+": "reject",
    id: JobToken,
    name: JobToken,
    hostname: JobToken,
    group: JobToken,
  },
  "schemaVersion?": type("number.integer > 0").atMost(Number.MAX_SAFE_INTEGER),
}).narrow(
  (progress) =>
    progress.database === undefined || progress.createDispatched === true,
);
export type ProvisionTenantProgress = typeof ProvisionTenantProgress.infer;
const ResultSummary = type({
  "+": "reject",
  "processedCount?": Count,
  "committedCount?": Count,
  "invalidatedCount?": Count,
  "jobId?": JobToken,
  "groupId?": JobToken,
  "tenantId?": JobToken,
  "targetKey?": ChatKey,
  "errorCode?": JobToken,
  "inputTokens?": Count,
  "outputTokens?": Count,
  // What a window or history job's extraction left out (P2-05).
  "mediaSkipped?": Count,
  "textTruncated?": Count,
  "rejected?": RejectedMemories,
  // Options generated and the valid options short of SUGGESTION_OPTIONS (P3-06).
  "suggestedCount?": Count,
  "suggestionShortfall?": Count,
});
export const MigrateTenantPayload = type({
  "+": "reject",
  tenantId: JobToken,
  targetVersion: type("number.integer > 0").atMost(Number.MAX_SAFE_INTEGER),
});
export const ProvisionTenantPayload = type({
  "+": "reject",
  tenantId: JobToken,
});

/**
 * A window job's payload: the device's content-free window descriptor and lock
 * generation. A window that carries a remember request (P3-18) also names the
 * request and the message the user asked to remember, both ids.
 */
export const WindowPayload = type({
  "+": "reject",
  tenantId: JobToken,
  chatKey: ChatKey,
  fromSeq: Count,
  throughSeq: Count,
  messageCount: Count,
  digest: ChatKey,
  uploadLockGeneration: Count,
  "rememberRequestId?": JobToken,
  "rememberSourceMessageId?": OpaqueId,
}).narrow(
  (payload) =>
    payload.throughSeq >= payload.fromSeq &&
    (payload.rememberRequestId === undefined) ===
      (payload.rememberSourceMessageId === undefined),
);
export type WindowPayload = typeof WindowPayload.infer;

/**
 * An embed_backfill job's payload: the tenant whose active memories it embeds
 * with `model`. One job covers the tenant; its progress holds the last memory
 * id it indexed, so it resumes there after a crash or a yield.
 */
export const EmbedBackfillPayload = type({
  "+": "reject",
  tenantId: JobToken,
  model: JobToken,
});
/**
 * A clear_chat_memories job's payload (P3-17): the owner and the chat whose
 * valid memories the user cleared. The job walks the chat's active memories
 * by id, so its progress holds the last id it invalidated. Content-free; it
 * runs inside the API.
 */
export const ClearChatMemoriesPayload = type({
  "+": "reject",
  tenantId: JobToken,
  chatKey: ChatKey,
});
export type ClearChatMemoriesPayload = typeof ClearChatMemoriesPayload.infer;
/**
 * A send_invite_email job's payload (C137): the invite to email, by id, and the round of it (when it was sent; a
 * renewed invite is a new round). The address and the names are read from the invite when the job runs, so the
 * jobs table holds no address. Runs inside the API.
 */
export const SendInviteEmailPayload = type({
  "+": "reject",
  invitationId: JobToken,
  sentAt: Count,
});
/** A history job's payload: its run and the window index range it covers (at most 64 windows). */
export const HistoryPayload = type({
  "+": "reject",
  tenantId: JobToken,
  chatKey: ChatKey,
  historyRunId: JobToken,
  fromWindow: Count,
  throughWindow: Count,
  uploadLockGeneration: Count,
}).narrow(
  (payload) =>
    payload.throughWindow >= payload.fromWindow &&
    payload.throughWindow - payload.fromWindow < MAX_HISTORY_JOB_WINDOWS,
);

/** An apply_outbox job's payload: the tenant whose outbox rows it applies. */
export const ApplyOutboxPayload = type({ "+": "reject", tenantId: JobToken });

/**
 * A source_delete job's payload (target §4.3): the deleted message, the kind
 * of delete, the revision the device last knew, and the digest of the delete
 * event. Content-free; it runs inside the API.
 */
export const SourceDeletePayload = type({
  "+": "reject",
  tenantId: JobToken,
  chatKey: ChatKey,
  sourceMessageId: OpaqueId,
  change: "'delete_part' | 'delete_message'",
  revision: OpaqueId,
  digest: ChatKey,
});
export type SourceDeletePayload = typeof SourceDeletePayload.infer;

/**
 * A source_change job's payload: the edited message, its new revision and
 * that revision's order (P2-13), and the window the device streams for it
 * (its range, count and digest).
 */
export const SourceChangePayload = type({
  "+": "reject",
  tenantId: JobToken,
  chatKey: ChatKey,
  sourceMessageId: OpaqueId,
  revision: OpaqueId,
  revisionOrder: type("number.integer > 0").atMost(Number.MAX_SAFE_INTEGER),
  fromSeq: Count,
  throughSeq: Count,
  messageCount: Count,
  digest: ChatKey,
  uploadLockGeneration: Count,
}).narrow((payload) => payload.throughSeq >= payload.fromSeq);
export type SourceChangePayload = typeof SourceChangePayload.infer;

/**
 * A suggest job's payload (P3-06): the group whose options it regenerates for
 * one target, the access epoch the read found, and its actor: the requesting
 * user (`tenantId`), whose chat (`chatKey`) the requesting device streams and
 * as whom the group search authorizes (P3-03).
 */
export const SuggestPayload = type({
  "+": "reject",
  tenantId: JobToken,
  chatKey: ChatKey,
  groupId: JobToken,
  targetKey: ChatKey,
  sourceMessageId: OpaqueId,
  accessEpoch: Count,
  requestingDeviceId: JobToken,
});
export type SuggestPayload = typeof SuggestPayload.infer;

/**
 * A refine job's payload (P3-07): the group whose context it reads for one
 * target, and its actor: the requesting user (`tenantId`), whose chat
 * (`chatKey`) the requesting device streams the target from and as whom the
 * group search authorizes. `draftRevision` binds the device's `draft` frame
 * and the `refined` answer to the draft the wand was pressed on. The draft
 * and the instruction are never in it.
 */
export const RefinePayload = type({
  "+": "reject",
  tenantId: JobToken,
  chatKey: ChatKey,
  groupId: JobToken,
  targetKey: ChatKey,
  sourceMessageId: OpaqueId,
  draftRevision: Count,
  requestingDeviceId: JobToken,
});

const Payloads = {
  provision_tenant: ProvisionTenantPayload,
  migrate_tenant: MigrateTenantPayload,
  apply_outbox: ApplyOutboxPayload,
  source_delete: SourceDeletePayload,
  embed_backfill: EmbedBackfillPayload,
  clear_chat_memories: ClearChatMemoriesPayload,
  send_invite_email: SendInviteEmailPayload,
  window: WindowPayload,
  history: HistoryPayload,
  source_change: SourceChangePayload,
  suggest: SuggestPayload,
  refine: RefinePayload,
};

export type JobKindSpec<K extends JobKind = JobKind> = {
  [Name in K]: {
    readonly class: (typeof JOB_CLASSES)[Name];
    readonly payload: (typeof Payloads)[Name];
    readonly progress:
      | typeof PagedProgress
      | typeof HistoryProgress
      | typeof ProvisionTenantProgress;
    readonly resultSummary: typeof ResultSummary;
    readonly maxAttempts: number;
    readonly leaseMs: number;
  };
}[K];

export function createKindRegistry(
  policies: unknown,
): ReadonlyMap<JobKind, JobKindSpec> {
  const validated = Policies.assert(policies);
  function entry<K extends JobKind>(kind: K) {
    const policy = validated[kind];
    return {
      class: JOB_CLASSES[kind],
      payload: Payloads[kind],
      progress:
        kind === "history"
          ? HistoryProgress
          : kind === "provision_tenant"
            ? ProvisionTenantProgress
            : PagedProgress,
      resultSummary: ResultSummary,
      maxAttempts: policy.maxAttempts,
      leaseMs: policy.leaseMs,
    };
  }
  return new Map<JobKind, JobKindSpec>([
    ["provision_tenant", entry("provision_tenant")],
    ["migrate_tenant", entry("migrate_tenant")],
    ["apply_outbox", entry("apply_outbox")],
    ["source_delete", entry("source_delete")],
    ["embed_backfill", entry("embed_backfill")],
    ["clear_chat_memories", entry("clear_chat_memories")],
    ["send_invite_email", entry("send_invite_email")],
    ["window", entry("window")],
    ["history", entry("history")],
    ["source_change", entry("source_change")],
    ["suggest", entry("suggest")],
    ["refine", entry("refine")],
  ]);
}
