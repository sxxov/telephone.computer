import { workerMachineConfig } from "@server/api/adapters/worker-machine-config";
import { createLocalMachines } from "@server/api/adapters/local-machines";
import { errorFields } from "@server/common/platform/errors";
import { createLogger } from "@server/common/platform/logger";
import { fileURLToPath } from "node:url";

/**
 * One API replica's registry open: it reports `ready`, waits for `go` on
 * stdin so the test can release several processes at once, then opens the
 * shared registry, creates one machine and reports how many it lists.
 */
const root = process.argv[2];
if (root === undefined) throw new Error("Registry root required");
const logger = createLogger({ service: "test", strict: true, sink: () => {} });
const report = (line: r<Record<string, unknown>>) =>
  process.stdout.write(`${JSON.stringify(line)}\n`);
report({ event: "ready" });
for await (const chunk of Bun.stdin.stream()) {
  if (new TextDecoder().decode(chunk).includes("go")) break;
}
try {
  const signal = AbortSignal.timeout(10_000);
  const machines = createLocalMachines(
    {
      root,
      // Never spawned: this child only creates registry rows.
      entrypoint: fileURLToPath(import.meta.url),
      env: {},
    },
    logger,
  );
  const config = workerMachineConfig({
    image: "local",
    guest: { cpu_kind: "shared", cpus: 1, memory_mb: 1024 },
    port: 8080,
    env: {},
  });
  await machines.create(`pool-${process.pid}`, config, signal);
  report({ event: "opened", listed: (await machines.list(signal)).length });
} catch (error) {
  report({ event: "failed", ...errorFields(error) });
}
