import {
  createApplyOutboxHandler,
  createOutboxRepair,
} from "@server/api/jobs/apply-outbox";
import { OUTBOX_STRANDED_AFTER_MS } from "@server/api/limits";
import { startReaper } from "@server/api/schedulers/reaper";
import { createJobQueries } from "@server/common/control-db/queries/jobs";
import { cacheSuggestion } from "@server/common/control-db/queries/suggestion-cache";
import { digest } from "@server/common/platform/digest";
import { uuidv7 } from "@server/common/platform/ids";
import { createLogger } from "@server/common/platform/logger";
import { createRegistry } from "@server/common/platform/metrics";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CHAT,
  TENANT,
  makeCommitFixture,
  windowOf,
  type CommitFixture,
} from "./commit-fixture";
import { commitRequest, fakeExtraction, windowSources } from "./commit-results";
import { seedActiveGroup, seedGroupOwners } from "./group-search-fixture";
import { makeTempDir } from "./tmp";

// Target §5.5 at group scale: `groups` paid groups share one owner's chat,
// each caches options for one target depending on two of its memories, one
// memory is superseded by a commit that is SIGKILLed between its tenant and
// control batch, and the reaper finishes the invalidation.

const CHILD = fileURLToPath(
  new URL("./suggestion-commit-child.ts", import.meta.url),
);
const MEMORIES = 8;
const never = new AbortController().signal;

/** The memories group `index`'s options depend on: two of the owner's, wrapping around. */
export function dependenciesOf(index: number): number[] {
  return [index % MEMORIES, (index + 3) % MEMORIES];
}

/** Window 1: one memory citing each of its eight messages. */
async function commitMemories(fixture: CommitFixture): Promise<string[]> {
  const window = windowOf(1, MEMORIES);
  const sources = windowSources(window);
  const base = fakeExtraction(window, sources, "memories");
  const memories = sources.map((source, index) => ({
    content: `Fact ${index} the group shares`,
    sourceStartAt: source.sentAt,
    sourceEndAt: new Date(Date.parse(source.sentAt) + 1000).toISOString(),
  }));
  const lease = await fixture.leasedWindow(window);
  const outcome = await fixture.commit(
    lease,
    commitRequest(window, lease, {
      ...base,
      memories,
      citations: sources.map((source, index) => ({
        memory: index,
        sourceMessageId: source.sourceMessageId,
        revision: source.revision,
      })),
      calendar: [],
    }),
  );
  if (outcome.kind !== "committed") throw new Error("Memories not committed");
  const rows = await fixture.tenant.read((db) =>
    db.selectFrom("memories").select("id").orderBy("source_start_at").execute(),
  );
  return rows.map((row) => row.id);
}

/** `groups` active groups, each with the owner's chat assigned and one cached target. */
async function seedGroups(
  fixture: CommitFixture,
  groups: number,
  memoryIds: readonly string[],
) {
  for (let index = 0; index < groups; index++) {
    const groupId = `shared-${index}`;
    await seedActiveGroup(fixture.control, groupId, `member-${index}`, 1000);
    await seedGroupOwners(
      fixture.control,
      groupId,
      [{ tenantId: TENANT, assigned: [CHAT], unassigned: [] }],
      1000,
    );
    await fixture.control.batch(
      cacheSuggestion(fixture.control, {
        id: uuidv7(),
        groupId,
        targetKey: digest("target", index),
        modelRev: "fake-model",
        promptRev: "fake-prompt",
        accessEpoch: 0,
        options: JSON.stringify([{ text: `Reply for group ${index}` }]),
        coverage: JSON.stringify({
          owners: 1,
          ownersSearched: 1,
          timedOut: 0,
          truncated: false,
        }),
        createdAt: 1000,
        generation: uuidv7(),
        dependencies: dependenciesOf(index).map((memory) => ({
          ownerTenantId: TENANT,
          chatKey: CHAT,
          memoryId: memoryIds[memory]!,
        })),
      }),
    );
  }
}

