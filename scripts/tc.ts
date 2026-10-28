import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildConfig } from "./tc/config";
import { realHost } from "./tc/host-real";
import { main } from "./tc/main";

// The dev CLI (C149): bun tc --help. Metro and dev clients, captures, devices, the gate, merges, the e2e stack.
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// Worktrees share the main checkout's git-ignored scratch folder: its git dir is the common one.
const mainRoot = dirname(
  execFileSync(
    "git",
    ["rev-parse", "--path-format=absolute", "--git-common-dir"],
    {
      cwd: repoRoot,
      encoding: "utf8",
    },
  ).trim(),
);
const config = buildConfig(repoRoot, mainRoot, process.env);
const host = realHost();
process.exitCode = await main(process.argv.slice(2), (flags) => ({
  host,
  config,
  flags,
  env: process.env,
  tty: Boolean(process.stdin.isTTY),
  out: (line) => console.log(line),
  err: (line) => console.error(line),
}));
