import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildGraph } from "./affected/graph.js";
import { changedFiles, repoFiles } from "./affected/git.js";
import { jobCount, runAlone, type TestTarget } from "./affected/run.js";
import { selectAffected } from "./affected/select.js";
import { selectFiles } from "./test-selection.js";

const USAGE =
  "Usage: bun run test:affected [--base <ref>] [--list] [--why] [--whole-barrels] [files...]";

interface Options {
  base: string;
  list: boolean;
  why: boolean;
  wholeBarrels: boolean;
  files: string[];
}

function parseArguments(args: readonly string[]): Options {
  const options: Options = {
    base: "main",
    list: false,
    why: false,
    wholeBarrels: false,
    files: [],
  };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? "";
    if (arg === "--list") options.list = true;
    else if (arg === "--why") options.why = true;
    else if (arg === "--whole-barrels") options.wholeBarrels = true;
    else if (arg === "--base") {
      const base = args[index + 1];
      if (base === undefined) throw new Error(USAGE);
      options.base = base;
      index += 1;
    } else if (arg.startsWith("--base=")) options.base = arg.slice(7);
    else if (arg.startsWith("-")) throw new Error(USAGE);
    else options.files.push(arg.replace(/^\.\//, ""));
  }
  return options;
}

const started = performance.now();
const options = parseArguments(process.argv.slice(2));
const root = process.cwd();
const changed =
  options.files.length > 0 ? options.files : changedFiles(root, options.base);
const graph = buildGraph(
  repoFiles(root),
  (path) => readFileSync(join(root, path), "utf8"),
  options.wholeBarrels,
);
const selection = selectAffected(graph, changed);
const runnable = new Map(
  (await selectFiles(root, "default")).map((file) => [file.path, file]),
);
const targets: TestTarget[] = selection.tests.flatMap((path) => {
  const file = runnable.get(path);
  return file === undefined
    ? []
    : [{ path, exclusive: file.exclusiveReason !== undefined }];
});
const skipped = selection.tests.filter((path) => !runnable.has(path));
const seconds = (since: number): string =>
  ((performance.now() - since) / 1000).toFixed(1);

for (const target of targets)
  console.log(
    options.why
      ? `${target.path}  <- ${selection.why.get(target.path)}`
      : target.path,
  );
const summary = `affected: ${targets.length} test files of ${runnable.size} (${changed.length} changed files, selected in ${seconds(started)}s)`;
const notes = [
  ...selection.notes,
  ...(skipped.length > 0
    ? [
        `not run (scenario, live or quarantined; use bun run test:scenario): ${skipped.join(", ")}`,
      ]
    : []),
];
if (options.list) {
  for (const note of notes) console.error(note);
  console.error(summary);
  process.exit(0);
}
console.log(summary);
for (const note of notes) console.log(note);
const ran = performance.now();
const result = await runAlone(
  root,
  targets,
  jobCount(process.env.AFFECTED_JOBS),
);
console.log(
  `files=${result.files} pass=${result.pass} fail=${result.fail} retried=${result.retried.length} failed=${result.failed.length} seconds=${seconds(ran)} total=${seconds(started)}`,
);
process.exit(result.failed.length > 0 ? 1 : 0);
