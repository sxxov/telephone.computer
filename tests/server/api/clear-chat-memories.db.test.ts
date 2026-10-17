import { createApplyOutboxHandler } from "@server/api/jobs/apply-outbox";
import { createClearChatMemoriesHandler } from "@server/api/jobs/clear-chat-memories";
import type { ControlHandler } from "@server/api/schedulers/control-jobs";
import type { Job } from "@server/common/control-db/queries/jobs";
import { createMemoryActionQueries } from "@server/common/control-db/queries/memory-actions";
import { readOutboxPending } from "@server/common/control-db/queries/tenant-outbox";
import type { JobKind } from "@server/common/jobs/kinds";
import { createLogger } from "@server/common/platform/logger";
import { cacheSuggestion } from "@server/common/control-db/queries/suggestion-cache";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import {
  CHAT,
  TENANT,
  makeCommitFixture,
  type CommitFixture,
} from "../../support/commit-fixture";
import {
  cacheOptions,
  cachedTarget,
  cachedTargets,
} from "../../support/memory-actions-cache";
import { chatHistory, seedHistory } from "../../support/memory-history";
import {
  seedActiveGroup,
  seedGroupOwners,
} from "../../support/group-search-fixture";
import { entriesOf, headOf } from "../../support/change-feed";
import { uuidv7 } from "@server/common/platform/ids";
import { digest } from "@server/common/platform/digest";

// Clearing a chat's memories (P3-17): 2,050 memories of the owner's chat, 50 of them already invalidated
// by a deleted source, and 300 of another chat, cleared in batches of 150 by the control job.
const BATCH = 150;
const VALID = 2000;
const GONE = 50;
const OTHER_CHAT = "d".repeat(64);
const signal = new AbortController().signal;
const OWNER = "runner-1";

type Fixture = CommitFixture;
type Result = Awaited<ReturnType<ControlHandler>>;

/** The log lines the handlers wrote, as parsed records. */
function sinkLogger() {
  const lines: Record<string, unknown>[] = [];
  const logger = createLogger({
    service: "test",
    strict: true,
    sink: (line: string) => {
      lines.push(JSON.parse(line) as Record<string, unknown>);
    },
  });
  return { logger, lines };
}

/** The change-feed heads of the owner, the member of the Space sharing the chat, and a member of another. */
function feedHeads(fixture: Fixture) {
  return Promise.all(
    [TENANT, "member-g-cleared", "member-g-other"].map((user) =>
      headOf(fixture.control, user),
    ),
  );
}

function handlers(
  fixture: Fixture,
  logger: r<ReturnType<typeof createLogger>>,
) {
  const deps = {
    pool: fixture.deps.pool,
    jobs: fixture.jobs,
    clock: fixture.clock,
    logger,
    applyOutboxPriority: 0,
    schemaWait: fixture.deps.schemaWait,
  };
  return {
    clear: createClearChatMemoriesHandler(
      { ...deps, batchSize: BATCH },
      fixture.control,
    ),
    outbox: createApplyOutboxHandler(
      { ...deps, batchSize: 500, priority: 0 },
      fixture.control,
    ),
  };
}

/**
 * One claim as the runner does it: claim, run, then settle: a yield records
 * its progress with its effects and releases, a completion writes its summary
 * and effects. With `crash`, the process is killed after the handler returned
 * (its tenant batch is committed) and before anything is settled.
 */
async function claimOnce(
  fixture: Fixture,
  kind: JobKind,
  handler: ControlHandler,
  crash = false,
): Promise<{ job: Job; result: Result } | null> {
  const job = await fixture.jobs.claim(
    { kinds: [kind], owner: OWNER, leaseMs: 60_000 },
    signal,
  );
  if (job === null) return null;
  const result = await handler(job, signal);
  if (crash) return { job, result };
  const lease = {
    jobId: job.id,
    owner: OWNER,
    leaseGeneration: job.lease_generation,
  };
  if (result.kind === "yield") {
    await fixture.jobs.checkpoint(
      {
        ...lease,
        progress: result.progress,
        ...(result.effects === undefined ? {} : { effects: result.effects }),
      },
      signal,
    );
    await fixture.jobs.release({ ...lease, retryAfterMs: 0 }, signal);
  } else if (result.kind === "complete") {
    await fixture.jobs.complete(
      {
        ...lease,
        resultSummary: result.resultSummary,
        ...(result.effects === undefined ? {} : { effects: result.effects }),
      },
      signal,
    );
  } else throw new Error(`Unexpected ${result.kind}`);
  return { job, result };
}

