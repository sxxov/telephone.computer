import type { InvalidMemoriesRequest } from "@common/contracts/http/memories";
import {
  MemorySearchQuery,
  type MemorySearchResult,
} from "@common/contracts/http/memory-search";
import type { ControlDb } from "@server/common/control-db/client";
import { createMemoryAccessQueries } from "@server/common/control-db/queries/memory-access";
import { createMemoryActionQueries } from "@server/common/control-db/queries/memory-actions";
import { createMemoryPlaceQueries } from "@server/common/control-db/queries/memory-places";
import { recordUsage } from "@server/common/control-db/queries/usage";
import type { Embedder } from "@server/common/llm/gateway";
import type { Usage } from "@server/common/llm/result";
import {
  newestAcross,
  searchAcross,
  type AcrossContext,
  type AcrossFound,
  type AcrossScope,
} from "@server/common/memory/across";
import { vectorBytes } from "@server/common/memory/vectors";
import type { Clock } from "@server/common/platform/clock";
import { uuidv7 } from "@server/common/platform/ids";
import type { createLogger } from "@server/common/platform/logger";
import { parseQuery } from "@server/common/tenant-db/search-text";
import { Hono, type Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ApiEnvironment } from "../app";
import type { TenantPool } from "../commit/tenant";
import {
  LLM_SPEND_LIMIT_RETRY_MS,
  MEMORY_ACROSS_DEADLINE_MS,
  MEMORY_ACROSS_POLICY,
} from "../limits";
import { queryOf } from "./memories";
import { memoryViews, requestRead, type MemoryPlaces } from "./memory-view";
import { spendLimitRefusal } from "./spend-limit-refusal";

type MemorySearchDeps = {
  access: Pick<ReturnType<typeof createMemoryAccessQueries>, "ownTenantReady">;
  shared: Pick<ReturnType<typeof createMemoryActionQueries>, "sharedMembers">;
  places: MemoryPlaces;
  tenants: Pick<TenantPool, "read">;
  /** Embeds the typed query; the API's own gateway, so the text is user input, not message content. */
  embedder: Embedder;
  clock: Clock;
  logger: r<ReturnType<typeof createLogger>>;
};
type Answer = Extract<MemorySearchResult, { kind: "memories" }>;
/** A search's answer, before its memories are shown. */
type Searched =
  | { kind: "found"; found: AcrossFound; method: "ranked" | "newest" | "none" }
  | { kind: "tenant_unavailable" | "search_unavailable" }
  /** OpenAI refused the query's embedding for its spend limit (C143): answered with the shared 503. */
  | { kind: "spend_limited" }
  | InvalidMemoriesRequest;

const status = {
  found: 200,
  invalid_request: 400,
  tenant_unavailable: 503,
  search_unavailable: 503,
  spend_limited: 503,
} satisfies Record<Searched["kind"], ContentfulStatusCode>;

const NOTHING: AcrossFound = {
  kind: "found",
  items: [],
  next: null,
  coverage: { sharedMembers: 0, sharedMembersRead: 0, truncated: false },
};

/**
 * The embedding's usage, in the ledger (target section 1: callers write
 * usage). A search is no job and funds no group, so its row is keyed by the
 * search's own id, and its only attempt is 1.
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

/** A cursor must belong to the mode that gave it: a rank for a typed search, a position for the newest. */
function cursorFits(query: r<MemorySearchQuery>): boolean {
  const { cursor } = query;
  if (cursor === undefined) return true;
  return query.q === undefined
    ? cursor.kind === "newest"
    : cursor.kind === "rank";
}

/**
 * One embedding of the typed text, with its usage recorded: the vector, undefined when none came, or
 * `spend_limited` when OpenAI refused for its spend limit, which spent nothing and so leaves no ledger row.
 */
async function embedQuery(
  deps: r<MemorySearchDeps>,
  control: ControlDb,
  call: r<{ text: string; tenantId: string }>,
  signal: AbortSignal,
) {
  // The server's own id: a client's request id could repeat and merge ledger rows.
  const id = `memory_search.${uuidv7()}`;
  const { tenantId } = call;
  const embedded = await deps.embedder.embed([call.text], {
    tenantId,
    idempotencyKey: id,
    signal,
  });
  if (embedded.kind === "spend_limited") return embedded.kind;
  await recordSearchUsage(
    deps,
    control,
    { id, tenantId, usage: embedded.usage },
    signal,
  );
  return embedded.kind === "ok" ? vectorBytes(embedded.value[0]!) : undefined;
}

