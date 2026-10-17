import type { LlmBudgetReached } from "@common/contracts/http/errors";
import type { ControlDb } from "@server/common/control-db/client";
import { spentMicros } from "@server/common/control-db/queries/usage";
import type { Embedder } from "@server/common/llm/gateway";
import { NO_USAGE } from "@server/common/llm/result";
import type { Clock } from "@server/common/platform/clock";
import type { createLogger } from "@server/common/platform/logger";
import type { createRegistry } from "@server/common/platform/metrics";
import type { Context } from "hono";
import type { ApiEnvironment } from "./app";
import { LLM_BUDGET_CACHE_MS, LLM_BUDGET_RETRY_AFTER_SECONDS } from "./limits";

// The optional monthly budget for paid LLM work (C133): `LLM_BUDGET_USD`, counted from the usage ledger over the
// calendar month in UTC. Unset, spend is unlimited (staging). Set, new paid work stops at the cap: the routes that
// would start a worker job answer `llm_budget_reached` (503 with Retry-After) and the API's own embedding calls
// are refused. The cap bounds new work only. A job already accepted, queued or running, is never dropped or
// interrupted (AP-04), and the ledger is the authority: a replica's remembered reading is a cache (AP-01).

const MICROS_PER_USD = 1_000_000;

type LlmBudgetCheck =
  | { kind: "open" }
  /** `resetsAt` is when the next UTC month starts, in epoch milliseconds. */
  | { kind: "reached"; resetsAt: number };
export type BudgetReached = Extract<LlmBudgetCheck, { kind: "reached" }>;
/** Whether new paid work may start now: one call per request, before the work is accepted. */
export type LlmBudget = { admit(): Promise<LlmBudgetCheck> };

type Month = { from: number; until: number };
type Reading = { from: number; spent: number; readAt: number };

const OPEN: r<LlmBudgetCheck> = { kind: "open" };
const UNLIMITED: LlmBudget = { admit: () => Promise.resolve(OPEN) };

function monthOf(now: number): Month {
  const date = new Date(now);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  return {
    from: Date.UTC(year, month, 1),
    until: Date.UTC(year, month + 1, 1),
  };
}

/**
 * The budget for `policy.capUsd` dollars a month, or an unlimited one that reads nothing. A replica keeps its last
 * reading of the ledger for `cacheMs`, and a reading at the cap for the rest of the month (the ledger only grows).
 * Concurrent requests share one read. The first reading at the cap in a month logs `llm.budget_reached` and
 * counts `llm_budget_reached_total` once.
 */
function createLlmBudget(
  control: ControlDb,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
  registry: ReturnType<typeof createRegistry>,
  policy: r<{ capUsd: number | undefined; cacheMs: number }>,
): LlmBudget {
  if (policy.capUsd === undefined) return UNLIMITED;
  const capMicros = Math.round(policy.capUsd * MICROS_PER_USD);
  const reachedTotal = registry.counter("llm_budget_reached_total");
  let reading: Reading | undefined;
  let inflight: { from: number; read: Promise<Reading> } | undefined;

  async function load(month: r<Month>): Promise<Reading> {
    const spent = await spentMicros(control, month);
    const loaded = { from: month.from, spent, readAt: clock.now() };
    const already = reading?.from === month.from && reading.spent >= capMicros;
    reading = loaded;
    if (spent >= capMicros && !already) {
      logger.warn("llm.budget_reached", {
        state: "reached",
        costMicros: spent,
      });
      reachedTotal.inc();
    }
    return loaded;
  }

  function refresh(month: r<Month>): Promise<Reading> {
    if (inflight?.from !== month.from) {
      const read = load(month).finally(() => {
        if (inflight?.read === read) inflight = undefined;
      });
      inflight = { from: month.from, read };
    }
    return inflight.read;
  }

  return {
    async admit() {
      const now = clock.now();
      const month = monthOf(now);
      const known = reading?.from === month.from ? reading : undefined;
      const fresh =
        known !== undefined &&
        (known.spent >= capMicros || now - known.readAt < policy.cacheMs);
      const current = fresh ? known : await refresh(month);
      return current.spent >= capMicros
        ? { kind: "reached", resetsAt: month.until }
        : OPEN;
    },
  };
}

/**
 * The embedder with the budget's check in front of every call. A refused call is not sent and costs nothing; it
 * answers like a rate limit, which its callers already retry or report as unavailable.
 */
function gateEmbedder(
  embedder: r<Embedder>,
  budget: r<LlmBudget>,
  logger: r<ReturnType<typeof createLogger>>,
): Embedder {
  return {
    get embedding() {
      return embedder.embedding;
    },
    async embed(texts, options) {
      if ((await budget.admit()).kind === "open")
        return embedder.embed(texts, options);
      // The gateway's own telemetry fields: a refusal before any request, so no tokens and no cost.
      logger.warn("llm.call", {
        task: "embed",
        model: embedder.embedding.model,
        tenantId: options.tenantId,
        kind: "rate_limited",
        count: 0,
        durationMs: 0,
        state: "usage_known",
        costMicros: 0,
        code: "budget_reached",
      });
      return { kind: "rate_limited", retryable: true, usage: NO_USAGE };
    },
  };
}

/**
 * The API's budget, from its environment, and the embedder behind it: the routes that start paid jobs and the
 * API's own embeddings share one reading of the ledger.
 */
export function budgetedLlm(
  control: ControlDb,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
  registry: ReturnType<typeof createRegistry>,
  env: r<{ LLM_BUDGET_USD?: number | undefined }>,
  embedder: r<Embedder>,
) {
  const budget = createLlmBudget(control, clock, logger, registry, {
    capUsd: env.LLM_BUDGET_USD,
    cacheMs: LLM_BUDGET_CACHE_MS,
  });
  return { budget, embedder: gateEmbedder(embedder, budget, logger) };
}

/** The refusal a route answers: 503 with the contract's body and a Retry-After. */
export function budgetRefusal(
  context: Context<ApiEnvironment>,
  reached: r<BudgetReached>,
): Response {
  const body: LlmBudgetReached = {
    kind: "llm_budget_reached",
    resetsAt: new Date(reached.resetsAt).toISOString(),
  };
  context.header("retry-after", String(LLM_BUDGET_RETRY_AFTER_SECONDS));
  return context.json(body, 503);
}

/** For a handler whose whole request is paid work: the refusal to return, or undefined to go on. */
export async function refuseWhenReached(
  context: Context<ApiEnvironment>,
  budget: r<LlmBudget>,
): Promise<Response | undefined> {
  const check = await budget.admit();
  return check.kind === "open" ? undefined : budgetRefusal(context, check);
}
