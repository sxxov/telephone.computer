import { closeSync, openSync } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { AppError } from "@server/common/platform/errors";
import { makeTempDir } from "../tests/support/tmp.js";
import type { TestFile } from "./test-selection.js";

interface Counts {
  pass: number;
  fail: number;
  expect: number;
  skip: number;
  todo: number;
}

interface FileResult extends Counts {
  path: string;
  exit: number;
  durationMs: number;
  footerValid: boolean;
}

function countRow(rows: string, pattern: string): number {
  return Number(
    new RegExp(`^\\s*(\\d+) ${pattern}$`, "m").exec(rows)?.[1] ?? 0,
  );
}

function outerCounts(output: string): Counts | undefined {
  const events = output.matchAll(
    /^bun test v[^\n]*|^((?:\s*\d+ (?:pass|fail|skip|todo|expect\(\) calls)\s*\n)+)\s*Ran (\d+) tests? across (\d+) files?\./gm,
  );
  let depth = 0;
  let counts: Counts | undefined;
  for (const event of events) {
    if (event[0].startsWith("bun test v")) {
      depth += 1;
      continue;
    }
    if (depth === 1) {
      const rows = event[1] ?? "";
      const pass = countRow(rows, "pass");
      const fail = countRow(rows, "fail");
      const skip = countRow(rows, "skip");
      const todo = countRow(rows, "todo");
      const expect = countRow(rows, "expect\\(\\) calls");
      counts =
        pass + fail + skip + todo === Number(event[2]) && Number(event[3]) === 1
          ? { pass, fail, skip, todo, expect }
          : undefined;
    }
    depth -= 1;
  }
  return depth === 0 ? counts : undefined;
}

async function runFile(
  file: r<TestFile>,
  directory: string,
  inherited: r<NodeJS.ProcessEnv>,
  live: boolean,
): Promise<FileResult> {
  const started = performance.now();
  const temporary = await makeTempDir("telephone-computer-test-file-");
  try {
    const outputPath = join(temporary, "output.log");
    const descriptor = openSync(outputPath, "w");
    let exit: number;
    try {
      const child = Bun.spawn(
        [
          process.execPath,
          ...(live ? [] : ["--no-env-file"]),
          "test",
          resolve(directory, file.path),
        ],
        {
          cwd: directory,
          stdin: "inherit",
          stdout: descriptor,
          stderr: descriptor,
          env: { ...inherited, TEST_TMP: temporary },
        },
      );
      exit = await child.exited;
    } catch (cause) {
      throw new AppError("test_file_output_failed", {
        cause,
      });
    } finally {
      closeSync(descriptor);
    }
    const output = await readFile(outputPath, "utf8");
    process.stderr.write(output);
    const counts = outerCounts(output);
    const result = {
      path: file.path,
      ...(counts ?? { pass: 0, fail: 0, expect: 0, skip: 0, todo: 0 }),
      exit: exit !== 0 ? exit : counts === undefined || counts.fail > 0 ? 1 : 0,
      durationMs: performance.now() - started,
      footerValid: counts !== undefined,
    };
    console.log(JSON.stringify({ event: "test_file", ...result }));
    return result;
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

export async function runFiles(
  files: r<readonly TestFile[]>,
  directory: string,
  env: r<NodeJS.ProcessEnv>,
  workers: number,
  live: boolean,
): Promise<number> {
  const started = performance.now();
  const parallel = files.filter((file) => file.exclusiveReason === undefined);
  const exclusive = files.filter((file) => file.exclusiveReason !== undefined);
  const results: FileResult[] = [];
  let index = 0;
  async function worker(): Promise<void> {
    while (index < parallel.length) {
      const file = parallel[index++];
      if (file === undefined) throw new Error("Missing selected test file");
      results.push(await runFile(file, directory, env, live));
    }
  }
  const outcomes = await Promise.allSettled(
    Array.from({ length: Math.min(workers, parallel.length) }, worker),
  );
  const failure = outcomes.find((outcome) => outcome.status === "rejected");
  if (failure?.status === "rejected")
    throw new AppError("test_worker_failed", { cause: failure.reason });
  for (const file of exclusive) {
    console.log(
      JSON.stringify({
        event: "test_exclusive",
        path: file.path,
        reason: file.exclusiveReason,
      }),
    );
    results.push(await runFile(file, directory, env, live));
  }
  const pass = results.reduce((sum, result) => sum + result.pass, 0);
  const fail = results.reduce((sum, result) => sum + result.fail, 0);
  const expect = results.reduce((sum, result) => sum + result.expect, 0);
  const skip = results.reduce((sum, result) => sum + result.skip, 0);
  const todo = results.reduce((sum, result) => sum + result.todo, 0);
  const exit = results.some((result) => result.exit !== 0) ? 1 : 0;
  console.log(
    JSON.stringify({
      event: "test_total",
      files: results.length,
      pass,
      fail,
      expect,
      skip,
      todo,
      workers,
      durationMs: performance.now() - started,
      exit,
    }),
  );
  return exit;
}
