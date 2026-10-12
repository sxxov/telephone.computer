import { expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readLines } from "../../support/api-process";
import { makeTempDir } from "../../support/tmp";

const CHILD = fileURLToPath(
  new URL("../../support/local-registry-child.ts", import.meta.url),
);
// Before the fix, two processes converting one fresh file to WAL failed about one round in three.
const ROUNDS = 12;
const REPLICAS = 2;

type Report = { event: string; listed?: number; errorClass?: string };

/** Starts a replica that opens the registry when the test writes `go`. */
function spawnReplica(root: string) {
  const child = Bun.spawn([process.execPath, "--no-env-file", CHILD, root], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "inherit",
  });
  const reports: Report[] = [];
  const ready = Promise.withResolvers<void>();
  const output = readLines(child.stdout, (line) => {
    const report = JSON.parse(line) as Report;
    reports.push(report);
    if (report.event === "ready") ready.resolve();
  });
  return {
    ready: Promise.race([
      ready.promise,
      output.then(() => {
        throw new Error("Replica exited before it was ready");
      }),
    ]),
    go: () => {
      void child.stdin.write("go\n");
      void child.stdin.end();
    },
    done: async () => {
      await Promise.all([child.exited, output]);
      return reports.slice(1);
    },
  };
}

test("replicas opening one fresh registry at once all open it and share its rows", async () => {
  const root = await makeTempDir("telephone-computer-registry-");
  try {
    for (let round = 0; round < ROUNDS; round++) {
      const registry = join(root, `round-${round}`);
      const replicas = Array.from({ length: REPLICAS }, () =>
        spawnReplica(registry),
      );
      await Promise.all(replicas.map((replica) => replica.ready));
      for (const replica of replicas) replica.go();
      const reports = await Promise.all(
        replicas.map((replica) => replica.done()),
      );
      expect(reports.flat().map((report) => report.event)).toEqual(
        Array.from({ length: REPLICAS }, () => "opened"),
      );
      // Each replica lists at least its own machine; the last to list sees both.
      const listed = reports.flat().map((report) => report.listed ?? 0);
      expect(Math.min(...listed)).toBeGreaterThanOrEqual(1);
      expect(Math.max(...listed)).toBe(REPLICAS);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 60_000);
