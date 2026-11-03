import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import {
  appendFile,
  chmod,
  mkdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { type } from "arktype";
import { makeTempDir } from "../support/tmp.js";

const runner = new URL("../../scripts/test.ts", import.meta.url).pathname;
const Total = type({
  event: "'test_total'",
  files: "number",
  pass: "number",
  fail: "number",
  expect: "number",
  exit: "number",
});

async function repository(
  run: r<(directory: string) => Promise<void>>,
): Promise<void> {
  const directory = await makeTempDir("telephone-computer-test-runner-");
  try {
    await mkdir(join(directory, "tests"));
    await writeFile(join(directory, "tests/quarantine.json"), "[]\n");
    await writeFile(join(directory, "tests/exclusive.json"), "{}\n");
    execFileSync("git", ["init", "--quiet", directory]);
    await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function run(
  directory: string,
  selection: string,
  env: r<Record<string, string>> = {},
): Promise<{ exit: number; stdout: string; stderr: string }> {
  const child = Bun.spawn(
    [process.execPath, "--no-env-file", runner, selection],
    {
      cwd: directory,
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, TEST_WORKERS: "2", ...env },
    },
  );
  const [stdout, stderr, exit] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { exit, stdout, stderr };
}

function total(stdout: string): typeof Total.infer {
  const line = stdout
    .split("\n")
    .find((value) => value.startsWith('{"event":"test_total"'));
  if (line === undefined) throw new Error("Missing runner summary");
  return Total.assert(JSON.parse(line));
}

async function caseFile(
  directory: string,
  file: string,
  body = "",
): Promise<void> {
  await writeFile(
    join(directory, "tests", file),
    `import { test } from "bun:test";\ntest(${JSON.stringify(file)}, async () => { ${body} });\n`,
  );
}

// spawns the test runner; Bun's 5 s default is not part of the behaviour under test
test("runner default selection is unit, db and e2e without live or scenario", async () => {
  await repository(async (directory: string) => {
    for (const tier of ["unit", "db", "e2e", "scenario", "live"]) {
      await caseFile(directory, `selection.${tier}.test.ts`);
    }
    await appendFile(
      join(directory, "tests/selection.unit.test.ts"),
      'test.skip("selection skipped case", () => {});\n',
    );
    const result = await run(directory, "default");
    expect(result.exit).toBe(0);
    expect(total(result.stdout)).toMatchObject({
      files: 3,
      pass: 3,
      fail: 0,
      exit: 0,
      skip: 1,
    });
    expect(result.stderr).not.toContain("selection.live.test.ts:");
    expect(result.stderr).not.toContain("selection.scenario.test.ts:");
    expect((await run(directory, "slow")).exit).not.toBe(0);
  });
}, 30_000);

// spawns the test runner; Bun's 5 s default is not part of the behaviour under test
test("runner failure and missing outer footer remain failures while other files drain", async () => {
  await repository(async (directory: string) => {
    await caseFile(directory, "nested.child.test.ts");
    const nested =
      'const child = Bun.spawnSync([process.execPath, "--no-env-file", "test", new URL("./nested.child.test.ts", import.meta.url).pathname], { stdout: "inherit", stderr: "inherit" }); if (child.exitCode !== 0) throw new Error("nested fixture failed");';
    await caseFile(directory, "accepted.unit.test.ts", nested);
    await writeFile(
      join(directory, "tests/failed.unit.test.ts"),
      'import { test } from "bun:test"; test("fails", () => { throw new Error("expected runner failure"); });\n',
    );
    const failed = await run(directory, "unit");
    expect(failed.exit).not.toBe(0);
    expect(total(failed.stdout)).toMatchObject({
      files: 2,
      pass: 1,
      fail: 1,
      exit: 1,
    });
    await rm(join(directory, "tests/failed.unit.test.ts"));
    await writeFile(
      join(directory, "tests/missing.unit.test.ts"),
      `${nested}\nprocess.exit(0);\n`,
    );
    const missing = await run(directory, "unit");
    expect(missing.exit).not.toBe(0);
    expect(total(missing.stdout)).toMatchObject({ files: 2, pass: 1, exit: 1 });
    expect(missing.stdout).toContain('"footerValid":false');
  });
}, 30_000);

// spawns the test runner; Bun's 5 s default is not part of the behaviour under test
test("runner uses two file workers and keeps cases within each file serial", async () => {
  await repository(async (directory: string) => {
    const waiting: Array<() => void> = [];
    const active = new Set<string>();
    let maximum = 0;
    let finished = 0;
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(request: Request) {
        const url = new URL(request.url);
        if (url.pathname === "/finish") {
          active.delete(url.searchParams.get("file") ?? "");
          finished += 1;
          return new Response();
        }
        active.add(url.searchParams.get("file") ?? "");
        maximum = Math.max(maximum, active.size);
        if (finished >= 2) return new Response();
        const { promise, resolve } = Promise.withResolvers<void>();
        waiting.push(resolve);
        if (waiting.length === 2) for (const release of waiting) release();
        await promise;
        return new Response();
      },
    });
    try {
      for (const file of ["a", "b", "c"]) {
        const origin = `http://127.0.0.1:${server.port}`;
        await writeFile(
          join(directory, `tests/${file}.unit.test.ts`),
          `import { expect, test } from "bun:test";
let firstDone = false;
test("${file} first", async () => {
  await fetch("${origin}/start?file=${file}");
  await fetch("${origin}/finish?file=${file}");
  firstDone = true;
});
test("${file} second", () => expect(firstDone).toBe(true));\n`,
        );
      }
      const result = await run(directory, "unit");
      expect(result.exit).toBe(0);
      expect(total(result.stdout)).toMatchObject({
        files: 3,
        pass: 6,
        fail: 0,
      });
      expect(maximum).toBe(2);
      expect(finished).toBe(3);
    } finally {
      await server.stop(true);
    }
  });
}, 30_000);

