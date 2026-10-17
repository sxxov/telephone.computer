import { fileURLToPath } from "node:url";
import { parseDeployArgs, USAGE } from "./deploy-staging/args";
import { writeStagingConfigs } from "./deploy-staging/configs";
import { spawnCommand } from "./deploy-staging/exec";
import { runDeploy } from "./deploy-staging/run";

// Deploys the staging environment on Fly and Turso (plan064 P4-02, C133). Idempotent, named steps; `--dry-run`
// prints every command and runs none. It touches only apps and databases named telephone-computer-staging-*, uses the
// owner's own `fly` and `turso` logins, and never prints a secret. Usage and the runbook: deploy/staging/README.md.

const repository = fileURLToPath(new URL("../", import.meta.url));
const parsed = parseDeployArgs(Bun.argv.slice(2), repository);

if (parsed.kind === "usage") {
  console.error(`${parsed.message}\n${USAGE}`);
  process.exit(2);
}
if (parsed.kind === "write-configs") {
  for (const file of writeStagingConfigs(repository)) console.log(file);
  process.exit(0);
}
process.exit(
  await runDeploy({
    args: parsed.args,
    spawn: spawnCommand,
    // `init` is the readonly request description of HttpInit; fetch declares a mutable RequestInit and does not write it.
    http: (url, init) => fetch(url, init as Parameters<typeof fetch>[1]),
    print: (line) => console.log(line),
  }),
);
