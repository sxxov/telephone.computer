import { expect, test } from "bun:test";
import {
  CHAT,
  TENANT,
  makeCommitFixture,
  windowOf,
  type CommitFixture,
} from "../../support/commit-fixture";
import { windowSources } from "../../support/commit-results";
import {
  commitCiting,
  commitEdit,
  runDelete,
  sourcesWith,
  storedRevisions,
} from "../../support/source-change-fixture";

const first = windowOf(1);
const digestOf = (letter: string) => letter.repeat(64);

type Row = Record<string, unknown>;

/** Commits the first window: memory 0 cites m-1 and m-2, memory 1 cites m-2, memory 2 cites m-3. */
async function threeMemories(fixture: CommitFixture) {
  expect(
    await commitCiting(fixture, first, windowSources(first), [
      ["m-1", "m-2"],
      ["m-2"],
      ["m-3"],
    ]),
  ).toEqual({ kind: "committed" });
  return (await fixture.tenantRows()).memories!.map(
    (row) => (row as { id: string }).id,
  );
}

function invalidations(rows: r<Record<string, unknown[]>>) {
  return (rows.memory_invalidations as readonly r<Row>[]).map((row) => ({
    memory_id: row.memory_id,
    reason: row.reason,
  }));
}

async function jobState(fixture: CommitFixture, jobId: string) {
  const job = await fixture.control.db
    .selectFrom("jobs")
    .select(["state", "error_code", "result_summary"])
    .where("id", "=", jobId)
    .executeTakeFirstOrThrow();
  return { ...job, result_summary: JSON.parse(job.result_summary) as unknown };
}

test("a delete invalidates only the memories citing the deleted message, with outbox rows (C06, C33)", async () => {
  const fixture = await makeCommitFixture();
  try {
    const [both, second, third] = await threeMemories(fixture);
    const before = await fixture.tenantRows();
    const { result, job } = await runDelete(fixture, {
      sourceMessageId: "m-1",
      change: "delete_message",
      revision: "original",
      digest: digestOf("d"),
    });
    expect(result.kind).toBe("complete");
    expect(await jobState(fixture, job.id)).toEqual({
      state: "succeeded",
      error_code: null,
      result_summary: { tenantId: TENANT, invalidatedCount: 1 },
    });
    const rows = await fixture.tenantRows();
    // The memory citing m-1 (and m-2) only; the one citing m-2 alone is untouched.
    expect(invalidations(rows)).toEqual([
      { memory_id: both, reason: "source_deleted" },
    ]);
    expect(rows.memory_active).toEqual([
      { memory_id: second },
      { memory_id: third },
    ]);
    expect(rows.outbox).toMatchObject([
      { kind: "memory_invalidated", memory_id: both, chat_key: CHAT },
    ]);
    // Nothing regenerated: memories, citations and vectors are as they were.
    for (const table of ["memories", "memory_citations", "memory_vectors"])
      expect(rows[table]).toEqual(before[table]!);
    expect(await storedRevisions(fixture, "m-1")).toMatchObject([
      { revision: "original", status: "deleted" },
    ]);
    expect(await storedRevisions(fixture, "m-2")).toMatchObject([
      { revision: "original", status: "present" },
    ]);
    // apply_outbox is queued for the tenant in the job's completion.
    expect(
      await fixture.control.db
        .selectFrom("jobs")
        .select("state")
        .where("kind", "=", "apply_outbox")
        .execute(),
    ).toEqual([{ state: "queued" }]);
  } finally {
    await fixture.cleanup();
  }
});

test("a part delete invalidates the memories citing the current revision only", async () => {
  const fixture = await makeCommitFixture();
  try {
    const [both] = await threeMemories(fixture);
    const edit = await commitEdit(fixture, first, {
      sourceMessageId: "m-2",
      revision: "r-2",
      digest: digestOf("e"),
      cites: [["m-2"]],
    });
    expect(edit.outcome).toEqual({ kind: "committed" });
    const edited = (await fixture.tenantRows()).memories!.at(-1) as Row;
    const { result } = await runDelete(fixture, {
      sourceMessageId: "m-2",
      change: "delete_part",
      revision: "r-2",
      digest: digestOf("d"),
    });
    expect(result).toMatchObject({
      kind: "complete",
      resultSummary: { invalidatedCount: 1 },
    });
    const rows = await fixture.tenantRows();
    const reasons = invalidations(rows);
    // The edit invalidated the two memories citing the original; the delete only the one citing r-2.
    expect(
      reasons.filter((row) => row.reason === "source_edited"),
    ).toHaveLength(2);
    expect(reasons.filter((row) => row.reason === "source_deleted")).toEqual([
      { memory_id: edited.id, reason: "source_deleted" },
    ]);
    expect(reasons).toContainEqual({
      memory_id: both,
      reason: "source_edited",
    });
    expect(await storedRevisions(fixture, "m-2")).toMatchObject([
      { revision: "original", status: "edited" },
      { revision: "r-2", status: "deleted" },
    ]);
  } finally {
    await fixture.cleanup();
  }
});

