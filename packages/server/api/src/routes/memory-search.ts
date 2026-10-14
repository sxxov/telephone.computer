import {
  MemorySearchQuery,
  type InvalidMemoriesRequest,
  type MemorySearchResult,
} from "@common/contracts/http/memories";
import type { ControlDb } from "@server/common/control-db/client";
import { createMemoryAccessQueries } from "@server/common/control-db/queries/memory-access";
import { recordUsage } from "@server/common/control-db/queries/usage";
import type { Embedder } from "@server/common/llm/gateway";
import type { Usage } from "@server/common/llm/result";
import { searchOwnerMemories } from "@server/common/memory/search-owner";
import { vectorBytes } from "@server/common/memory/vectors";
import type { Clock } from "@server/common/platform/clock";
import { uuidv7 } from "@server/common/platform/ids";
import type { createLogger } from "@server/common/platform/logger";
import { parseQuery } from "@server/common/tenant-db/search-text";
import { Hono, type Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ApiEnvironment } from "../app";
import { onTenant, type TenantPool } from "../commit/tenant";
import { OWNER_SEARCH_POLICY } from "../limits";
import { queryOf } from "./memories";

type MemorySearchDeps = {
  access: Pick<ReturnType<typeof createMemoryAccessQueries>, "ownTenantReady">;
  tenants: Pick<TenantPool, "read">;
  /** Embeds the typed query; the API's own gateway, so the text is user input, not message content. */
  embedder: Embedder;
  clock: Clock;
  logger: r<ReturnType<typeof createLogger>>;
};
type FoundMemory = Extract<
  MemorySearchResult,
  { kind: "memories" }
>["items"][number];
/** A search's answer, and how its vector ranking ran (`none`: no search). */
type Searched =
  | {
      kind: "memories";
      items: FoundMemory[];
      method: "exact" | "approximate" | "none";
    }
  | { kind: "tenant_unavailable" | "search_unavailable" }
  | InvalidMemoriesRequest;

const status = {
  memories: 200,
  invalid_request: 400,
  tenant_unavailable: 503,
  search_unavailable: 503,
} satisfies Record<Searched["kind"], ContentfulStatusCode>;

/**
 * The embedding's usage, in the ledger (target §1: callers write usage). A
 * search is no job and funds no group, so its row is keyed by the search's
 * own id, and its only attempt is 1.
 */
async function recordSearchUsage(
  deps: r<MemorySearchDeps>,
  control: ControlDb,
  call: r<{ id: string; tenantId: string; usage: Usage }>,
  signal: AbortSignal,
) {
  const { tenantId, usage } = call;
  const queries = recordUsage(
    control,
    {
      jobId: call.id,
      groupId: null,
      tenantId,
      attempt: 1,
      now: deps.clock.now(),
    },
    [
      {
        task: "embed",
        model: deps.embedder.embedding.model,
        usageKnown: usage.known,
        inputTokens: usage.known ? usage.inputTokens : 0,
        outputTokens: 0,
        reasoningTokens: 0,
        cachedTokens: 0,
        costMicros: usage.known ? usage.costMicros : 0,
        reservedCostMicros: usage.known ? 0 : usage.reservedCostMicros,
      },
    ],
  );
  await control.withWriteRetry(() => control.batch(queries), signal);
}

async function search(
  deps: r<MemorySearchDeps>,
  control: ControlDb,
  context: Context<ApiEnvironment>,
  query: r<MemorySearchQuery>,
): Promise<Searched> {
  const tenantId = context.get("actor").userId;
  const signal = context.req.raw.signal;
  // Nothing to search for finds nothing (C105), and costs no embedding.
  if (parseQuery(query.q).match === "")
    return { kind: "memories", items: [], method: "none" };
  // Before the user's memory database is ready it holds no memories.
  if (!(await deps.access.ownTenantReady(tenantId)))
    return { kind: "memories", items: [], method: "none" };
  // The server's own id: a client's request id could repeat and merge ledger rows.
  const id = `memory_search.${uuidv7()}`;
  const embedded = await deps.embedder.embed([query.q], {
    tenantId,
    idempotencyKey: id,
    signal,
  });
  const usage = embedded.usage;
  await recordSearchUsage(deps, control, { id, tenantId, usage }, signal);
  if (embedded.kind !== "ok") return { kind: "search_unavailable" };
  const found = await onTenant(
    () =>
      deps.tenants.read(tenantId, signal, (db) =>
        searchOwnerMemories(
          db,
          {
            chatKeys: [query.chatKey],
            vector: vectorBytes(embedded.value[0]!),
            model: deps.embedder.embedding.model,
            k: query.limit,
            text: query.q,
          },
          OWNER_SEARCH_POLICY,
        ),
      ),
    deps.logger,
    { requestId: context.get("requestId"), tenantId },
  );
  if (found.kind !== "ready") return found;
  return {
    kind: "memories",
    method: found.value.coverage.method,
    items: found.value.hits.map((hit) => ({
      id: hit.id,
      text: hit.content,
      sourceStartAt: hit.sourceStartAt,
      sourceEndAt: hit.sourceEndAt,
      speakerRef: hit.speakerRef,
      subjectRef: hit.subjectRef,
      citations: hit.citations,
    })),
  };
}

/**
 * `GET /v2/memories/search?q=&chatKey=&limit=`: the caller's active memories
 * of one of their chats that best match what they typed, read from their own
 * tenant DB. The API embeds the query through its LLM gateway and records the
 * call's usage; the search fuses that vector ranking with the chat's
 * full-text matches (P3-05b, C105). The search screen is M2e's.
 */
export function createMemorySearchRoutes(
  control: ControlDb,
  tenants: Pick<TenantPool, "read">,
  embedder: Embedder,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
  policy: r<{ requiredSchemaVersion: number }>,
) {
  const deps: MemorySearchDeps = {
    access: createMemoryAccessQueries(control, policy),
    tenants,
    embedder,
    clock,
    logger,
  };
  const routes = new Hono<ApiEnvironment>();
  routes.get("/search", async (context) => {
    const started = performance.now();
    const query = queryOf(context, MemorySearchQuery);
    const result: Searched =
      query === undefined
        ? { kind: "invalid_request" }
        : await search(deps, control, context, query);
    logger.info("memory.searched", {
      requestId: context.get("requestId"),
      kind: result.kind,
      ...(result.kind === "memories"
        ? { count: result.items.length, method: result.method }
        : {}),
      durationMs: Math.round(performance.now() - started),
    });
    if (result.kind !== "memories")
      return context.json(result, status[result.kind]);
    const answer: MemorySearchResult = {
      kind: "memories",
      items: result.items,
    };
    return context.json(answer, status.memories);
  });
  return routes;
}