async function search(
  deps: r<MemorySearchDeps>,
  control: ControlDb,
  context: Context<ApiEnvironment>,
  query: r<MemorySearchQuery>,
): Promise<Searched> {
  const actor = context.get("actor").userId;
  const signal = context.req.raw.signal;
  if (!cursorFits(query)) return { kind: "invalid_request" };
  const across: AcrossContext = {
    access: {
      sharedMembers: (reader, chatKey, limit, owner) =>
        deps.shared.sharedMembers(reader, chatKey, limit, owner),
    },
    read: requestRead(deps.tenants, deps.logger, context.get("requestId")),
    logger: deps.logger,
    policy: MEMORY_ACROSS_POLICY,
  };
  const scope: AcrossScope = {
    actor,
    ownReady: await deps.access.ownTenantReady(actor),
    chatKey: query.chatKey ?? null,
    signal,
    deadline: AbortSignal.any([
      signal,
      AbortSignal.timeout(MEMORY_ACROSS_DEADLINE_MS),
    ]),
  };
  const { q, cursor } = query;
  if (q === undefined) {
    const found = await newestAcross(across, {
      ...scope,
      ...(cursor?.kind === "newest" ? { after: cursor } : {}),
      limit: query.limit,
    });
    return found.kind === "found"
      ? { kind: "found", found, method: "newest" }
      : found;
  }
  // Nothing to search for finds nothing (C105), and costs no embedding.
  if (parseQuery(q).match === "")
    return { kind: "found", found: NOTHING, method: "none" };
  const vector = await embedQuery(
    deps,
    control,
    { text: q, tenantId: actor },
    signal,
  );
  if (vector === "spend_limited") return { kind: vector };
  if (vector === undefined) return { kind: "search_unavailable" };
  const found = await searchAcross(across, {
    ...scope,
    vector,
    model: deps.embedder.embedding.model,
    text: q,
    offset: cursor?.kind === "rank" ? cursor.offset : 0,
    limit: query.limit,
  });
  return found.kind === "found"
    ? { kind: "found", found, method: "ranked" }
    : found;
}

/** The page as the contract states it, its memories placed in the caller's chats and Spaces. */
async function answerOf(
  deps: r<MemorySearchDeps>,
  actor: string,
  found: r<AcrossFound>,
): Promise<Answer> {
  const { next } = found;
  return {
    kind: "memories",
    items: await memoryViews(deps.places, actor, found.items),
    next:
      next === null
        ? null
        : typeof next === "number"
          ? `r.${next}`
          : `${next.sourceStartAt}.${next.recordedAt}.${next.id}`,
    coverage: { ...found.coverage },
  };
}

/**
 * `GET /v2/memories/search?q=&chatKey=&cursor=&limit=` (P3-20): the memories
 * of everything the caller may read, in one request, ranked or newest first
 * and paged. The API embeds the query once through its LLM gateway and
 * records the call's usage; each tenant ranks its own chats, fusing the vector
 * ranking with the chat's full-text matches (P3-05b, C105). The caller's own
 * database is read over every chat (or the one named); the members who share
 * chats with them through active Spaces are read like a group search reads
 * its owners, bounded, with the coverage reported.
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
    shared: createMemoryActionQueries(control, policy),
    places: createMemoryPlaceQueries(control),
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
      ...(result.kind === "found"
        ? {
            method: result.method,
            count: result.found.items.length,
          }
        : {}),
      durationMs: Math.round(performance.now() - started),
    });
    if (result.kind === "spend_limited") {
      const now = deps.clock.now();
      return spendLimitRefusal(context, now, now + LLM_SPEND_LIMIT_RETRY_MS);
    }
    if (result.kind !== "found")
      return context.json(result, status[result.kind]);
    const actor = context.get("actor").userId;
    return context.json(await answerOf(deps, actor, result.found), 200);
  });
  return routes;
}
