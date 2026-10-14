import type { SourceDeletePayload } from "@server/common/jobs/kinds";
import { createSourceDeleteHandler } from "@server/api/jobs/source-delete";
import { createLogger } from "@server/common/platform/logger";
import type { CommitOutcome } from "@server/api/commit/apply";
import {
  CHAT,
  TENANT,
  type CommitFixture,
  type Lease,
  type windowOf,
} from "./commit-fixture";
import {
  FAKE_MODEL,
  FAKE_PROMPT,
  commitRequest,
  extractionKeyOf,
  windowSources,
  type FakeResults,
} from "./commit-results";

// Source edits and deletes against `makeCommitFixture`: commits that cite chosen
// messages, edit jobs' commits, and source_delete jobs run as the control runner runs them.

type Window = ReturnType<typeof windowOf>;
type Source = ReturnType<typeof windowSources>[number];
type Delete = Omit<SourceDeletePayload, "tenantId" | "chatKey">;
const signal = new AbortController().signal;

/** `window`'s sources with `changes` applied by message id (a revision, a sent time). */
export function sourcesWith(
  window: r<Window>,
  changes: r<Record<string, Partial<Pick<Source, "revision" | "sentAt">>>>,
): Source[] {
  return windowSources(window).map((source) => ({
    ...source,
    ...changes[source.sourceMessageId],
  }));
}

/** Results whose memory `i` cites the messages `cites[i]`, at the revisions `sources` lists. */
export function citingResults(
  window: r<Window>,
  sources: readonly r<Source>[],
  cites: readonly (readonly string[])[],
): FakeResults {
  const listed = new Map(
    sources.map((source) => [source.sourceMessageId, source]),
  );
  const memories = cites.map((ids, index) => ({
    content: `Memory ${index} of window ${window.digest.slice(0, 8)}`,
    sourceStartAt: listed.get(ids[0]!)!.sentAt,
    sourceEndAt: "2027-01-01T00:00:00.000Z",
  }));
  return {
    extractionKey: extractionKeyOf(window),
    modelRev: FAKE_MODEL,
    promptRev: FAKE_PROMPT,
    memories,
    citations: cites.flatMap((ids, memory) =>
      ids.map((id) => ({
        memory,
        sourceMessageId: id,
        revision: listed.get(id)!.revision,
      })),
    ),
    supersessions: [],
    invalidations: [],
    calendar: [],
    replyability: [],
    suggestions: [],
    usage: [],
  };
}

/** As the worker does: a commit that wrote nothing because a source changed fails its job for good. */
async function settleRefused(
  fixture: CommitFixture,
  lease: r<Lease>,
  outcome: r<CommitOutcome>,
) {
  if (outcome.kind !== "source_changed" && outcome.kind !== "source_rejected")
    return;
  await fixture.jobs.fail(
    {
      jobId: lease.jobId,
      owner: lease.machineId,
      leaseGeneration: lease.leaseGeneration,
      retryable: false,
      errorCode: "code" in outcome ? outcome.code : outcome.kind,
    },
    signal,
  );
}

/** Commits a window job for `window` listing `sources`, its memories citing `cites`. */
export async function commitCiting(
  fixture: CommitFixture,
  window: r<Window>,
  sources: readonly r<Source>[],
  cites: readonly (readonly string[])[],
) {
  const lease = await fixture.leasedWindow(window);
  const outcome = await fixture.commit(
    lease,
    commitRequest(
      window,
      lease,
      citingResults(window, sources, cites),
      sources,
    ),
  );
  await settleRefused(fixture, lease, outcome);
  return outcome;
}

type Edit = {
  sourceMessageId: string;
  revision: string;
  /** The revision's order; 1 when a test edits a message once. */
  revisionOrder?: number;
  digest: string;
  sentAt?: string;
  cites?: readonly (readonly string[])[];
};