test("a message deleted before any commit gets a tombstone, and a commit citing it fails whole", async () => {
  const fixture = await makeCommitFixture();
  try {
    const { result } = await runDelete(fixture, {
      sourceMessageId: "m-2",
      change: "delete_message",
      revision: "original",
      digest: digestOf("d"),
    });
    expect(result).toMatchObject({
      kind: "complete",
      resultSummary: { invalidatedCount: 0 },
    });
    expect(await storedRevisions(fixture, "m-2")).toEqual([
      { revision: "original", status: "deleted", sent_at: "" },
    ]);
    const before = await fixture.tenantRows();
    // A window read before the delete still cites m-2: nothing of it is written.
    expect(
      await commitCiting(fixture, first, windowSources(first), [
        ["m-1"],
        ["m-2"],
      ]),
    ).toEqual({ kind: "source_changed" });
    expect(await fixture.tenantRows()).toEqual(before);
    // The device's retry leaves m-2 out and commits.
    const retry = { ...windowOf(1), digest: digestOf("f") };
    const sources = windowSources(first).filter(
      (source) => source.sourceMessageId !== "m-2",
    );
    expect(await commitCiting(fixture, retry, sources, [["m-1"]])).toEqual({
      kind: "committed",
    });
    expect((await fixture.tenantRows()).memory_citations).toHaveLength(1);
  } finally {
    await fixture.cleanup();
  }
});

test("a delete is refused for a deleted message or a replaced revision, and a replay is a no-op", async () => {
  const fixture = await makeCommitFixture();
  try {
    await threeMemories(fixture);
    expect(
      (
        await commitEdit(fixture, first, {
          sourceMessageId: "m-3",
          revision: "r-2",
          digest: digestOf("e"),
        })
      ).outcome,
    ).toEqual({ kind: "committed" });
    // m-3's original was replaced by r-2: a delete naming it is stale.
    const stale = await runDelete(fixture, {
      sourceMessageId: "m-3",
      change: "delete_part",
      revision: "original",
      digest: digestOf("a"),
    });
    expect(stale.result).toEqual({
      kind: "failed",
      errorCode: "head_conflict",
    });
    expect((await jobState(fixture, stale.job.id)).state).toBe("failed_final");
    const deleted = await runDelete(fixture, {
      sourceMessageId: "m-1",
      change: "delete_message",
      revision: "original",
      digest: digestOf("b"),
    });
    expect(deleted.result.kind).toBe("complete");
    const after = await fixture.tenantRows();
    // The same job run again after a crash before its completion: the receipt makes it a no-op.
    expect(
      await deleted.handler(deleted.job, new AbortController().signal),
    ).toMatchObject({
      kind: "complete",
      resultSummary: { invalidatedCount: 0 },
    });
    expect(await fixture.tenantRows()).toEqual(after);
    for (const change of ["delete_part", "delete_message"] as const) {
      const again = await runDelete(fixture, {
        sourceMessageId: "m-1",
        change,
        revision: "original",
        digest: digestOf(change === "delete_part" ? "c" : "9"),
      });
      expect(again.result).toEqual({
        kind: "failed",
        errorCode: "parent_deleted",
      });
    }
    expect(await fixture.tenantRows()).toEqual(after);
  } finally {
    await fixture.cleanup();
  }
});

test("an edit is refused for a deleted message, a replaced revision or a moved sent time", async () => {
  const fixture = await makeCommitFixture();
  try {
    await threeMemories(fixture);
    await runDelete(fixture, {
      sourceMessageId: "m-1",
      change: "delete_message",
      revision: "original",
      digest: digestOf("d"),
    });
    const edits = [
      { sourceMessageId: "m-2", revision: "r-2", digest: digestOf("a") },
      {
        sourceMessageId: "m-2",
        revision: "r-3",
        revisionOrder: 2,
        digest: digestOf("b"),
      },
    ];
    for (const edit of edits)
      expect((await commitEdit(fixture, first, edit)).outcome).toEqual({
        kind: "committed",
      });
    const before = await fixture.tenantRows();
    const refused = [
      {
        edit: {
          sourceMessageId: "m-1",
          revision: "r-2",
          digest: digestOf("c"),
        },
        code: "parent_deleted",
      },
      {
        // r-2 was replaced by r-3: a late edit to it is stale.
        edit: {
          sourceMessageId: "m-2",
          revision: "r-2",
          digest: digestOf("e"),
        },
        code: "stale_revision",
      },
      {
        edit: {
          sourceMessageId: "m-3",
          revision: "r-2",
          digest: digestOf("f"),
          sentAt: "2026-10-01T00:00:00.000Z",
        },
        code: "source_time_conflict",
      },
    ] as const;
    for (const { edit, code } of refused)
      expect((await commitEdit(fixture, first, edit)).outcome).toEqual({
        kind: "source_rejected",
        code,
      });
    expect(await fixture.tenantRows()).toEqual(before);
    expect(await storedRevisions(fixture, "m-2")).toMatchObject([
      { revision: "original", status: "edited" },
      { revision: "r-2", status: "edited" },
      { revision: "r-3", status: "present" },
    ]);
  } finally {
    await fixture.cleanup();
  }
});

test("a commit citing a revision an edit replaced fails whole, and its retry at the new revision commits", async () => {
  const fixture = await makeCommitFixture();
  try {
    await threeMemories(fixture);
    expect(
      (
        await commitEdit(fixture, first, {
          sourceMessageId: "m-4",
          revision: "r-2",
          digest: digestOf("e"),
        })
      ).outcome,
    ).toEqual({ kind: "committed" });
    const before = await fixture.tenantRows();
    // A window read before the edit: it lists and cites m-4's original.
    const late = { ...windowOf(1), digest: digestOf("a") };
    expect(
      await commitCiting(fixture, late, windowSources(first), [["m-4"]]),
    ).toEqual({ kind: "source_changed" });
    expect(await fixture.tenantRows()).toEqual(before);
    const retry = { ...windowOf(1), digest: digestOf("b") };
    const current = sourcesWith(first, { "m-4": { revision: "r-2" } });
    expect(await commitCiting(fixture, retry, current, [["m-4"]])).toEqual({
      kind: "committed",
    });
  } finally {
    await fixture.cleanup();
  }
});