/** Runs the edit's commit in a process that is SIGKILLed after its tenant batch. */
async function killedEdit(fixture: CommitFixture, edited: string) {
  const window = windowOf(MEMORIES + 1, 2);
  const lease = await fixture.leasedWindow(window);
  const fences = {
    leaseGeneration: lease.leaseGeneration,
    fenceGeneration: lease.fenceGeneration,
  };
  const body = commitRequest(window, fences, {
    ...fakeExtraction(window, windowSources(window), "edit"),
    supersessions: [{ memory: 0, supersedesMemoryId: edited }],
  });
  const directory = await makeTempDir("telephone-computer-killed-commit-");
  const path = join(directory, "input.json");
  await writeFile(
    path,
    JSON.stringify({
      ...fixture.files,
      now: fixture.clock.now(),
      worker: { jobId: lease.jobId, machineId: lease.machineId },
      body,
    }),
  );
  const child = Bun.spawn(["bun", "--no-env-file", CHILD, path], {
    stdout: "ignore",
    stderr: "pipe",
  });
  await child.exited;
  return {
    signal: child.signalCode,
    stderr: await new Response(child.stderr).text(),
  };
}

async function cacheState(fixture: CommitFixture) {
  const rows = await fixture.control.db
    .selectFrom("suggestion_cache")
    .select("group_id")
    .execute();
  const pending = await fixture.control.db
    .selectFrom("tenant_outbox_pending")
    .select("tenant_id")
    .execute();
  const applyJobs = await fixture.control.db
    .selectFrom("jobs")
    .select(["state"])
    .where("kind", "=", "apply_outbox")
    .execute();
  const outbox = await fixture.tenant.read((db) =>
    db.selectFrom("outbox").select("memory_id").execute(),
  );
  return {
    groups: rows.map((row) => row.group_id).sort(),
    marked: pending.map((row) => row.tenant_id),
    applyJobs: applyJobs.map((row) => row.state),
    outbox: outbox.map((row) => row.memory_id),
  };
}

/** One reaper sweep with the outbox repair, then the apply_outbox job it enqueued, as a control runner runs it. */
async function reaperRepairs(fixture: CommitFixture) {
  const logger = createLogger({ service: "api", strict: true, sink: () => {} });
  const ticks = new EventTarget();
  const stop = new AbortController();
  fixture.clock.advance(OUTBOX_STRANDED_AFTER_MS + 1);
  const reaper = startReaper({
    jobs: fixture.jobs,
    statistics: createJobQueries(fixture.control).statistics,
    clock: fixture.clock,
    registry: createRegistry(),
    ticks,
    signal: stop.signal,
    logger,
    repair: createOutboxRepair(fixture.control, fixture.jobs, {
      strandedAfterMs: OUTBOX_STRANDED_AFTER_MS,
      markerRetentionMs: 240_000,
      batchSize: 100,
      priority: 0,
    }),
  });
  await reaper.sweep();
  await reaper.stop();
  const job = await fixture.jobs.claim(
    { kinds: ["apply_outbox"], owner: "runner-1", leaseMs: 60_000 },
    never,
  );
  if (job === null) throw new Error("The reaper enqueued no apply_outbox");
  const result = await createApplyOutboxHandler(
    {
      pool: fixture.deps.pool,
      jobs: fixture.jobs,
      clock: fixture.clock,
      logger,
      batchSize: 500,
      priority: 0,
      schemaWait: fixture.deps.schemaWait,
    },
    fixture.control,
  )(job, never);
  if (result.kind !== "complete") throw new Error("apply_outbox failed");
  await fixture.jobs.complete(
    {
      jobId: job.id,
      owner: "runner-1",
      leaseGeneration: job.lease_generation,
      resultSummary: result.resultSummary,
      effects: result.effects ?? [],
    },
    never,
  );
}

/**
 * The scenario: what the caches held after the killed commit and after the
 * reaper's repair, and which groups' rows cite the edited memory.
 */
export async function runInvalidationScenario(groups: number) {
  const fixture = await makeCommitFixture();
  try {
    const memoryIds = await commitMemories(fixture);
    await seedGroups(fixture, groups, memoryIds);
    const edited = memoryIds[0]!;
    const started = performance.now();
    const killed = await killedEdit(fixture, edited);
    const afterKill = await cacheState(fixture);
    await reaperRepairs(fixture);
    const repaired = await cacheState(fixture);
    const markers = await fixture.control.db
      .selectFrom("invalidated_memories")
      .select(["owner_tenant_id", "memory_id"])
      .execute();
    return {
      edited,
      killed,
      afterKill,
      repaired,
      markers,
      durationMs: Math.round(performance.now() - started),
      citing: Array.from({ length: groups }, (_, index) => index)
        .filter((index) => dependenciesOf(index).includes(0))
        .map((index) => `shared-${index}`),
      all: Array.from({ length: groups }, (_, index) => `shared-${index}`),
    };
  } finally {
    await fixture.cleanup();
  }
}
