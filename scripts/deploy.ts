import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { spawnCommand } from "./deploy/backend/exec";
import { helpText, parseFlags } from "./deploy/flags";
import { terminalIo } from "./deploy/prompt";
import { runCli } from "./deploy/run";
import { freeBytesAt } from "./deploy/tools";

// `npm run deploy` (or `bun run deploy`): the interactive deploy for staging or production, from the cloud names and
// credentials to the backend and the app builds. Every question has a flag (`--help` lists them by step) and `--yes`
// takes the default of the rest, so it also runs with nobody at the keyboard. `--dry-run` asks everything but creates
// and builds nothing. The checklist it follows is deploy/checklist.md.

const repository = fileURLToPath(new URL("../", import.meta.url));

const flags = parseFlags(Bun.argv.slice(2));
if (typeof flags === "string") {
  console.error(`${flags}\nRun with --help to list the flags.`);
  process.exit(2);
}
if (flags.help === true) {
  console.log(helpText());
  process.exit(0);
}

const io = terminalIo();
const env = flags.env;
const code = await runCli({
  args: {
    dryRun: flags["dry-run"] === true,
    kind: env === "staging" || env === "production" ? env : undefined,
    flags,
  },
  io,
  interactive: process.stdin.isTTY === true,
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
