import { createApplyOutboxHandler } from "@server/api/jobs/apply-outbox";
import { createLogger } from "@server/common/platform/logger";
import { expect, test } from "bun:test";
import {
  CHAT,
  TENANT,
  makeCommitFixture,
  windowOf,
  type CommitFixture,
  type Lease,
} from "../../support/commit-fixture";
import {
  commitRequest,
  fakeExtraction,
  windowSources,
  type FakeResults,
} from "../../support/commit-results";

const first = windowOf(1);
const second = windowOf(5);

function resultsFor(window: r<ReturnType<typeof windowOf>>, variant: string) {
  return fakeExtraction(window, windowSources(window), variant);
}

function suggestion(accessEpoch: number, memoryId: string) {
  return {
    sourceMessageId: "m-6",
    groupId: "group-1",
    modelRev: "fake-model",
    promptRev: "fake-prompt",
    accessEpoch,
    options: [{ text: "See you there" }, { text: "Sounds good" }],
    coverage: { owners: 1, ownersSearched: 1, timedOut: 0, truncated: false },
    dependencies: [{ ownerTenantId: TENANT, chatKey: CHAT, memoryId }],
  };
}

/** Commits the first window and returns its memory ids. */
async function committedMemories(fixture: CommitFixture) {
  const lease = await fixture.leasedWindow(first);
  const body = commitRequest(first, lease, resultsFor(first, "one"));
  expect(await fixture.commit(lease, body)).toEqual({ kind: "committed" });
  return (await fixture.tenantRows()).memories!.map(
    (row) => (row as { id: string }).id,
  );
}

async function commitSecond(
  fixture: CommitFixture,
  extra: r<Partial<FakeResults>>,
) {
  const lease = await fixture.leasedWindow(second);
  const body = commitRequest(second, lease, {
    ...resultsFor(second, "two"),
    ...extra,
  });
  return { lease, outcome: await fixture.commit(lease, body) };
}

async function cachedSuggestions(fixture: CommitFixture) {
  return {
    rows: await fixture.control.db
      .selectFrom("suggestion_cache")
      .select(["group_id", "options", "generation"])
      .execute(),
    dependencies: await fixture.control.db
      .selectFrom("suggestion_dependencies")
      .select(["owner_tenant_id", "chat_key", "memory_id"])
      .execute(),
  };
}

async function runApplyOutbox(fixture: CommitFixture) {
  const signal = new AbortController().signal;
  const job = await fixture.jobs.claim(
    { kinds: ["apply_outbox"], owner: "runner-1", leaseMs: 60_000 },
    signal,
  );
  if (job === null) throw new Error("apply_outbox was not queued");
  const handler = createApplyOutboxHandler(
    {
      pool: fixture.deps.pool,
      jobs: fixture.jobs,
      clock: fixture.clock,
      logger: createLogger({ service: "test", strict: true, sink: () => {} }),
      batchSize: 500,
      priority: 0,
      schemaWait: fixture.deps.schemaWait,
    },
    fixture.control,
  );
  const result = await handler(job, signal);
  if (result.kind !== "complete") throw new Error("apply_outbox failed");
  await fixture.jobs.complete(
    {
      jobId: job.id,
      owner: "runner-1",
      leaseGeneration: job.lease_generation,
      resultSummary: result.resultSummary,
      effects: result.effects ?? [],
    },
    signal,
  );
  return job.id;
}