/**
 * Claims an edit's `source_change` job for `window` streamed again as
 * `digest`, then commits it listing the message at `revision`.
 */
export async function commitEditJob(
  fixture: CommitFixture,
  window: r<Window>,
  jobId: string,
  edit: r<Edit>,
) {
  const edited = { ...window, digest: edit.digest };
  const lease = await fixture.claim(jobId);
  const sources = sourcesWith(window, {
    [edit.sourceMessageId]: {
      revision: edit.revision,
      ...(edit.sentAt === undefined ? {} : { sentAt: edit.sentAt }),
    },
  });
  const results = citingResults(edited, sources, edit.cites ?? []);
  const outcome = await fixture.commit(
    lease,
    commitRequest(edited, lease, results, sources),
  );
  await settleRefused(fixture, lease, outcome);
  return { jobId, outcome };
}

/** Enqueues an edit's `source_change` job directly (no report) and commits it with `commitEditJob`. */
export async function commitEdit(
  fixture: CommitFixture,
  window: r<Window>,
  edit: r<Edit>,
) {
  const enqueued = await fixture.jobs.enqueue(
    {
      kind: "source_change",
      idempotencyKey: `edit-${edit.digest}`,
      priority: 0,
      payload: {
        tenantId: TENANT,
        sourceMessageId: edit.sourceMessageId,
        revision: edit.revision,
        revisionOrder: edit.revisionOrder ?? 1,
        ...window,
        digest: edit.digest,
        uploadLockGeneration: 1,
      },
    },
    signal,
  );
  if (enqueued.kind !== "enqueued") throw new Error("Edit not enqueued");
  return commitEditJob(fixture, window, enqueued.jobId, edit);
}

/** Enqueues one `source_delete` job, claims it and runs its handler, then settles it as the runner does. */
export async function runDelete(fixture: CommitFixture, change: r<Delete>) {
  const enqueued = await fixture.jobs.enqueue(
    {
      kind: "source_delete",
      idempotencyKey: `delete-${change.digest}`,
      priority: 0,
      payload: { tenantId: TENANT, chatKey: CHAT, ...change },
    },
    signal,
  );
  if (enqueued.kind !== "enqueued") throw new Error("Delete not enqueued");
  const job = await fixture.jobs.claim(
    { kinds: ["source_delete"], owner: "runner-1", leaseMs: 60_000 },
    signal,
  );
  if (job === null) throw new Error("source_delete was not queued");
  const handler = createSourceDeleteHandler(
    {
      pool: fixture.deps.pool,
      jobs: fixture.jobs,
      clock: fixture.clock,
      logger: createLogger({ service: "test", strict: true, sink: () => {} }),
      applyOutboxPriority: 0,
      schemaWait: fixture.deps.schemaWait,
    },
    fixture.control,
  );
  const result = await handler(job, signal);
  const lease = {
    jobId: job.id,
    owner: "runner-1",
    leaseGeneration: job.lease_generation,
  };
  if (result.kind === "failed")
    await fixture.jobs.fail(
      { ...lease, retryable: false, errorCode: result.errorCode },
      signal,
    );
  else if (result.kind === "complete")
    await fixture.jobs.complete(
      {
        ...lease,
        resultSummary: result.resultSummary,
        effects: result.effects ?? [],
      },
      signal,
    );
  else if (result.kind === "requeue")
    await fixture.jobs.release(
      { ...lease, retryAfterMs: result.retryAfterMs },
      signal,
    );
  return { result, job, handler };
}

/** The message's stored revisions, oldest row first. */
export async function storedRevisions(
  fixture: CommitFixture,
  sourceMessageId: string,
) {
  const rows = (await fixture.tenantRows()).source_messages as {
    source_message_id: string;
    revision: string;
    status: string;
    sent_at: string;
  }[];
  return rows
    .filter((row) => row.source_message_id === sourceMessageId)
    .map(({ revision, status, sent_at }) => ({ revision, status, sent_at }));
}