async function seedTenant(fixture: Fixture) {
  const mine = chatHistory("mine", CHAT, VALID + GONE);
  const other = chatHistory("other", OTHER_CHAT, 300);
  await fixture.tenant.write((_db, client) =>
    seedHistory(client, {
      memories: [...mine, ...other],
      // The first 50 had their message deleted: they are not valid memories any more.
      invalidations: mine
        .slice(0, GONE)
        .map((memory) => ({ memoryId: memory.id, reason: "source_deleted" })),
    }),
  );
  return { mine, other };
}

async function tenantState(fixture: Fixture) {
  return fixture.tenant.read(async (db) => {
    const count = async (query: r<ReturnType<typeof sql<{ count: number }>>>) =>
      Number((await query.execute(db)).rows[0]!.count);
    return {
      memories: await count(sql`SELECT count(*) AS count FROM memories`),
      mineActive: await count(
        sql`SELECT count(*) AS count FROM memory_active AS a
          JOIN memories AS m ON m.id = a.memory_id WHERE m.chat_key = ${CHAT}`,
      ),
      otherActive: await count(
        sql`SELECT count(*) AS count FROM memory_active AS a
          JOIN memories AS m ON m.id = a.memory_id WHERE m.chat_key = ${OTHER_CHAT}`,
      ),
      userDeleted: await count(
        sql`SELECT count(DISTINCT memory_id) AS count FROM memory_invalidations
          WHERE reason = 'user_deleted'`,
      ),
      userDeletedRows: await count(
        sql`SELECT count(*) AS count FROM memory_invalidations WHERE reason = 'user_deleted'`,
      ),
      outbox: await count(sql`SELECT count(*) AS count FROM outbox`),
    };
  });
}