// spawns the test runner; Bun's 5 s default is not part of the behaviour under test
test("runner reports an explicit exclusive reason and runs it after the parallel batch", async () => {
  await repository(async (directory: string) => {
    let completed = 0;
    let exclusiveAfterBatch = false;
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(request: Request) {
        if (new URL(request.url).pathname === "/exclusive")
          exclusiveAfterBatch = completed === 2;
        else completed += 1;
        return new Response();
      },
    });
    try {
      const origin = `http://127.0.0.1:${server.port}`;
      for (const file of ["a.unit.test.ts", "b.unit.test.ts"]) {
        await caseFile(directory, file, `await fetch("${origin}/done");`);
      }
      await caseFile(
        directory,
        "exclusive.unit.test.ts",
        `await fetch("${origin}/exclusive");`,
      );
      const reason = "Synthetic shared resource verifies exclusive scheduling.";
      await writeFile(
        join(directory, "tests/exclusive.json"),
        JSON.stringify({ "tests/exclusive.unit.test.ts": reason }),
      );
      const result = await run(directory, "unit");
      expect(result.exit).toBe(0);
      expect(total(result.stdout)).toMatchObject({
        files: 3,
        pass: 3,
        fail: 0,
      });
      expect(exclusiveAfterBatch).toBe(true);
      expect(result.stdout).toContain(reason);
    } finally {
      await server.stop(true);
    }
  });
}, 30_000);

