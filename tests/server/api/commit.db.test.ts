import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import { planCommit } from "@server/common/memory/commit-plan";
import { decodeVector, encodeVector } from "@server/common/memory/vectors";
import { uuidv7 } from "@server/common/platform/ids";
import { bumpFence } from "@server/common/tenant-db/queries/fences";
import { isReceiptConflict } from "@server/common/tenant-db/queries/receipts";
import { runTenantBatch } from "@server/common/tenant-db/queries/statements";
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
} from "../../support/commit-results";

const window = windowOf(1);
const results = (variant: string) =>
  fakeExtraction(window, windowSources(window), variant);
const request = (lease: r<Lease>, variant: string) =>
  commitRequest(window, lease, results(variant));

async function controlRows(fixture: CommitFixture) {
  const db = fixture.control.db;
  return {
    targets: await db
      .selectFrom("replyable_targets")
      .select(["source_message_id", "network", "canonical_chat_id"])
      .orderBy("source_message_id")
      .execute(),
    progress: await db
      .selectFrom("chat_progress")
      .select(["tenant_id", "chat_key", "processed_through_seq"])
      .execute(),
    usage: await db
      .selectFrom("usage_ledger")
      .select(["job_id", "attempt", "task", "input_tokens", "usage_known"])
      .orderBy("attempt")
      .execute(),
  };
}

/** The crash between the batches: the tenant batch ran, the control batch never did. */
async function applyTenantBatchOnly(fixture: CommitFixture, lease: r<Lease>) {
  const plan = planCommit({
    chatKey: CHAT,
    results: request(lease, "first"),
    now: fixture.clock.now(),
    newId: uuidv7,
  });
  await fixture.tenant.write((_db, client) =>
    runTenantBatch(client, plan.statements),
  );
}

test("a commit writes its results under the fence and ends the job", async () => {
  const fixture = await makeCommitFixture();
  try {
    const lease = await fixture.leasedWindow(window);
    expect(lease.fenceGeneration).toBe(1);
    const body = request(lease, "only");
    expect(await fixture.commit(lease, body)).toEqual({ kind: "committed" });
    const rows = await fixture.tenantRows();
    expect(rows.processing_receipts).toEqual([
      {
        extraction_key: body.extractionKey,
        result_digest: body.resultDigest,
        committed_at: fixture.clock.now(),
      },
    ]);
    expect(rows.source_messages).toHaveLength(4);
    expect(rows.memories).toHaveLength(body.memories.length);
    expect(rows.memory_active).toHaveLength(body.memories.length);
    // Each new memory is indexed in its own commit, with the vector the worker sent.
    expect(rows.memory_vectors).toEqual(
      (rows.memories as { id: string }[]).map((memory, index) => ({
        memory_id: memory.id,
        model: "text-embedding-3-small",
        dims: EMBEDDING_DIMS,
        embedding: decodeVector(body.embeddings!.vectors[index]!).buffer,
      })),
    );
    expect(rows.memory_vectors_ann_shadow).toHaveLength(body.memories.length);
    expect(rows.memory_citations).toHaveLength(body.citations.length);
    expect(rows.calendar_entries).toHaveLength(1);
    expect(rows.commit_guard).toEqual([]);
    expect(await fixture.job(lease.jobId)).toMatchObject({
      state: "succeeded",
      result_summary: JSON.stringify({
        processedCount: 4,
        committedCount: body.memories.length,
      }),
    });
    expect(await controlRows(fixture)).toEqual({
      targets: ["m-2", "m-4"].map((id) => ({
        source_message_id: id,
        network: "whatsapp",
        canonical_chat_id: CHAT,
      })),
      progress: [
        { tenant_id: TENANT, chat_key: CHAT, processed_through_seq: 4 },
      ],
      usage: [
        {
          job_id: lease.jobId,
          attempt: 1,
          task: "extract_window",
          input_tokens: body.usage[0]!.inputTokens,
          usage_known: 1,
        },
      ],
    });
  } finally {
    await fixture.cleanup();
  }
});

test("a stale-fence batch rolls back entirely, the memories' vectors and index rows included", async () => {
  const fixture = await makeCommitFixture();
  try {
    const lease = await fixture.leasedWindow(window);
    // A newer claim of the chat moved its fence on.
    await fixture.tenant.write((_db, client) => bumpFence(client, CHAT));
    expect(await fixture.commit(lease, request(lease, "stale"))).toEqual({
      kind: "stale_fence",
    });
    const rows = await fixture.tenantRows();
    for (const table of Object.keys(rows)) expect(rows[table]).toEqual([]);
    expect(await fixture.job(lease.jobId)).toMatchObject({ state: "leased" });
    expect(await controlRows(fixture)).toEqual({
      targets: [],
      progress: [],
      usage: [],
    });
  } finally {
    await fixture.cleanup();
  }
});

test.each(["same", "different"] as const)(
  "a replay with the %s digest returns already_committed and changes no tenant row",
  async (digest) => {
    const fixture = await makeCommitFixture();
    try {
      const lease = await fixture.leasedWindow(window);
      await applyTenantBatchOnly(fixture, lease);
      const before = await fixture.tenantRows();
      fixture.clock.advance(5000);
      const replay = request(lease, digest === "same" ? "first" : "retried");
      expect(replay.resultDigest === request(lease, "first").resultDigest).toBe(
        digest === "same",
      );
      expect(await fixture.commit(lease, replay)).toEqual({
        kind: "already_committed",
      });
      expect(await fixture.tenantRows()).toEqual(before);
      expect(await fixture.job(lease.jobId)).toMatchObject({
        state: "succeeded",
        result_summary: JSON.stringify({ processedCount: 4 }),
      });
    } finally {
      await fixture.cleanup();
    }
  },
);