test("2,000 memories are cleared in bounded batches, a crash between a batch and its checkpoint resumes without repeating work, and the caches follow", async () => {
  const fixture = await makeCommitFixture();
  try {
    const { logger, lines } = sinkLogger();
    const run = handlers(fixture, logger);
    const { mine, other } = await seedTenant(fixture);
    // Three workspaces cache options: one depends on cleared memories, one on the other chat's only,
    // one on a memory a deleted source had already invalidated.
    for (const group of ["g-cleared", "g-other", "g-gone"])
      await seedActiveGroup(fixture.control, group, `member-${group}`, 1000);
    // The owner shares the chat with one of them, whose member reads its memories there.
    await seedGroupOwners(
      fixture.control,
      "g-cleared",
      [{ tenantId: TENANT, assigned: [CHAT], unassigned: [] }],
      1000,
    );
    const valid = mine.slice(GONE);
    await cacheOptions(fixture.control, "g-cleared", 0, [
      { ownerTenantId: TENANT, chatKey: CHAT, memoryId: valid[5]!.id },
      { ownerTenantId: TENANT, chatKey: CHAT, memoryId: valid[1999]!.id },
    ]);
    await cacheOptions(fixture.control, "g-cleared", 1, [
      { ownerTenantId: TENANT, chatKey: OTHER_CHAT, memoryId: other[0]!.id },
    ]);
    await cacheOptions(fixture.control, "g-other", 0, [
      { ownerTenantId: TENANT, chatKey: OTHER_CHAT, memoryId: other[7]!.id },
    ]);
    await cacheOptions(fixture.control, "g-gone", 0, [
      { ownerTenantId: TENANT, chatKey: CHAT, memoryId: mine[3]!.id },
    ]);
    expect(await tenantState(fixture)).toMatchObject({
      memories: VALID + GONE + 300,
      mineActive: VALID,
      otherActive: 300,
      userDeleted: 0,
    });
    const enqueued = await fixture.jobs.enqueue(
      {
        kind: "clear_chat_memories",
        idempotencyKey: `clear:${uuidv7()}`,
        priority: 0,
        payload: { tenantId: TENANT, chatKey: CHAT },
      },
      signal,
    );
    if (enqueued.kind !== "enqueued") throw new Error("Clear not enqueued");
    const actions = createMemoryActionQueries(fixture.control, {
      requiredSchemaVersion: 1,
    });
    // Four batches run and settle; the status reports what the checkpoints recorded.
    for (let claim = 0; claim < 4; claim++)
      expect(
        (await claimOnce(fixture, "clear_chat_memories", run.clear))?.result
          .kind,
      ).toBe("yield");
    // A clear that is still running tells nobody.
    expect(await feedHeads(fixture)).toEqual([0, 0, 0]);
    expect(await actions.clearStatus(TENANT, enqueued.jobId)).toEqual({
      state: "pending",
      clearedCount: 4 * BATCH,
    });
    // The fifth is killed after its tenant batch: committed, never checkpointed, lease abandoned.
    const crashed = await claimOnce(
      fixture,
      "clear_chat_memories",
      run.clear,
      true,
    );
    expect(crashed?.result.kind).toBe("yield");
    const afterCrash = await tenantState(fixture);
    expect(afterCrash.mineActive).toBe(VALID - 5 * BATCH);
    expect(afterCrash.outbox).toBe(5 * BATCH);
    expect(await feedHeads(fixture)).toEqual([0, 0, 0]);
    // The mark was written before the batch, so the reaper can still find the tenant's outbox.
    expect(await readOutboxPending(fixture.control, TENANT)).not.toBeNull();
    expect(await actions.clearStatus(TENANT, enqueued.jobId)).toEqual({
      state: "pending",
      clearedCount: 4 * BATCH,
    });
    // The lease lapses; the job is requeued from its fourth checkpoint and finishes.
    fixture.clock.advance(60_001);
    await fixture.jobs.reap(fixture.clock.now(), signal);
    const kinds: string[] = [];
    for (;;) {
      const claimed = await claimOnce(
        fixture,
        "clear_chat_memories",
        run.clear,
      );
      if (claimed === null) break;
      kinds.push(claimed.result.kind);
    }
    expect(kinds.at(-1)).toBe("complete");
    expect(kinds.slice(0, -1).every((kind) => kind === "yield")).toBe(true);
    // Its completion told the owner which chat and the Space's member which Space, once each.
    expect(await entriesOf(fixture.control, TENANT)).toEqual([
      { kind: "chat_memories", chatKey: CHAT },
    ]);
    expect(await entriesOf(fixture.control, "member-g-cleared")).toEqual([
      { kind: "group_memories", groupId: "g-cleared" },
    ]);
    expect(await entriesOf(fixture.control, "member-g-other")).toEqual([]);
    // Every batch was at most BATCH memories, and together they are exactly the valid ones, once each.
    const batches = lines
      .filter((line) => line.event === "memory.clear_batch")
      .map((line) => line.count as number);
    expect(Math.max(...batches)).toBeLessThanOrEqual(BATCH);
    expect(batches.reduce((sum, count) => sum + count, 0)).toBe(VALID);
    expect(batches).toHaveLength(Math.ceil(VALID / BATCH));
    expect(await tenantState(fixture)).toEqual({
      memories: VALID + GONE + 300,
      mineActive: 0,
      otherActive: 300,
      // One citation each: one invalidation row per memory, none for the 50 a source had invalidated.
      userDeleted: VALID,
      userDeletedRows: VALID,
      outbox: VALID,
    });
    // The summary never overstates: the batch whose checkpoint was lost is missing from it.
    expect(await actions.clearStatus(TENANT, enqueued.jobId)).toEqual({
      state: "done",
      clearedCount: VALID - BATCH,
    });
    // apply_outbox drops the caches that depended on the cleared memories, a page at a time.
    for (let applied = 0; applied < 10; applied++) {
      if ((await claimOnce(fixture, "apply_outbox", run.outbox)) === null)
        break;
    }
    expect(await tenantState(fixture)).toMatchObject({ outbox: 0 });
    expect(await readOutboxPending(fixture.control, TENANT)).toBeNull();
    expect(await cachedTargets(fixture.control, "g-cleared", [0, 1])).toEqual([
      1,
    ]);
    expect(await cachedTargets(fixture.control, "g-other", [0])).toEqual([0]);
    // The memory a deleted source invalidated was not part of the clear: its cache row stays until its own outbox runs.
    expect(await cachedTargets(fixture.control, "g-gone", [0])).toEqual([0]);
    // A job that searched before the clear cannot cache options citing a cleared memory afterwards.
    await fixture.control.batch(
      cacheSuggestion(fixture.control, {
        id: uuidv7(),
        groupId: "g-other",
        targetKey: cachedTarget(5),
        modelRev: "fake-model",
        promptRev: "fake-prompt",
        accessEpoch: 0,
        options: "[]",
        coverage: "{}",
        createdAt: 2000,
        generation: uuidv7(),
        dependencies: [
          { ownerTenantId: TENANT, chatKey: CHAT, memoryId: valid[9]!.id },
        ],
      }),
    );
    expect(await cachedTargets(fixture.control, "g-other", [5])).toEqual([]);
    // Nothing was hard-deleted: the cleared memories remain, as invalidated history.
    const first = valid[0]!;
    expect(
      await fixture.tenant.read((db) =>
        db
          .selectFrom("memories")
          .select("content")
          .where("id", "=", first.id)
          .executeTakeFirst(),
      ),
    ).toEqual({ content: first.content });
  } finally {
    await fixture.cleanup();
  }
}, 120_000);

