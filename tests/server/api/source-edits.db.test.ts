import { expect, test } from "bun:test";
import {
  CHAT,
  TENANT,
  makeCommitFixture,
  windowOf,
  type CommitFixture,
} from "../../support/commit-fixture";
import { commitRequest, windowSources } from "../../support/commit-results";
import {
  citingResults,
  commitCiting,
  commitEditJob,
  runDelete,
  sourcesWith,
  storedRevisions,
} from "../../support/source-change-fixture";
import {
  editJobs,
  fund,
  holdLock,
  reportEditOf,
} from "../../support/source-edit-fixture";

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

async function lockedFixture(funded: boolean) {
  const fixture = await makeCommitFixture();
  await holdLock(fixture);
  if (funded) await fund(fixture);
  return fixture;
}

function invalidated(rows: r<Record<string, unknown[]>>) {
  return (rows.memory_invalidations as readonly r<Row>[]).map((row) => ({
    memory_id: row.memory_id,
    reason: row.reason,
  }));
}

const edit = (revision: string, revisionOrder: number, letter: string) => ({
  sourceMessageId: "m-2",
  revision,
  revisionOrder,
  digest: digestOf(letter),
});

test("an unfunded chat's edit invalidates the citing memories at once, with outbox rows (M11)", async () => {
  const fixture = await lockedFixture(false);
  try {
    const [both, second, third] = await threeMemories(fixture);
    expect(await reportEditOf(fixture, first, edit("r-2", 1, "a"))).toEqual({
      kind: "recorded",
    });
    const rows = await fixture.tenantRows();
    expect(invalidated(rows)).toEqual([
      { memory_id: both, reason: "source_edited" },
      { memory_id: second, reason: "source_edited" },
    ]);
    expect(rows.memory_active).toEqual([{ memory_id: third }]);
    expect(rows.outbox).toMatchObject([
      { kind: "memory_invalidated", memory_id: both, chat_key: CHAT },
      { kind: "memory_invalidated", memory_id: second, chat_key: CHAT },
    ]);
    // Identity, revision and digest only: the new revision is current, the original replaced.
    expect(await storedRevisions(fixture, "m-2")).toMatchObject([
      { revision: "original", status: "edited" },
      { revision: "r-2", status: "present" },
    ]);
    // Nothing to re-extract without a funding group; the outbox is applied as for a commit.
    expect(await editJobs(fixture)).toEqual([]);
    expect(
      await fixture.control.db
        .selectFrom("jobs")
        .select("state")
        .where("kind", "=", "apply_outbox")
        .execute(),
    ).toEqual([{ state: "queued" }]);
    expect(
      await fixture.control.db
        .selectFrom("tenant_outbox_pending")
        .select("tenant_id")
        .execute(),
    ).toEqual([{ tenant_id: TENANT }]);
  } finally {
    await fixture.cleanup();
  }
});

test("a funded edit invalidates first and regenerates when its job commits", async () => {
  const fixture = await lockedFixture(true);
  try {
    const [both, second] = await threeMemories(fixture);
    const answer = await reportEditOf(fixture, first, edit("r-2", 1, "a"));
    if (answer.kind !== "enqueued") throw new Error("Edit job not enqueued");
    // Invalidated before the job ran.
    const before = await fixture.tenantRows();
    expect(invalidated(before)).toHaveLength(2);
    const committed = await commitEditJob(fixture, first, answer.jobId, {
      ...edit("r-2", 1, "a"),
      cites: [["m-2"]],
    });
    expect(committed.outcome).toEqual({ kind: "committed" });
    const rows = await fixture.tenantRows();
    // The commit adds the regenerated memory and no second invalidation.
    expect(invalidated(rows)).toEqual(invalidated(before));
    const added = (rows.memories as readonly r<Row>[]).at(-1)!;
    expect(rows.memory_active).toContainEqual({ memory_id: added.id });
    for (const id of [both, second])
      expect(rows.memory_active).not.toContainEqual({ memory_id: id });
    expect(await editJobs(fixture)).toEqual([
      { id: answer.jobId, state: "succeeded" },
    ]);
  } finally {
    await fixture.cleanup();
  }
});

