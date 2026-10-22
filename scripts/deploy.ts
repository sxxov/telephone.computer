import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { spawnCommand } from "./deploy/backend/exec";
import { terminalIo } from "./deploy/prompt";
import { runCli } from "./deploy/run";
import { freeBytesAt } from "./deploy/tools";

// `npm run deploy` (or `bun run deploy`): the interactive deploy for staging or production, from the cloud names and
// credentials to the backend and the app builds. `--dry-run` asks everything but creates and builds nothing;
// `--env staging|production` skips the first question. The checklist it follows is deploy/checklist.md.

const USAGE = `Usage: npm run deploy [-- --env staging|production] [-- --dry-run]
Deploys telephone.computer step by step: it checks this Mac, asks for the cloud names and every key (explaining how
to get each one), deploys the backend to Fly.io and Turso, and builds the Android and iOS apps.
  --env       staging or production; without it, the first question asks
  --dry-run   ask everything and save the answers, but create nothing and build nothing; print what would run
The step-by-step checklist is deploy/checklist.md.`;

const repository = fileURLToPath(new URL("../", import.meta.url));

/** The command line, or why it is wrong (an unknown flag, a missing value). */
function options() {
  try {
    return parseArgs({
      args: Bun.argv.slice(2),
      options: {
        "dry-run": { type: "boolean", default: false },
        env: { type: "string" },
        help: { type: "boolean", default: false },
      },
      strict: true,
    }).values;
  } catch (error) {
    if (error instanceof TypeError) return error.message;
    throw error;
  }
}

const values = options();
if (typeof values === "string" || values.help) {
  console.error(typeof values === "string" ? `${values}\n${USAGE}` : USAGE);
  process.exit(typeof values === "string" ? 2 : 0);
}
const kind = values.env;
if (kind !== undefined && kind !== "staging" && kind !== "production") {
  console.error(`--env is staging or production\n${USAGE}`);
  process.exit(2);
}

const io = terminalIo();
const code = await runCli({
  args: { dryRun: values["dry-run"], kind },
  io,
  spawn: spawnCommand,
  // `init` is the readonly request description; fetch declares a mutable RequestInit and does not write it.
  http: (url, init) => fetch(url, init as Parameters<typeof fetch>[1]),
  repo: repository,
  home: homedir(),
  env: process.env,
  now: () => new Date(),
  freeBytes: freeBytesAt(repository),
});
io.close();
process.exit(code);