test("a supersession leaves an outbox row that apply_outbox applies to the caches, then clears the mark", async () => {
  const fixture = await makeCommitFixture();
  try {
    const [old] = await committedMemories(fixture);
    const { outcome } = await commitSecond(fixture, {
      supersessions: [{ memory: 0, supersedesMemoryId: old! }],
      suggestions: [suggestion(0, old!)],
    });
    expect(outcome).toEqual({ kind: "committed" });
    const rows = await fixture.tenantRows();
    expect(rows.memory_supersessions).toHaveLength(1);
    expect(rows.memory_active).not.toContainEqual({ memory_id: old });
    expect(rows.outbox).toMatchObject([
      { kind: "memory_superseded", memory_id: old, chat_key: CHAT },
    ]);
    expect(
      await fixture.control.db
        .selectFrom("tenant_outbox_pending")
        .select(["tenant_id", "pending_seq"])
        .execute(),
      // Marked before the tenant batch and again in the control batch that enqueues apply_outbox.
    ).toEqual([{ tenant_id: TENANT, pending_seq: 2 }]);
    expect((await cachedSuggestions(fixture)).rows).toHaveLength(1);
    const applied = await runApplyOutbox(fixture);
    expect((await fixture.tenantRows()).outbox).toEqual([]);
    expect(await cachedSuggestions(fixture)).toEqual({
      rows: [],
      dependencies: [],
    });
    expect(
      await fixture.control.db
        .selectFrom("invalidated_memories")
        .select(["owner_tenant_id", "memory_id"])
        .execute(),
    ).toEqual([{ owner_tenant_id: TENANT, memory_id: old! }]);
    expect(
      await fixture.control.db
        .selectFrom("tenant_outbox_pending")
        .selectAll()
        .execute(),
    ).toEqual([]);
    expect(await fixture.job(applied)).toMatchObject({ state: "succeeded" });
  } finally {
    await fixture.cleanup();
  }
});

test("a replyable flag survives a later window that finds the message not replyable (C47)", async () => {
  const fixture = await makeCommitFixture();
  const flags = () =>
    fixture.control.db
      .selectFrom("replyable_targets")
      .select(["source_message_id", "sent_at", "classified_at"])
      .orderBy("source_message_id")
      .execute();
  try {
    await committedMemories(fixture);
    const flagged = await flags();
    expect(flagged.map((row) => row.source_message_id)).toEqual(["m-2", "m-4"]);
    // A later window over messages 2 to 5 classifies all of them as not replyable.
    const overlap = windowOf(2);
    fixture.clock.advance(1000);
    const lease = await fixture.leasedWindow(overlap);
    const body = commitRequest(overlap, lease, {
      ...resultsFor(overlap, "again"),
      replyability: [],
    });
    expect(await fixture.commit(lease, body)).toEqual({ kind: "committed" });
    expect(await flags()).toEqual(flagged);
  } finally {
    await fixture.cleanup();
  }
});

test("options are cached only under the group's current epoch, with their dependencies", async () => {
  const fixture = await makeCommitFixture();
  try {
    const [memory] = await committedMemories(fixture);
    const { lease, outcome } = await commitSecond(fixture, {
      suggestions: [suggestion(0, memory!)],
    });
    expect(outcome).toEqual({ kind: "committed" });
    expect(await cachedSuggestions(fixture)).toEqual({
      rows: [
        {
          group_id: "group-1",
          options: JSON.stringify([
            { text: "See you there" },
            { text: "Sounds good" },
          ]),
          generation: lease.jobId,
        },
      ],
      dependencies: [
        { owner_tenant_id: TENANT, chat_key: CHAT, memory_id: memory! },
      ],
    });
    await fixture.control.run(
      fixture.control.db.deleteFrom("suggestion_cache"),
    );
    const third = windowOf(5, 3);
    const stale: Lease = await fixture.leasedWindow(third);
    const body = commitRequest(third, stale, {
      ...resultsFor(third, "three"),
      suggestions: [suggestion(1, memory!)],
    });
    expect(await fixture.commit(stale, body)).toEqual({ kind: "committed" });
    expect((await cachedSuggestions(fixture)).rows).toEqual([]);
  } finally {
    await fixture.cleanup();
  }
});