test("an older edit committing after a newer one is refused as stale and the newer stays current", async () => {
  const fixture = await lockedFixture(true);
  try {
    await threeMemories(fixture);
    const older = await reportEditOf(fixture, first, edit("r-2", 1, "a"));
    if (older.kind !== "enqueued") throw new Error("Edit job not enqueued");
    // The older edit's job is already running when the newer edit is reported.
    const lease = await fixture.claim(older.jobId);
    const newer = await reportEditOf(fixture, first, edit("r-3", 2, "b"));
    expect(newer.kind).toBe("enqueued");
    const before = await fixture.tenantRows();
    const sources = sourcesWith(first, { "m-2": { revision: "r-2" } });
    const stale = { ...first, digest: digestOf("a") };
    expect(
      await fixture.commit(
        lease,
        commitRequest(
          stale,
          lease,
          citingResults(stale, sources, [["m-2"]]),
          sources,
        ),
      ),
    ).toEqual({ kind: "source_rejected", code: "stale_revision" });
    expect(await fixture.tenantRows()).toEqual(before);
    expect(await storedRevisions(fixture, "m-2")).toMatchObject([
      { revision: "original", status: "edited" },
      { revision: "r-2", status: "edited" },
      { revision: "r-3", status: "present" },
    ]);
    // A report of the older edit now is refused too, and changes nothing.
    expect(await reportEditOf(fixture, first, edit("r-2", 1, "c"))).toEqual({
      kind: "rejected",
      code: "stale_revision",
    });
    expect(await fixture.tenantRows()).toEqual(before);
  } finally {
    await fixture.cleanup();
  }
});

test("a newer edit cancels the message's older queued edit, and a replay is a no-op", async () => {
  const fixture = await lockedFixture(true);
  try {
    await threeMemories(fixture);
    const older = await reportEditOf(fixture, first, edit("r-2", 1, "a"));
    const newer = await reportEditOf(fixture, first, edit("r-3", 2, "b"));
    if (older.kind !== "enqueued" || newer.kind !== "enqueued")
      throw new Error("Edit jobs not enqueued");
    expect(await editJobs(fixture)).toEqual([
      { id: older.jobId, state: "cancelled" },
      { id: newer.jobId, state: "queued" },
    ]);
    const rows = await fixture.tenantRows();
    const pending = await fixture.control.db
      .selectFrom("tenant_outbox_pending")
      .select("pending_seq")
      .execute();
    expect(await reportEditOf(fixture, first, edit("r-3", 2, "b"))).toEqual({
      kind: "existing",
      jobId: newer.jobId,
    });
    expect(await fixture.tenantRows()).toEqual(rows);
    expect(
      await fixture.control.db
        .selectFrom("tenant_outbox_pending")
        .select("pending_seq")
        .execute(),
    ).toEqual(pending);
  } finally {
    await fixture.cleanup();
  }
});

test("an edit of a deleted message is refused, and a window cannot cite a revision older than the current one", async () => {
  const fixture = await lockedFixture(false);
  try {
    await threeMemories(fixture);
    await runDelete(fixture, {
      sourceMessageId: "m-1",
      change: "delete_message",
      revision: "original",
      digest: digestOf("d"),
    });
    expect(
      await reportEditOf(fixture, first, {
        ...edit("r-2", 1, "a"),
        sourceMessageId: "m-1",
      }),
    ).toEqual({ kind: "rejected", code: "parent_deleted" });
    expect(await reportEditOf(fixture, first, edit("r-3", 2, "b"))).toEqual({
      kind: "recorded",
    });
    const before = await fixture.tenantRows();
    // A window read before the edit lists m-2 at a revision never reported: unordered, so older.
    const late = { ...windowOf(1), digest: digestOf("e") };
    const sources = sourcesWith(first, { "m-2": { revision: "r-9" } }).filter(
      (source) => source.sourceMessageId !== "m-1",
    );
    expect(await commitCiting(fixture, late, sources, [["m-2"]])).toEqual({
      kind: "source_changed",
    });
    expect(await fixture.tenantRows()).toEqual(before);
    // At the current revision it commits.
    const retry = { ...windowOf(1), digest: digestOf("f") };
    const current = sourcesWith(first, { "m-2": { revision: "r-3" } }).filter(
      (source) => source.sourceMessageId !== "m-1",
    );
    expect(await commitCiting(fixture, retry, current, [["m-2"]])).toEqual({
      kind: "committed",
    });
  } finally {
    await fixture.cleanup();
  }
});
