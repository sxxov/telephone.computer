import { migrateControlDb } from "@server/common/control-db/migrate";
import { createLogger } from "@server/common/platform/logger";
import { expect, test } from "bun:test";
import {
  makeControlDb,
  seedControlDb,
} from "../../../support/control-db-fixture";
import { spawnControlWriter } from "../../../support/control-db-process";

test("ten processes commit 200 batches each without losing shared or independent writes", async () => {
  const fixture = await makeControlDb();
  const workers: ReturnType<typeof spawnControlWriter>[] = [];
  const started = performance.now();
  try {
    await migrateControlDb(fixture.control.db);
    await seedControlDb(fixture.control);
    for (let writer = 0; writer < 10; writer++)
      workers.push(spawnControlWriter(fixture.url, writer));
    await Promise.all(workers.map((worker) => worker.ready));
    await Promise.all(
      workers.map(async (worker) => {
        await worker.child.stdin.write("start\n");
        await worker.child.stdin.end();
      }),
    );
    const exits = await Promise.all(workers.map((worker) => worker.exited));
    for (const exit of exits) {
      expect(exit.code, exit.stdout).toBe(0);
      expect(exit.stderr).toBe("");
    }
    expect(
      await fixture.control.db
        .selectFrom("groups")
        .select("access_epoch")
        .where("id", "=", "group-1")
        .executeTakeFirstOrThrow(),
    ).toEqual({ access_epoch: 1000 });
    const rows = await fixture.control.db
      .selectFrom("pilot_grants")
      .select(["id", "tenant_id", "issued_at"])
      .where("tenant_id", "like", "writer-%")
      .orderBy("id")
      .execute();
    const expected = Array.from({ length: 10 }, (_, writer) =>
      Array.from({ length: 100 }, (_, offset) => ({
        id: `writer-${writer}-${offset * 2 + 1}`,
        tenant_id: `writer-${writer}`,
        issued_at: offset * 2 + 1,
      })),
    )
      .flat()
      .sort((left, right) => left.id.localeCompare(right.id));
    expect(rows).toEqual(expected);
    createLogger({ service: "test", strict: true }).info(
      "db.contention_completed",
      { count: 2000, durationMs: performance.now() - started },
    );
  } finally {
    for (const worker of workers)
      if (worker.child.exitCode === null) worker.child.kill("SIGKILL");
    await Promise.allSettled(workers.map((worker) => worker.exited));
    await fixture.cleanup();
  }
});