test("a history job checkpoints per window and keeps one usage row per attempt and task", async () => {
  const fixture = await makeCommitFixture();
  try {
    await fixture.historyRun("run-1", [first, second]);
    const enqueued = await fixture.jobs.enqueue(
      {
        kind: "history",
        idempotencyKey: "history-1",
        priority: 1,
        payload: {
          tenantId: TENANT,
          chatKey: CHAT,
          historyRunId: "run-1",
          fromWindow: 0,
          throughWindow: 1,
          uploadLockGeneration: 1,
        },
      },
      new AbortController().signal,
    );
    if (enqueued.kind !== "enqueued") throw new Error("History not enqueued");
    const lease = await fixture.claim(enqueued.jobId);
    const progress = {
      windowsTotal: 2,
      windowsCommitted: 1,
      messagesProcessed: 4,
      lastWindowRef: "0",
    };
    const one = resultsFor(first, "one");
    expect(
      await fixture.commit(
        lease,
        commitRequest(first, lease, { ...one, progress }),
      ),
    ).toEqual({ kind: "committed" });
    expect(await fixture.job(lease.jobId)).toMatchObject({
      state: "leased",
      progress: JSON.stringify(progress),
    });
    const two = resultsFor(second, "two");
    const total = {
      ...two.usage[0]!,
      inputTokens: one.usage[0]!.inputTokens + two.usage[0]!.inputTokens,
    };
    expect(
      await fixture.commit(
        lease,
        commitRequest(second, lease, { ...two, usage: [total] }),
      ),
    ).toEqual({ kind: "committed" });
    expect(await fixture.job(lease.jobId)).toMatchObject({
      state: "succeeded",
    });
    // Both windows count once for the run, which is then done.
    expect(
      await fixture.control.db
        .selectFrom("history_runs")
        .select(["state", "windows_committed", "processed_messages"])
        .executeTakeFirstOrThrow(),
    ).toEqual({ state: "done", windows_committed: 2, processed_messages: 8 });
    expect(
      await fixture.control.db
        .selectFrom("usage_ledger")
        .select(["attempt", "task", "input_tokens"])
        .execute(),
    ).toEqual([
      { attempt: 1, task: "extract_window", input_tokens: total.inputTokens },
    ]);
  } finally {
    await fixture.cleanup();
  }
});

test("a source edit invalidates only the memories citing the revision it replaces", async () => {
  const fixture = await makeCommitFixture();
  try {
    const memories = await committedMemories(fixture);
    // The edit's window: the first window streamed again with message m-1 at revision r-2.
    const edited = { ...first, digest: "e".repeat(64) };
    const enqueued = await fixture.jobs.enqueue(
      {
        kind: "source_change",
        idempotencyKey: "edit-1",
        priority: 1,
        payload: {
          tenantId: TENANT,
          sourceMessageId: "m-1",
          revision: "r-2",
          revisionOrder: 1,
          ...edited,
          uploadLockGeneration: 1,
        },
      },
      new AbortController().signal,
    );
    if (enqueued.kind !== "enqueued") throw new Error("Edit not enqueued");
    const lease = await fixture.claim(enqueued.jobId);
    const sources = windowSources(first).map((source) =>
      source.sourceMessageId === "m-1"
        ? { ...source, revision: "r-2" }
        : source,
    );
    const body = commitRequest(
      edited,
      lease,
      {
        ...resultsFor(edited, "edit"),
        memories: [],
        citations: [],
        calendar: [],
      },
      sources,
    );
    expect(await fixture.commit(lease, body)).toEqual({ kind: "committed" });
    const rows = await fixture.tenantRows();
    // Computed in SQL from memory_citations: the worker sent no invalidations.
    expect(rows.memory_invalidations).toMatchObject([
      { memory_id: memories[0], reason: "source_edited" },
    ]);
    expect(rows.memory_active).toEqual(
      memories.slice(1).map((memory_id) => ({ memory_id })),
    );
    expect(rows.outbox).toMatchObject([
      { kind: "memory_invalidated", memory_id: memories[0] },
    ]);
    expect(
      rows.source_messages!.flatMap((row) => {
        const source = row as { source_message_id: string };
        return source.source_message_id === "m-1" ? [row] : [];
      }),
    ).toMatchObject([
      { revision: "original", status: "edited" },
      { revision: "r-2", status: "present" },
    ]);
  } finally {
    await fixture.cleanup();
  }
});