test("a clear of a chat with nothing valid completes at once without marking the outbox", async () => {
  const fixture = await makeCommitFixture();
  try {
    const { logger } = sinkLogger();
    const run = handlers(fixture, logger);
    const enqueue = (key: string) =>
      fixture.jobs.enqueue(
        {
          kind: "clear_chat_memories",
          idempotencyKey: key,
          priority: 0,
          payload: { tenantId: TENANT, chatKey: CHAT },
        },
        signal,
      );
    await enqueue("clear:empty");
    const empty = await claimOnce(fixture, "clear_chat_memories", run.clear);
    expect(empty?.result).toMatchObject({
      kind: "complete",
      resultSummary: { tenantId: TENANT, invalidatedCount: 0 },
    });
    expect(await readOutboxPending(fixture.control, TENANT)).toBeNull();
    // Ending is the news, however little it cleared: the phone that asked for it stops waiting.
    expect(await entriesOf(fixture.control, TENANT)).toEqual([
      { kind: "chat_memories", chatKey: CHAT },
    ]);
  } finally {
    await fixture.cleanup();
  }
});

test("a clear that fails for good tells nobody, whatever batches it had already written", async () => {
  const fixture = await makeCommitFixture();
  try {
    const { logger } = sinkLogger();
    const run = handlers(fixture, logger);
    await fixture.tenant.write((_db, client) =>
      seedHistory(client, {
        memories: chatHistory("mine", CHAT, BATCH + 20),
        invalidations: [],
      }),
    );
    const enqueued = await fixture.jobs.enqueue(
      {
        kind: "clear_chat_memories",
        idempotencyKey: "clear:failing",
        priority: 0,
        payload: { tenantId: TENANT, chatKey: CHAT },
      },
      signal,
    );
    if (enqueued.kind !== "enqueued") throw new Error("Clear not enqueued");
    const first = await claimOnce(fixture, "clear_chat_memories", run.clear);
    expect(first?.result.kind).toBe("yield");
    // The next claim cannot finish and the job is out of attempts.
    const job = await fixture.jobs.claim(
      { kinds: ["clear_chat_memories"], owner: OWNER, leaseMs: 60_000 },
      signal,
    );
    expect(
      await fixture.jobs.fail(
        {
          jobId: job!.id,
          owner: OWNER,
          leaseGeneration: job!.lease_generation,
          retryable: false,
          errorCode: "tenant_unavailable",
        },
        signal,
      ),
    ).toEqual({ kind: "ok" });
    expect(
      (
        await fixture.control.db
          .selectFrom("jobs")
          .select("state")
          .where("id", "=", enqueued.jobId)
          .executeTakeFirstOrThrow()
      ).state,
    ).toBe("failed_final");
    expect(await entriesOf(fixture.control, TENANT)).toEqual([]);
  } finally {
    await fixture.cleanup();
  }
});

test("a tenant behind the write schema is migrated first: the claim queues the migration and requeues without invalidating", async () => {
  const fixture = await makeCommitFixture({ tenantSchema: 4 });
  try {
    await fixture.control.run(
      fixture.control.db.insertInto("tenants").values({
        user_id: TENANT,
        db_name: TENANT,
        db_host: null,
        schema_version: 4,
        state: "ready",
      }),
    );
    const { logger } = sinkLogger();
    const run = handlers(fixture, logger);
    await fixture.jobs.enqueue(
      {
        kind: "clear_chat_memories",
        idempotencyKey: `clear:${digest("behind", 1)}`,
        priority: 0,
        payload: { tenantId: TENANT, chatKey: CHAT },
      },
      signal,
    );
    const job = await fixture.jobs.claim(
      { kinds: ["clear_chat_memories"], owner: OWNER, leaseMs: 60_000 },
      signal,
    );
    const result = await run.clear(job!, signal);
    expect(result).toEqual({ kind: "requeue", retryAfterMs: 5_000 });
    const migrations = await fixture.control.db
      .selectFrom("jobs")
      .select(["kind", "state"])
      .where("kind", "=", "migrate_tenant")
      .execute();
    expect(migrations).toEqual([{ kind: "migrate_tenant", state: "queued" }]);
    expect(await readOutboxPending(fixture.control, TENANT)).toBeNull();
  } finally {
    await fixture.cleanup();
  }
});
