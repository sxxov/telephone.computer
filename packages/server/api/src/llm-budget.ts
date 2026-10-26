import type { LlmBudgetReached } from "@common/contracts/http/errors";
import type { ControlDb } from "@server/common/control-db/client";
import {
  readSpendLimit,
  recordSpendLimit,
} from "@server/common/control-db/queries/llm-spend-limit";
import type { Embedder } from "@server/common/llm/gateway";
import { NO_USAGE } from "@server/common/llm/result";
import type { Clock } from "@server/common/platform/clock";
import type { createLogger } from "@server/common/platform/logger";
import type { createRegistry } from "@server/common/platform/metrics";
import type { Context } from "hono";
import type { ApiEnvironment } from "./app";
import {
  LLM_LIMIT_CACHE_MS,
  LLM_LIMIT_PROBE_MS,
  LLM_LIMIT_PROBE_WINDOW_MS,
} from "./limits";

// OpenAI's spend limit is the only budget for paid LLM work (C141). The owner sets the monthly limit in the OpenAI
// project; the system learns of it from OpenAI's refusals and handles them. A refusal is recorded in the control
// database (`llm_spend_limit`), which is the authority: every replica reads it, and a replica's remembered reading
// is a cache (AP-01). For `LLM_LIMIT_PROBE_MS` after the latest refusal the limit is held: the routes that would
// start a worker job answer `llm_budget_reached` (503 with Retry-After), the API's own embedding calls are refused,
// and no worker machine is assigned. Then work flows again: for `LLM_LIMIT_PROBE_WINDOW_MS` the machine manager
// gives out one job at a time to find out whether OpenAI accepts calls again, and the next refusal holds the limit
// again. A job already accepted, queued or running, is never dropped (AP-04): a job that meets a refusal goes
// back to the queue to run after the hold, without spending an attempt.

type LlmBudgetCheck =
  | { kind: "open" }
  /** `resetsAt` is when the hold ends and work flows again, in epoch milliseconds. */
  | { kind: "reached"; resetsAt: number; retryAfterSeconds: number };
export type BudgetReached = Extract<LlmBudgetCheck, { kind: "reached" }>;
/** Where the limit stands for starting work: held, or free to flow (probing: one job at a time). */
type LimitPhase =
  { kind: "open" } | { kind: "probing" } | { kind: "held"; until: number };
export type LlmBudget = {
  /** Whether new paid work may start now: one call per request, before the work is accepted. */
  admit(): Promise<LlmBudgetCheck>;
  /** How many worker jobs the machine manager may start: none while held, one at a time while probing. */
  phase(): Promise<LimitPhase>;
  /** Records that OpenAI refused a call for its spend limit now, for every replica. */
  refused(signal: AbortSignal): Promise<void>;
};

type Reading = { refusedAt: number | undefined; readAt: number };
const OPEN: r<LlmBudgetCheck> = { kind: "open" };

/** The later of two refusal times: the record only moves forward, so an older reading never replaces a newer one. */
function later(left: number | undefined, right: number | undefined) {
  return left === undefined || right === undefined
    ? (left ?? right)
    : Math.max(left, right);
}

function phaseAt(refusedAt: number | undefined, now: number): LimitPhase {
  if (refusedAt === undefined) return { kind: "open" };
  const until = refusedAt + LLM_LIMIT_PROBE_MS;
  if (now < until) return { kind: "held", until };
  return now < until + LLM_LIMIT_PROBE_WINDOW_MS
    ? { kind: "probing" }
    : { kind: "open" };
}

/**
 * The budget read from the control database. A replica keeps its last reading for `LLM_LIMIT_CACHE_MS`, and
 * concurrent requests share one read. A refusal this replica records updates its reading at once and counts
 * `llm_spend_limited_total`.
 */
function createLlmBudget(
  control: ControlDb,
  clock: Clock,
  registry: ReturnType<typeof createRegistry>,
): LlmBudget {
  const refusedTotal = registry.counter("llm_spend_limited_total");
  let reading: Reading | undefined;
  let inflight: Promise<Reading> | undefined;

  function refresh(): Promise<Reading> {
    if (inflight !== undefined) return inflight;
    const read = readSpendLimit(control)
      .then((refusedAt): Reading => {
        // A refusal this replica recorded while the read was in flight is not lost to it.
        reading = {
          refusedAt: later(refusedAt, reading?.refusedAt),
          readAt: clock.now(),
        };
        return reading;
      })
      .finally(() => {
        if (inflight === read) inflight = undefined;
      });
    inflight = read;
    return read;
  }

  async function phase(): Promise<LimitPhase> {
    const now = clock.now();
    const known =
      reading !== undefined && now - reading.readAt < LLM_LIMIT_CACHE_MS
        ? reading
        : await refresh();
    return phaseAt(known.refusedAt, clock.now());
  }

  return {
    phase,
    async admit() {
      const current = await phase();
      if (current.kind !== "held") return OPEN;
      const waitMs = current.until - clock.now();
      return {
        kind: "reached",
        resetsAt: current.until,
        retryAfterSeconds: Math.max(1, Math.ceil(waitMs / 1000)),
      };
    },
    async refused(signal) {
      const now = clock.now();
      await control.withWriteRetry(
        () => control.run(recordSpendLimit(control, now)),
        signal,
      );
      reading = { refusedAt: later(now, reading?.refusedAt), readAt: now };
      refusedTotal.inc();
    },
  };
}

/**
 * The embedder with the budget's check in front of every call. A refused call is not sent and costs nothing; it
 * answers like a spend limit, which its callers hold their work for. A call that OpenAI itself refuses for its
 * limit is recorded, so the other replicas and the workers' machines hold back too.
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
      if ((await budget.admit()).kind === "open") {
        const result = await embedder.embed(texts, options);
        if (result.kind === "spend_limited")
          await budget.refused(options.signal);
        return result;
      }
      // The gateway's own telemetry fields: a refusal before any request, so no tokens and no cost.
      logger.warn("llm.call", {
        task: "embed",
        model: embedder.embedding.model,
        tenantId: options.tenantId,
        kind: "spend_limited",
        count: 0,
        durationMs: 0,
        state: "usage_known",
        costMicros: 0,
        code: "limit_held",
      });
      return { kind: "spend_limited", retryable: true, usage: NO_USAGE };
    },
  };
}

/**
 * The API's budget and the embedder behind it: the routes that start paid jobs, the machine manager and the API's
 * own embeddings share one reading of the limit.
 */
export function budgetedLlm(
  control: ControlDb,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
  registry: ReturnType<typeof createRegistry>,
  embedder: r<Embedder>,
) {
  const budget = createLlmBudget(control, clock, registry);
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
  context.header("retry-after", String(reached.retryAfterSeconds));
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
