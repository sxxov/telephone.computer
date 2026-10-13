import {
  GroupSearchRequest,
  type GroupSearchResult,
} from "@common/contracts/http/internal/group-search";
import type { Job } from "@server/common/control-db/queries/jobs";
import {
  searchGroupMemories,
  type GroupSearchResult as SearchResult,
} from "@server/common/memory/search-group";
import { decodeVector, usableVector } from "@server/common/memory/vectors";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import {
  leaseRef,
  workerBody,
  type InternalJobDeps,
  type WorkerEnvironment,
} from "./common";

const status = {
  found: 200,
  access_changed: 409,
  lost: 409,
  not_authorized: 403,
  invalid_request: 400,
} satisfies Record<
  GroupSearchResult["kind"] | "invalid_request",
  ContentfulStatusCode
>;

/** The group the job is funded by and the member it runs for, or null when it has no such pair. */
function groupActor(job: r<Job>) {
  const { group_id: groupId, tenant_id: actor } = job;
  return groupId !== null && actor !== null ? { groupId, actor } : null;
}

function answer(found: r<Extract<SearchResult, { kind: "found" }>>) {
  return {
    kind: "found",
    accessEpoch: found.accessEpoch,
    memories: found.hits.map((hit) => ({
      id: hit.id,
      ownerTenantId: hit.ownerTenantId,
      chatKey: hit.chatKey,
      text: hit.content,
      speakerRef: hit.speakerRef,
      subjectRef: hit.subjectRef,
      sourceStartAt: hit.sourceStartAt,
      sourceEndAt: hit.sourceEndAt,
      score: hit.score,
      citations: hit.citations.map((citation) => ({ ...citation })),
      calendar: hit.calendar.map((entry) => ({ ...entry })),
    })),
    coverage: { ...found.coverage },
  } satisfies GroupSearchResult;
}

/**
 * `POST /internal/v2/jobs/{id}/group-search` (target §4.2): under the job's
 * lease, the memories of the job's funding group nearest the query embedding,
 * searched for the job's tenant as the member, with coverage and the access
 * epoch they were authorized under. Slow or failed owners are reported in
 * coverage; a change of access during the search answers `access_changed`.
 */
export function groupSearchHandler(deps: r<InternalJobDeps>) {
  return async (context: Context<WorkerEnvironment>) => {
    const started = performance.now();
    const body = await workerBody(context, GroupSearchRequest);
    if (body instanceof Response) return body;
    const signal = context.req.raw.signal;
    const job = await deps.jobs.lease(
      leaseRef(context, body.leaseGeneration),
      signal,
    );
    if (job === null) return context.json({ kind: "lost" }, status.lost);
    const scope = groupActor(job);
    if (scope === null)
      return context.json({ kind: "not_authorized" }, status.not_authorized);
    const vector = decodeVector(body.vector.values);
    // A worker on another embedding model (an old image mid-deploy) would compare unlike vectors.
    if (
      body.vector.model !== deps.embedding.model ||
      body.vector.dims !== deps.embedding.dims ||
      !usableVector(vector, deps.embedding.dims)
    )
      return context.json({ kind: "invalid_request" }, status.invalid_request);
    const { groupSearch } = deps;
    const result = await searchGroupMemories(
      {
        eligibility: groupSearch.eligibility,
        pool: deps.pool,
        logger: deps.logger,
        policy: groupSearch.policy,
      },
      {
        ...scope,
        query: { vector, model: deps.embedding.model },
        k: groupSearch.k,
        deadline: AbortSignal.any([
          signal,
          AbortSignal.timeout(groupSearch.deadlineMs),
        ]),
      },
    );
    const complete =
      result.kind === "found" &&
      result.coverage.ownersSearched === result.coverage.owners &&
      !result.coverage.truncated;
    deps.logger.info("memory.group_searched", {
      requestId: context.get("requestId"),
      jobId: job.id,
      groupId: scope.groupId,
      kind: result.kind,
      ...(result.kind === "found"
        ? {
            count: result.hits.length,
            state: complete ? "complete" : "partial",
          }
        : {}),
      durationMs: Math.round(performance.now() - started),
    });
    if (result.kind !== "found")
      return context.json({ kind: result.kind }, status[result.kind]);
    return context.json(answer(result), status.found);
  };
}
