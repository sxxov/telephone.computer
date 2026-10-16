import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { writeStackInfo } from "../../scripts/owner-run/processes";
import { makeControlDb } from "../support/control-db-fixture";
import { migrateControlDb } from "@server/common/control-db/migrate";

// The spend guard as the owner-run stack starts it (scripts/spend-guard.ts), against a migrated control DB and
// stand-in processes: one the API's command line, one a worker machine's, and a bystander that a stale
// registry row names. The guard polls every 0.1 s here instead of every 30 s.

const repository = fileURLToPath(new URL("../../", import.meta.url));
const WAIT_MS = 20_000;

type Event = { event: string } & Record<string, unknown>;

function events(logPath: string): Event[] {
  if (!existsSync(logPath)) return [];
  return readFileSync(logPath, "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as Event);
}

async function until<T>(
  describe: string,
  read: () => T | undefined,
): Promise<T> {
  const deadline = Date.now() + WAIT_MS;
  while (Date.now() < deadline) {
    const value = read();
    if (value !== undefined) return value;
    await Bun.sleep(25);
  }
  throw new Error(`timed out waiting for ${describe}`);
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return false;
    throw error;
  }
}

/** A process whose command line is `bun <path>`, which sleeps until it is killed. */
function standIn(path: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, "setInterval(() => undefined, 1000);\n");
  return Bun.spawn([process.execPath, "--no-env-file", path], {
    stdout: "ignore",
    stderr: "ignore",
  });
}

function record(db: Database, job: string, cost: number) {
  db.run(
    `INSERT INTO usage_ledger (job_id, task, model, cost_micros, usage_known, reserved_cost_micros, attempt, created_at)
     VALUES (?, 'extract_window', 'gpt-6-luna', ?, 1, 0, 1, 1)`,
    [job, cost],
  );
}

test("the guard logs the cost, warns at the warning level, and at the cap stops the API and workers once", async () => {
  const fixture = await makeControlDb();
  const root = dirname(fileURLToPath(fixture.url));
  const spawned: { kill: (signal?: "SIGKILL") => void }[] = [];
  try {
    await migrateControlDb(fixture.control.db);
    const ledger = new Database(join(root, "control.db"));
    ledger.run("PRAGMA busy_timeout = 5000");

    const api = standIn(join(root, "fake/packages/server/api/src/main.ts"));
    const worker = standIn(join(root, "fake/ingest-worker/main.ts"));
    const bystander = Bun.spawn(["sleep", "300"], { stdout: "ignore" });
    spawned.push(api, worker, bystander);
    // The registry lists the worker the API booted and, as a recycled pid would, an unrelated process.
    mkdirSync(join(root, "machines/registry"), { recursive: true });
    const registry = new Database(
      join(root, "machines/registry/registry.sqlite"),
    );
    registry.run(
      "CREATE TABLE machines (id TEXT PRIMARY KEY, name TEXT NOT NULL, state TEXT NOT NULL, boot_id TEXT, pid INTEGER, image TEXT NOT NULL, port INTEGER)",
    );
    for (const [id, pid] of [
      ["machine-1", worker.pid],
      ["machine-2", bystander.pid],
    ] as const)
      registry.run(
        "INSERT INTO machines (id, name, state, pid, image) VALUES (?, ?, 'started', ?, 'local')",
        [id, id, pid],
      );
    registry.close();
    writeStackInfo(root, {
      stackPid: process.pid,
      apiPid: api.pid,
      relayPid: process.pid,
      tunnelPid: process.pid,
      machinesRoot: join(root, "machines"),
      workerEntrypoint: join(root, "fake/ingest-worker/main.ts"),
      controlUrl: "http://127.0.0.1:1",
      relayUrl: "http://127.0.0.1:2",
      relayOrigin: "https://relay.invalid",
      startedAt: "2026-10-17T00:00:00.000Z",
    });

    const guard = Bun.spawn(
      [
        process.execPath,
        "--no-env-file",
        "scripts/spend-guard.ts",
        "--root",
        root,
        "--poll-s",
        "0.1",
      ],
      { cwd: repository, stdout: "ignore", stderr: "inherit" },
    );
    spawned.push(guard);
    const log = join(root, "spend.log");
    const named = (name: string) => () =>
      events(log).filter((event) => event.event === name);
    const first = await until("a cost line", () => named("spend.cost")()[0]);
    expect(first).toMatchObject({
      spentUsd: "0.0000",
      warnUsd: "8.0000",
      stopUsd: "10.0000",
      state: "ok",
    });

    record(ledger, "job-1", 8_500_000);
    await until("the warning", () => named("spend.warn")()[0]);
    expect(events(log).filter((e) => e.event === "spend.cap_reached")).toEqual(
      [],
    );
    expect(alive(api.pid)).toBe(true);
    expect(alive(worker.pid)).toBe(true);

    record(ledger, "job-2", 2_000_000);
    const stopped = await until("the stop", () => named("spend.stopped")()[0]);
    expect(stopped).toMatchObject({
      reason: "the cap was reached",
      spentUsd: "10.5000",
      apiStopped: true,
      workersKilled: 1,
    });
    await until("the API to exit", () => (alive(api.pid) ? undefined : true));
    await until("the worker to exit", () =>
      alive(worker.pid) ? undefined : true,
    );
    // A pid the registry names that is not a worker's command is left alone.
    expect(alive(bystander.pid)).toBe(true);

    // Later polls log but never stop again.
    await Bun.sleep(500);
    expect(named("spend.stopped")()).toHaveLength(1);
    expect(named("spend.cap_reached")()).toHaveLength(1);

    guard.kill("SIGTERM");
    expect(await guard.exited).toBe(0);
    expect(events(log).at(-1)).toEqual({ event: "spend.guard_stopped" });
    ledger.close();
  } finally {
    for (const child of spawned) child.kill("SIGKILL");
    await fixture.cleanup();
  }
});

test("the guard refuses levels that cannot work", async () => {
  const bad = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      "scripts/spend-guard.ts",
      "--root",
      repository,
      "--warn-usd",
      "10",
      "--stop-usd",
      "8",
    ],
    { cwd: repository, stdout: "ignore", stderr: "pipe" },
  );
  expect(await bad.exited).not.toBe(0);
  expect(await new Response(bad.stderr).text()).toContain(
    "--warn-usd must be lower than --stop-usd",
  );
});
