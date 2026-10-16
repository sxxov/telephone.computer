import type { CommitJob } from "@common/contracts/http/internal/commit";
import { planCommit } from "@server/common/memory/commit-plan";
import { uuidv7 } from "@server/common/platform/ids";
import { runTenantBatch } from "@server/common/tenant-db/queries/statements";
import { expect, test } from "bun:test";
import {
  TENANT,
  makeCommitFixture,
  windowOf,
  type CommitFixture,
  type Lease,
} from "../../support/commit-fixture";
import {
  commitRequest,
  extractionKeyOf,
  fakeExtraction,
  windowSources,
} from "../../support/commit-results";

// How a window job's commit finishes its remember request (P3-18): the memory that cites the message, the
// absence of one, and a replay after a crash between the tenant and the control batch.
const window = windowOf(1);
const REQUEST = "request-1";
const REMEMBERED = "m-3";

/** The window's job as the window route enqueues it for a request, claimed, with its request processing. */
async function leasedRemember(fixture: CommitFixture): Promise<Lease> {
  const enqueued = await fixture.jobs.enqueue(
    {
      kind: "window",
      idempotencyKey: `window-remember-${window.digest}`,
      priority: 0,
      payload: {
        tenantId: TENANT,
        ...window,
        uploadLockGeneration: 1,
        rememberRequestId: REQUEST,
        rememberSourceMessageId: REMEMBERED,
      },
    },
    new AbortController().signal,
  );
  if (enqueued.kind !== "enqueued") throw new Error("Job not enqueued");
  const lease = await fixture.claim(enqueued.jobId);
  await fixture.control.run(
    fixture.control.db.insertInto("remember_requests").values({
      id: REQUEST,
      user_id: TENANT,
      chat_key: window.chatKey,
      source_message_id: REMEMBERED,
      status: "processing",
      job_id: enqueued.jobId,
      memory_id: null,
      created_at: fixture.clock.now(),
      finished_at: null,
    }),
  );
  return lease;
}

/** Two memories: the first cites m-1 (context), the second the remembered m-3, or neither when `cited` is false. */
function request(lease: r<Lease>, cited: boolean): r<CommitJob> {
  const base = fakeExtraction(window, windowSources(window), "remember");
  const sources = windowSources(window).filter((source) =>
    cited ? ["m-1", REMEMBERED].includes(source.sourceMessageId) : false,
  );
  const memories = cited
    ? [
        { ...base.memories[0]!, content: "Context fact." },
        { ...base.memories[0]!, content: "Remembered fact." },
      ]
    : [];
  const results = {
    ...base,
    memories,
    citations: cited
      ? [
          { memory: 0, sourceMessageId: "m-1", revision: sources[0]!.revision },
          {
            memory: 1,
            sourceMessageId: REMEMBERED,
            revision: sources[1]!.revision,
          },
        ]
      : [],
    calendar: [],
    replyability: [],
    extractionKey: extractionKeyOf(window),
  };
  return commitRequest(window, lease, results, sources);
}

async function requestRow(fixture: CommitFixture) {
  return fixture.control.db
    .selectFrom("remember_requests")
    .select(["status", "memory_id", "finished_at"])
    .where("id", "=", REQUEST)
    .executeTakeFirstOrThrow();
}

test("a commit finishes the request with the first memory that cites the message, and moves neither the watermark nor replyability", async () => {
  const fixture = await makeCommitFixture();
  try {
    const lease = await leasedRemember(fixture);
    expect(await fixture.commit(lease, request(lease, true))).toEqual({
      kind: "committed",
    });
    const rows = await fixture.tenantRows();
    const remembered = rows.memories!.find(
      (row) => (row as { content: string }).content === "Remembered fact.",
    ) as { id: string };
    expect(await requestRow(fixture)).toEqual({
      status: "done",
      memory_id: remembered.id,
      finished_at: fixture.clock.now(),
    });
    expect(
      await fixture.control.db
        .selectFrom("chat_progress")
        .selectAll()
        .execute(),
    ).toEqual([]);
    // Only the cited messages are stored as sources.
    expect(rows.source_messages).toHaveLength(2);
    expect((await fixture.job(lease.jobId)).state).toBe("succeeded");
  } finally {
    await fixture.cleanup();
  }
});

test("a commit with no memory citing the message ends the request as nothing to remember", async () => {
  const fixture = await makeCommitFixture();
  try {
    const lease = await leasedRemember(fixture);
    expect(await fixture.commit(lease, request(lease, false))).toEqual({
      kind: "committed",
    });
    expect(await requestRow(fixture)).toEqual({
      status: "nothing_to_remember",
      memory_id: null,
      finished_at: fixture.clock.now(),
    });
    expect((await fixture.tenantRows()).source_messages).toEqual([]);
  } finally {
    await fixture.cleanup();
  }
});

test("a replay after the tenant batch alone finds the memory in the tenant and finishes the request once", async () => {
  const fixture = await makeCommitFixture();
  try {
    const lease = await leasedRemember(fixture);
    const body = request(lease, true);
    // The crash between the batches: the tenant batch ran, the control batch never did.
    const plan = planCommit({
      chatKey: window.chatKey,
      results: body,
      now: fixture.clock.now(),
      newId: uuidv7,
    });
    await fixture.tenant.write((_db, client) =>
      runTenantBatch(client, plan.statements),
    );
    expect((await requestRow(fixture)).status).toBe("processing");
    expect(await fixture.commit(lease, body)).toEqual({
      kind: "already_committed",
    });
    const rows = await fixture.tenantRows();
    const remembered = rows.memories!.find(
      (row) => (row as { content: string }).content === "Remembered fact.",
    ) as { id: string };
    expect(await requestRow(fixture)).toMatchObject({
      status: "done",
      memory_id: remembered.id,
    });
    expect((await fixture.job(lease.jobId)).state).toBe("succeeded");
  } finally {
    await fixture.cleanup();
  }
});

test("a replay whose memories do not cite the message ends the request as nothing to remember", async () => {
  const fixture = await makeCommitFixture();
  try {
    const lease = await leasedRemember(fixture);
    const body = request(lease, false);
    const plan = planCommit({
      chatKey: window.chatKey,
      results: body,
      now: fixture.clock.now(),
      newId: uuidv7,
    });
    await fixture.tenant.write((_db, client) =>
      runTenantBatch(client, plan.statements),
    );
    expect(await fixture.commit(lease, body)).toEqual({
      kind: "already_committed",
    });
    expect(await requestRow(fixture)).toMatchObject({
      status: "nothing_to_remember",
      memory_id: null,
    });
  } finally {
    await fixture.cleanup();
  }
});
