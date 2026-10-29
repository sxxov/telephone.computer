import { posix } from "node:path";
import { CODE, type Graph } from "./graph.js";

const TEST_FILE = /\.(?:unit|db|e2e|scenario|live)\.test\.(?:[cm]?[jt]s|tsx)$/;

// Files that configure the build or the dependencies: a change reaches everything under them, whatever the graph says.
const CONFIG =
  /(?:^|\/)(?:package\.json|bun\.lock|tsconfig[^/]*\.json|[^/]*\.config\.[cm]?[jt]s|\.[^/]*rc(?:\.json)?|knip\.jsonc|eslint-suppressions\.json|Dockerfile)$/;

// Native code and media: no bun test runs them, so a change to one that no test reads selects nothing.
const DEVICE =
  /\.(?:swift|kt|kts|java|m|mm|h|plist|xml|gradle|properties|pbxproj|entitlements|strings|xcstrings|png|jpe?g|webp|gif|svg|ico|ttf|otf|woff2?|mp[34]|mov|wav|podspec|rb|sh)$/;

// The test that checks every contract schema against its committed snapshot finds the contracts by walking their folder
// and importing each by a name it builds, so no import reaches it: a change under the contracts selects it by path.
const CONTRACTS = "packages/common/contracts/";
const CONTRACT_SNAPSHOTS = "tests/common/contracts/snapshots.unit.test.ts";

export interface Selection {
  /** The test files to run, sorted. */
  tests: string[];
  /** Each selected test to the first changed file that selected it. */
  why: Map<string, string>;
  /** What the selection did not cover, one line each. */
  notes: string[];
}

/** The folder of tests that mirrors a file, for a change the graph cannot place. */
function mirroredFolder(path: string): string {
  const parts = path.split("/");
  if (parts[0] === "packages" && parts.length > 3)
    return `tests/${parts[1]}/${parts[2]}/`;
  if (parts[0] === "tests") return `${posix.dirname(path)}/`;
  if (parts[0] === "tooling" || path.startsWith("eslint.config."))
    return "tests/lint/";
  if (parts[0] === "deploy") return "tests/deploy/";
  if (parts[0] === "evals") return "tests/evals/";
  return "tests/scripts/";
}

const stemOf = (path: string): string => path.replace(CODE, "");

/** The files whose load closure holds one of the seeds: the seeds, and everything that imports them, at any depth. */
function reaching(graph: r<Graph>, seeds: readonly string[]): Set<string> {
  const seen = new Set(seeds);
  const queue = [...seeds];
  for (const file of queue)
    for (const importer of graph.loadedBy.get(file) ?? [])
      if (!seen.has(importer)) {
        seen.add(importer);
        queue.push(importer);
      }
  return seen;
}

/** What one changed file starts the search from: itself and its readers, or, for a deleted file, its importers. */
function seedsOf(graph: r<Graph>, file: string): string[] {
  if (!graph.files.has(file))
    return [...(graph.danglingBy.get(stemOf(file)) ?? [])];
  return [file, ...(graph.readBy.get(file) ?? [])];
}

/** What a changed file that no test reached still asks for: the mirrored folder, a note, or (a covered file) nothing. */
function fallback(
  graph: r<Graph>,
  file: string,
  hits: number,
): "mirror" | "device" | "uncovered" | "covered" {
  const present = graph.files.has(file);
  if (CONFIG.test(file)) return "mirror";
  if (hits > 0) return "covered";
  if (present && DEVICE.test(file)) return "device";
  const placed = present && CODE.test(file) && !file.startsWith("tests/");
  return placed ? "uncovered" : "mirror";
}

export function selectAffected(
  graph: r<Graph>,
  changed: readonly string[],
): Selection {
  const tests = [...graph.files].filter((path) => TEST_FILE.test(path)).sort();
  const why = new Map<string, string>();
  const notes: string[] = [];
  const pick = (found: Iterable<string>, file: string): number => {
    let count = 0;
    for (const test of found) {
      count += 1;
      if (!why.has(test)) why.set(test, file);
    }
    return count;
  };
  for (const file of changed) {
    if (/\.md$/.test(file) || file.startsWith("docs/")) continue;
    if (file.endsWith(".go")) {
      notes.push(`go test ./${posix.dirname(file)}/... (a Go file changed)`);
      continue;
    }
    if (file.startsWith(CONTRACTS) && tests.includes(CONTRACT_SNAPSHOTS))
      pick([CONTRACT_SNAPSHOTS], file);
    const reached = reaching(graph, seedsOf(graph, file));
    const hits = pick(
      tests.filter((test) => reached.has(test)),
      file,
    );
    const next = fallback(graph, file, hits);
    if (next === "device")
      notes.push(
        `no test reads ${file} (device code: the device run covers it)`,
      );
    else if (next === "uncovered")
      notes.push(`no test reaches ${file} (typecheck and lint cover it)`);
    else if (next === "mirror") {
      const folder = mirroredFolder(file);
      const mirrored = pick(
        tests.filter((test) => test.startsWith(folder)),
        file,
      );
      const reason = graph.files.has(file) ? "cannot be placed" : "was deleted";
      if (mirrored === 0)
        notes.push(`${file} ${reason}; ${folder} has no tests`);
    }
  }
  return { tests: [...why.keys()].sort(), why, notes: [...new Set(notes)] };
}
