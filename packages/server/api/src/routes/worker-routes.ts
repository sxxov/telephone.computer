import type { ControlDb } from "@server/common/control-db/client";
import { createEligibilityQueries } from "@server/common/control-db/queries/eligibility";
import { createHistoryRunQueries } from "@server/common/control-db/queries/history-runs";
import { createHistoryStatusQueries } from "@server/common/control-db/queries/history-status";
import { createJobStreamQueries } from "@server/common/control-db/queries/job-streams";
import { createStreamTicketQueries } from "@server/common/control-db/queries/stream-tickets";
import { createSourceChangeQueries } from "@server/common/control-db/queries/source-changes";
import { createWindowQueries } from "@server/common/control-db/queries/windows";
import { assignmentOrder } from "@server/common/jobs/assignment-order";
import { createCapability } from "@server/common/jobs/capability";
import { loadPrompts } from "@server/common/llm/prompts";
import { STRUCTURED_TASKS } from "@server/common/llm/tasks";
import type { Clock } from "@server/common/platform/clock";
import { AppError } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";
import type { createRegistry } from "@server/common/platform/metrics";
import type { JobRouter } from "../adapters/fly-replay";
import type { SchemaWait, TenantPool } from "../commit/tenant";
import {
  APPLY_OUTBOX_PRIORITY,
  GROUP_SEARCH_POLICY,
  HISTORY_POLICY,
  LIVE_WINDOW_PRIORITY,
  REMEMBER_REQUEST_TTL_MS,
  REMEMBER_WINDOW_PRIORITY,
  MEMORY_CONTEXT_K,
  OWNER_SEARCH_POLICY,
  REFINE_PRIORITY,
  SOURCE_CHANGE_PRIORITY,
  SOURCE_DELETE_PRIORITY,
  SUGGEST_PRIORITY,
  SUGGESTION_CONTEXT_BYTES,
} from "../limits";
import type { LlmBudget } from "../llm-budget";
import type { MachinePool } from "../schedulers/machine-actions";
import { createHistoryRoutes } from "./history";
import { createInternalJobRoutes, type InternalJobDeps } from "./internal/jobs";
import { createJobStreamRoutes, type StreamRetryPolicy } from "./job-stream";
import { createRefineRoutes } from "./refine";
import { createSourceChangeRoutes } from "./source-changes";
import { createSourceStatusRoutes } from "./source-status";
import { createStreamTicketRoutes } from "./stream-ticket";
import { createSuggestionRoutes } from "./suggestions";
import { createWindowRoutes } from "./windows";

/** The machine pool plus how device streams reach its machines. */
export type WorkerPool = MachinePool & {
  router: JobRouter;
  streamRetry: Omit<StreamRetryPolicy, "maxMachines">;
};
type WorkerJobs = InternalJobDeps["jobs"] &
  Parameters<typeof createWindowRoutes>[1] &
  Parameters<typeof createSuggestionRoutes>[1] &
  SchemaWait["jobs"];

/** What committed windows' extraction left out, counted by the commit route (P2-05). */
function extractionMetrics(
  registry: r<ReturnType<typeof createRegistry>>,
): InternalJobDeps["extractionMetrics"] {
  return {
    rejected: registry.counter("memories_rejected_total", ["code"]),
    mediaSkipped: registry.counter("extraction_media_skipped_total"),
    textTruncated: registry.counter("extraction_text_truncated_total"),
  };
}

/** What committed windows' replyability flagged, left unanswered and dropped (P2-06). */
function replyabilityMetrics(
  registry: r<ReturnType<typeof createRegistry>>,
): InternalJobDeps["replyabilityMetrics"] {
  return {
    targets: registry.counter("replyability_targets_total", ["state"]),
    rejectedIds: registry.counter("replyability_ids_rejected_total", ["code"]),
  };
}

/**
 * The `generate_suggestion` model and prompt revision this build reads cache
 * entries for: a revision change is a miss (target §5.5).
 */
function suggestionRevision() {
  const prompt = loadPrompts().get("generate_suggestion");
  if (prompt === undefined) throw new AppError("llm_prompt_missing", {});
  return {
    modelRev: STRUCTURED_TASKS.generate_suggestion.model,
    promptRev: prompt.revision,
  };
}