// spawns the runner; the moved discovery roots are exercised through its CLI
test("runner discovers mirrored tests and package-local tests under the new layout", async () => {
  await repository(async (directory: string) => {
    const paths = [
      "tests/common/contracts/layout.unit.test.ts",
      "tests/server/common/jobs/layout.unit.test.ts",
      "tests/server/api/layout.unit.test.ts",
      "tests/client/messenger/layout.unit.test.ts",
      "packages/server/api/src/layout.unit.test.ts",
    ];
    for (const path of paths) {
      await mkdir(join(directory, path, ".."), { recursive: true });
      await writeFile(
        join(directory, path),
        'import { test } from "bun:test"; test("layout", () => {});\n',
      );
    }
    const result = await run(directory, "unit");
    expect(result.exit).toBe(0);
    expect(total(result.stdout)).toMatchObject({
      files: paths.length,
      pass: paths.length,
      fail: 0,
    });
    for (const path of paths) expect(result.stdout).toContain(path);
  });
}, 30_000);

// spawns the runner with a fake GO_BIN; the real suite runs in `bun run ci`
test("runner go selection runs the connector runtime suite offline, once per tag set, through GO_BIN", async () => {
  await repository(async (directory: string) => {
    const module = join(
      directory,
      "packages/client/messenger/modules/connector-runtime/go",
    );
    await mkdir(module, { recursive: true });
    const record = join(directory, "go-record.txt");
    const fakeGo = join(directory, "fake-go");
    // One block of six lines per run: directory, arguments, toolchain, proxy,
    // flags and the dotenv canary. FAKE_GO_EXIT is the exit of the tag set that
    // matches FAKE_GO_FAIL_TAGS (every set when that is empty).
    await writeFile(
      fakeGo,
      '#!/bin/sh\nprintf \'%s\\n\' "$(pwd -P)" "$*" "$GOTOOLCHAIN" "$GOPROXY" "$GOFLAGS" "${ENV_CANARY-unset}" >> "$FAKE_GO_RECORD"\ncase "$*" in *"$FAKE_GO_FAIL_TAGS"*) exit "$FAKE_GO_EXIT";; esac\nexit 0\n',
    );
    await chmod(fakeGo, 0o755);
    await writeFile(join(directory, ".env"), "ENV_CANARY=fabricated\n");
    const env = {
      GO_BIN: fakeGo,
      GOTOOLCHAIN: "auto",
      GOPROXY: "https://proxy.example",
      GOFLAGS: "-mod=mod",
      ENV_CANARY: "fabricated",
      FAKE_GO_RECORD: record,
    };
    const block = (tags: string) => [
      realpathSync(module),
      `test -tags ${tags} ./...`,
      "local",
      "off",
      "-mod=readonly",
      "unset",
    ];
    const expected = [
      ...block("sqlite_fts5"),
      ...block("sqlite_fts5 fakeconnector"),
      ...block("sqlite_fts5 recorder"),
      "",
    ];
    const passed = await run(directory, "go", {
      ...env,
      FAKE_GO_EXIT: "0",
      FAKE_GO_FAIL_TAGS: "no set",
    });
    expect(passed.exit).toBe(0);
    expect((await readFile(record, "utf8")).split("\n")).toEqual(expected);
    expect(passed.stdout).toContain('"event":"go_test"');
    expect(passed.stdout).toContain('"tags":"sqlite_fts5 fakeconnector"');
    // The fake-source set fails alone: every set still ran, and the exit is its.
    await rm(record);
    const taggedFailed = await run(directory, "go", {
      ...env,
      FAKE_GO_EXIT: "3",
      FAKE_GO_FAIL_TAGS: "fakeconnector",
    });
    expect(taggedFailed.exit).toBe(3);
    expect((await readFile(record, "utf8")).split("\n")).toEqual(expected);
    expect(taggedFailed.stdout).toContain('"exit":3');
    // The first set failing does not stop the others, and the first exit wins.
    await rm(record);
    const bothFailed = await run(directory, "go", {
      ...env,
      FAKE_GO_EXIT: "4",
      FAKE_GO_FAIL_TAGS: "sqlite_fts5",
    });
    expect(bothFailed.exit).toBe(4);
    expect((await readFile(record, "utf8")).split("\n")).toEqual(expected);
  });
}, 30_000);