test("a replay on the next attempt repairs a tenant batch whose control batch never ran", async () => {
  const fixture = await makeCommitFixture();
  try {
    const first = await fixture.leasedWindow(window);
    await applyTenantBatchOnly(fixture, first);
    const before = await fixture.tenantRows();
    // The API died between the batches; the lease lapses and the job is retried.
    fixture.clock.advance(700_000);
    expect(
      (
        await fixture.jobs.reap(
          fixture.clock.now(),
          new AbortController().signal,
        )
      ).requeued,
    ).toBe(1);
    const second = await fixture.claim(first.jobId);
    expect(second.fenceGeneration).toBe(2);
    // The first worker's late commit is refused by its lease and its fence.
    expect(await fixture.commit(first, request(first, "late"))).toEqual({
      kind: "lost",
    });
    const retried = request(second, "retried");
    expect(await fixture.commit(second, retried)).toEqual({
      kind: "already_committed",
    });
    expect(await fixture.tenantRows()).toEqual(before);
    expect(await fixture.job(first.jobId)).toMatchObject({
      state: "succeeded",
      attempt: 2,
    });
    const control = await controlRows(fixture);
    expect(control.targets.map((target) => target.source_message_id)).toEqual([
      "m-2",
      "m-4",
    ]);
    expect(control.progress).toEqual([
      { tenant_id: TENANT, chat_key: CHAT, processed_through_seq: 4 },
    ]);
    // Only the attempt that ended the job records usage here; the first never reached the ledger.
    expect(control.usage).toEqual([
      {
        job_id: first.jobId,
        attempt: 2,
        task: "extract_window",
        input_tokens: retried.usage[0]!.inputTokens,
        usage_known: 1,
      },
    ]);
  } finally {
    await fixture.cleanup();
  }
});

test("a lost lease is refused before any write", async () => {
  const fixture = await makeCommitFixture();
  try {
    const lease = await fixture.leasedWindow(window);
    fixture.clock.advance(700_000);
    expect(await fixture.commit(lease, request(lease, "late"))).toEqual({
      kind: "lost",
    });
    const rows = await fixture.tenantRows();
    for (const table of Object.keys(rows)) expect(rows[table]).toEqual([]);
  } finally {
    await fixture.cleanup();
  }
});

test("two batches for one extraction key: the receipt keeps the first and the second changes nothing", async () => {
  const fixture = await makeCommitFixture();
  try {
    const lease = await fixture.leasedWindow(window);
    await applyTenantBatchOnly(fixture, lease);
    const before = await fixture.tenantRows();
    const second = planCommit({
      chatKey: CHAT,
      results: request(lease, "racing"),
      now: fixture.clock.now(),
      newId: uuidv7,
    });
    const error = await fixture.tenant
      .write((_db, client) => runTenantBatch(client, second.statements))
      .then(
        () => undefined,
        (failure: unknown) => failure,
      );
    expect(isReceiptConflict(error)).toBe(true);
    expect(await fixture.tenantRows()).toEqual(before);
  } finally {
    await fixture.cleanup();
  }
});

test("a commit for another window, or whose digest does not cover it, is refused", async () => {
  const fixture = await makeCommitFixture();
  try {
    const lease = await fixture.leasedWindow(window);
    const body = request(lease, "valid");
    const other = windowOf(5);
    for (const invalid of [
      { ...body, resultDigest: "0".repeat(64) },
      commitRequest(
        other,
        lease,
        fakeExtraction(other, windowSources(other), "x"),
      ),
      { ...body, progress: { processedCount: 1 } },
    ])
      expect(await fixture.commit(lease, invalid)).toEqual({
        kind: "invalid_request",
      });
    const rows = await fixture.tenantRows();
    for (const table of Object.keys(rows)) expect(rows[table]).toEqual([]);
    expect(await fixture.job(lease.jobId)).toMatchObject({ state: "leased" });
  } finally {
    await fixture.cleanup();
  }
});

test("a commit whose vectors are not the API's model and width, or not usable, is refused before any write", async () => {
  const fixture = await makeCommitFixture();
  try {
    const lease = await fixture.leasedWindow(window);
    const body = request(lease, "vectors");
    const embeddings = body.embeddings!;
    const zero = encodeVector(new Float32Array(EMBEDDING_DIMS));
    const nan = encodeVector(
      Float32Array.from({ length: EMBEDDING_DIMS }, () => Number.NaN),
    );
    for (const invalid of [
      { ...embeddings, model: "text-embedding-3-large" },
      {
        model: embeddings.model,
        dims: 8,
        vectors: embeddings.vectors.map(() =>
          encodeVector(new Float32Array(8).fill(1)),
        ),
      },
      { ...embeddings, vectors: embeddings.vectors.map(() => zero) },
      { ...embeddings, vectors: embeddings.vectors.map(() => nan) },
    ])
      expect(
        await fixture.commit(
          lease,
          commitRequest(window, lease, {
            ...results("vectors"),
            embeddings: invalid,
          }),
        ),
      ).toEqual({ kind: "invalid_request" });
    const rows = await fixture.tenantRows();
    expect(rows.memories).toEqual([]);
    expect(rows.memory_vectors).toEqual([]);
    expect(await fixture.job(lease.jobId)).toMatchObject({ state: "leased" });
  } finally {
    await fixture.cleanup();
  }
});