/** Generated options by outcome and options short of SUGGESTION_OPTIONS (P3-06). */
function suggestionMetrics(
  registry: r<ReturnType<typeof createRegistry>>,
): InternalJobDeps["suggestionMetrics"] {
  return {
    targets: registry.counter("suggestion_targets_total", ["state"]),
    shortfall: registry.counter("suggestion_options_shortfall_total"),
  };
}

/** The group-search route's eligibility queries and limits (target §6.2, §12). */
function groupSearch(
  db: ControlDb,
  requiredSchemaVersion: number,
): InternalJobDeps["groupSearch"] {
  return {
    eligibility: createEligibilityQueries(db, { requiredSchemaVersion }),
    policy: {
      concurrency: GROUP_SEARCH_POLICY.concurrency,
      tenantTimeoutMs: GROUP_SEARCH_POLICY.tenantTimeoutMs,
      owner: OWNER_SEARCH_POLICY,
    },
    deadlineMs: GROUP_SEARCH_POLICY.deadlineMs,
    k: GROUP_SEARCH_POLICY.k,
    contextBytes: SUGGESTION_CONTEXT_BYTES,
  };
}

/**
 * The source-change route (target §4.3): edits invalidate at once and queue
 * among source changes by age; deletes rank with the other control jobs.
 */
function sourceChangeRoutes(
  db: ControlDb,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
  jobs: r<WorkerJobs>,
  worker: r<{
    tenants: TenantPool;
    capacityRetryAfterSeconds: number;
    requiredSchemaVersion: number;
    tenantMigrationWaitMs: number;
    budget: LlmBudget;
  }>,
) {
  return createSourceChangeRoutes(
    createSourceChangeQueries(db),
    jobs,
    clock,
    logger,
    {
      editPriority: SOURCE_CHANGE_PRIORITY,
      deletePriority: SOURCE_DELETE_PRIORITY,
      capacityRetryAfterSeconds: worker.capacityRetryAfterSeconds,
    },
    {
      pool: worker.tenants,
      jobs,
      clock,
      logger,
      applyOutboxPriority: APPLY_OUTBOX_PRIORITY,
      schemaWait: schemaWait(jobs, worker),
    },
    db,
    worker.budget,
  );
}

/** Writes to a tenant behind the write schema queue its migration to the fleet's target and wait. */
function schemaWait(
  jobs: r<WorkerJobs>,
  worker: r<{ requiredSchemaVersion: number; tenantMigrationWaitMs: number }>,
): SchemaWait {
  return {
    jobs,
    targetVersion: worker.requiredSchemaVersion,
    retryAfterMs: worker.tenantMigrationWaitMs,
  };
}

/** The live window route: the device's content-free window descriptor becomes a `window` job. */
function windowRoutes(
  db: ControlDb,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
  jobs: r<WorkerJobs>,
  worker: r<{ capacityRetryAfterSeconds: number; budget: LlmBudget }>,
) {
  return createWindowRoutes(
    createWindowQueries(db),
    jobs,
    clock,
    logger,
    {
      priority: LIVE_WINDOW_PRIORITY,
      rememberPriority: REMEMBER_WINDOW_PRIORITY,
      rememberTtlMs: REMEMBER_REQUEST_TTL_MS,
      capacityRetryAfterSeconds: worker.capacityRetryAfterSeconds,
    },
    worker.budget,
  );
}

/** The source status route (M3b): which revisions the lock holder's tenant already holds. */
function sourceStatusRoutes(
  db: ControlDb,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
  worker: r<{ tenants: TenantPool; capacityRetryAfterSeconds: number }>,
) {
  return createSourceStatusRoutes(
    {
      windows: createWindowQueries(db),
      tenants: worker.tenants,
      clock,
      logger,
    },
    { tenantRetryAfterSeconds: worker.capacityRetryAfterSeconds },
  );
}

/**
 * The suggestion read (`suggestions`) and the magic wand (`refine`): both
 * enqueue jobs a member is waiting on, which go before history.
 */
function suggestionRoutes(
  db: ControlDb,
  logger: r<ReturnType<typeof createLogger>>,
  jobs: r<WorkerJobs>,
  worker: r<{ capacityRetryAfterSeconds: number; budget: LlmBudget }>,
) {
  const { capacityRetryAfterSeconds, budget } = worker;
  return {
    suggestions: createSuggestionRoutes(
      db,
      jobs,
      logger,
      {
        ...suggestionRevision(),
        priority: SUGGEST_PRIORITY,
        capacityRetryAfterSeconds,
      },
      budget,
    ),
    refine: createRefineRoutes(
      db,
      jobs,
      logger,
      { priority: REFINE_PRIORITY, capacityRetryAfterSeconds },
      budget,
    ),
  };
}

