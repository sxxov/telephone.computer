import { deleteMemory } from "@server/api/commit/memory-delete";
import { readOutboxPending } from "@server/common/control-db/queries/tenant-outbox";
import { expect, test } from "bun:test";
import {
  CHAT,
  TENANT,
  makeCommitFixture,
  type CommitFixture,
} from "../../support/commit-fixture";
import { chatHistory, seedHistory } from "../../support/memory-history";

// Deleting one memory (P3-17) below the route: its tenant batch, the outbox mark and the `apply_outbox`
// job that follows it, and a tenant that is still behind the write schema.

const signal = new AbortController().signal;

function deps(fixture: CommitFixture) {
  return {
    pool: fixture.deps.pool,
    jobs: fixture.jobs,
    clock: fixture.clock,
    logger: fixture.deps.logger,
    applyOutboxPriority: 0,
    schemaWait: fixture.deps.schemaWait,
  };
}

const remove = (fixture: CommitFixture, memoryId: string) =>
  deleteMemory(
    deps(fixture),
    fixture.control,
    { tenantId: TENANT, memoryId, requestId: "request-1" },
    signal,
  );

const jobKinds = (fixture: CommitFixture) =>
  fixture.control.db
    .selectFrom("jobs")
    .select(["kind", "state"])
    .orderBy("kind")
    .execute();

test("a delete marks the outbox, invalidates the memory with its outbox row, and queues apply_outbox once", async () => {
  const fixture = await makeCommitFixture();
  try {
    const history = chatHistory("memory", CHAT, 3);
    await fixture.tenant.write((_db, client) =>
      seedHistory(client, { memories: history }),
    );
    expect(await remove(fixture, "no-such-memory")).toBe("not_found");
    expect(await readOutboxPending(fixture.control, TENANT)).toBeNull();
    expect(await jobKinds(fixture)).toEqual([]);
    expect(await remove(fixture, history[1]!.id)).toBe("deleted");
    expect(await readOutboxPending(fixture.control, TENANT)).toBe(1);
    expect(await jobKinds(fixture)).toEqual([
      { kind: "apply_outbox", state: "queued" },
    ]);
    const rows = await fixture.tenantRows();
    expect(rows["outbox"]).toMatchObject([
      { kind: "memory_invalidated", memory_id: history[1]!.id, chat_key: CHAT },
    ]);
    expect(rows["memory_active"]).toHaveLength(2);
    expect(rows["memories"]).toHaveLength(3);
    // A repeat answers the same, writes no second invalidation or outbox row, and queues nothing more.
    fixture.clock.advance(1);
    expect(await remove(fixture, history[1]!.id)).toBe("deleted");
    const again = await fixture.tenantRows();
    expect(again["outbox"]).toHaveLength(1);
    expect(again["memory_invalidations"]).toHaveLength(1);
    expect(await jobKinds(fixture)).toEqual([
      { kind: "apply_outbox", state: "queued" },
    ]);
  } finally {
    await fixture.cleanup();
  }
});

test("a tenant behind the write schema answers unavailable after queueing its migration, and nothing is marked or written", async () => {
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
    expect(await remove(fixture, "memory-1")).toBe("tenant_unavailable");
    expect(await jobKinds(fixture)).toEqual([
      { kind: "migrate_tenant", state: "queued" },
    ]);
    expect(await readOutboxPending(fixture.control, TENANT)).toBeNull();
  } finally {
    await fixture.cleanup();
  }
});
