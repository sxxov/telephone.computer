import { join } from "node:path";
import { availableParallelism } from "node:os";

export interface TestTarget {
  path: string;
  /** Runs alone, after the others (tests/exclusive.json). */
  exclusive: boolean;
}

interface Outcome {
  path: string;
  ok: boolean;
  pass: number;
  fail: number;
  seconds: number;
  output: string;
}

export interface RunSummary {
  files: number;
  failed: string[];
  pass: number;
  fail: number;
  retried: string[];
}

export function jobCount(override: string | undefined): number {
  const asked = Number(override);
  if (override !== undefined && Number.isSafeInteger(asked) && asked > 0)
    return asked;
  return Math.max(2, Math.min(6, Math.floor(availableParallelism() / 2)));
}

// The last count wins: a test that runs bun on a fixture prints that run's counts before its own.
const countOf = (output: string, word: string): number =>
  Number(
    [...output.matchAll(new RegExp(`^\\s*(\\d+) ${word}$`, "gm"))].at(
      -1,
    )?.[1] ?? 0,
  );

/** One test file in a bun process of its own, as the merge gate runs it. */
async function runOne(root: string, path: string): Promise<Outcome> {
  const started = performance.now();
  const child = Bun.spawn(
    [process.execPath, "--no-env-file", "test", join(root, path)],
    { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe" },
  );
  const [out, err, exit] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  const output = `${out}${err}`;
  return {
    path,
    ok: exit === 0,
    pass: countOf(output, "pass"),
    fail: countOf(output, "fail"),
    seconds: (performance.now() - started) / 1000,
    output,
  };
}

function report(outcome: r<Outcome>, label: string): void {
  const counts = `${outcome.pass} pass`;
  console.log(
    `${label} ${outcome.seconds.toFixed(1)}s ${counts} ${outcome.path}`,
  );
  if (!outcome.ok)
    console.log(outcome.output.split("\n").slice(-60).join("\n"));
}

/** Runs each file alone, `jobs` at a time and the exclusive ones last; a file that fails under load runs once more alone. */
export async function runAlone(
  root: string,
  targets: readonly TestTarget[],
  jobs: number,
): Promise<RunSummary> {
  const parallel = targets.filter((target) => !target.exclusive);
  const exclusive = targets.filter((target) => target.exclusive);
  const done: Outcome[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < parallel.length) {
      const target = parallel[next];
      next += 1;
      if (target === undefined) return;
      const outcome = await runOne(root, target.path);
      done.push(outcome);
      if (outcome.ok) report(outcome, "ok  ");
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(jobs, parallel.length) }, worker),
  );
  for (const target of exclusive) {
    const outcome = await runOne(root, target.path);
    done.push(outcome);
    if (outcome.ok) report(outcome, "ok  ");
  }
  const retried: string[] = [];
  const failed: string[] = [];
  const final = new Map(done.map((one) => [one.path, one]));
  for (const outcome of done.filter((one) => !one.ok)) {
    const again = await runOne(root, outcome.path);
    final.set(again.path, again);
    if (again.ok) retried.push(again.path);
    else failed.push(again.path);
    report(again, again.ok ? "RETRIED-PASS" : "FAIL");
  }
  const results = [...final.values()];
  return {
    files: results.length,
    failed,
    pass: results.reduce((sum, one) => sum + one.pass, 0),
    fail: results.reduce((sum, one) => sum + one.fail, 0),
    retried,
  };
}