/** How stream tickets live, are purged, and tell a device without a machine when to ask again. */
function ticketPolicy(
  policy: r<WorkerPool["policy"]>,
  retry: r<Parameters<typeof createStreamTicketRoutes>[3]["retry"]>,
) {
  return {
    ttlMs: policy.streamTicketTtlMs,
    purgeLimit: policy.streamTicketPurgeBatch,
    retry,
  };
}

/**
 * The device and worker sides of worker jobs. `stream` (mounted at
 * `/v2/jobs`) reads no session and goes before the session middleware;
 * `windows`, `sourceStatus`, `sourceChanges` and `history` (`/v2/chats`), `historyRuns` (`/v2/history-runs`),
 * `suggestions` (`/v2/groups`), `refine` (`/v2/suggestions`) and `tickets` (`/v2/jobs`) are session routes; `private` holds the
 * capability-authenticated worker calls (`/internal/v2/jobs`). They exist
 * only with a machine pool.
 */
export function createWorkerRoutes(
  db: ControlDb,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
  jobs: r<WorkerJobs>,
  worker: r<{
    pool: WorkerPool;
    leaseMs: number;
    capacityRetryAfterSeconds: number;
    /** Owner tenant DBs: claims bump fences there, commits write results there. */
    tenants: TenantPool;
    /** The embedding model and width commits must carry vectors for. */
    embedding: { model: string; dims: number };
    /** The tenant schema a member's tenant must reach to be searched, as group readiness counts it. */
    requiredSchemaVersion: number;
    /** Where the commit route counts what extraction left out. */
    registry: ReturnType<typeof createRegistry>;
    /** How long a write waits for its tenant's migration: a claim's requeue, a commit's Retry-After. */
    tenantMigrationWaitMs: number;
    /** OpenAI's spend limit, as the API knows it: the routes that start paid worker jobs check it (C141). */
    budget: LlmBudget;
  }>,
) {
  const { policy } = worker.pool;
  const order = assignmentOrder(policy.maxRunningHistoryJobsPerTenant);
  const tickets = createStreamTicketQueries(db, order);
  const history = createHistoryStatusQueries(db, order);
  const retry = { ...worker.pool.streamRetry, maxMachines: policy.maxMachines };
  const historyRoutes = createHistoryRoutes(
    { runs: createHistoryRunQueries(db), status: history },
    jobs,
    clock,
    logger,
    {
      ...HISTORY_POLICY,
      capacityRetryAfterSeconds: worker.capacityRetryAfterSeconds,
    },
    worker.budget,
  );
  return {
    history: historyRoutes.chats,
    historyRuns: historyRoutes.runs,
    stream: createJobStreamRoutes(
      createJobStreamQueries(db, order),
      worker.pool.router,
      clock,
      logger,
      retry,
    ),
    windows: windowRoutes(db, clock, logger, jobs, worker),
    sourceStatus: sourceStatusRoutes(db, clock, logger, worker),
    sourceChanges: sourceChangeRoutes(db, clock, logger, jobs, worker),
    ...suggestionRoutes(db, logger, jobs, worker),
    tickets: createStreamTicketRoutes(
      tickets,
      clock,
      logger,
      ticketPolicy(policy, retry),
      worker.budget,
    ),
    private: createInternalJobRoutes(
      {
        jobs,
        pool: worker.tenants,
        schemaWait: schemaWait(jobs, worker),
        applyOutboxPriority: APPLY_OUTBOX_PRIORITY,
        embedding: worker.embedding,
        extractionMetrics: extractionMetrics(worker.registry),
        replyabilityMetrics: replyabilityMetrics(worker.registry),
        suggestionMetrics: suggestionMetrics(worker.registry),
        spendLimited: worker.registry.counter("llm_spend_limit_reports_total"),
        memoryContext: { k: MEMORY_CONTEXT_K, search: OWNER_SEARCH_POLICY },
        groupSearch: groupSearch(db, worker.requiredSchemaVersion),
        tickets,
        history,
        capability: createCapability(worker.pool.capabilitySecret, clock),
        clock,
        logger,
        leaseMs: worker.leaseMs,
        deviceConnectTimeoutMs: policy.deviceConnectTimeoutMs,
      },
      db,
    ),
  };
}
