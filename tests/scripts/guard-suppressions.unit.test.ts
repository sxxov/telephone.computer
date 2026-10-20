import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  checkSuppressions,
  loadGuardSnapshot,
  type GuardSnapshot,
} from "../../scripts/guard.js";
import { makeTempDir } from "../support/tmp.js";

const path = "eslint-suppressions.json";
const screen = "packages/client/messenger/src/features/groups/screens/A.tsx";
const moved = "packages/client/messenger/src/features/groups/screens/B.tsx";
const imports = "telephone.computer/ui/allowed-imports";
const styles = "telephone.computer/ui/no-style";
const entrypoint = resolve(import.meta.dir, "../../scripts/guard.ts");

function file(counts: r<Record<string, Record<string, number>>>): string {
  return JSON.stringify(
    Object.fromEntries(
      Object.entries(counts).map(([name, rules]) => [
        name,
        Object.fromEntries(
          Object.entries(rules).map(([rule, count]) => [rule, { count }]),
        ),
      ]),
    ),
  );
}

function snapshot(
  base: string | undefined,
  current: string | undefined,
  renames: r<ReadonlyMap<string, string>> = new Map(),
): GuardSnapshot {
  return {
    files: current === undefined ? {} : { [path]: current },
    tracked: [],
    ratchetBase: "{}",
    renames,
    responseBase: undefined,
    suppressionsBase: base,
    runtimeVersion: Bun.version,
    today: "2026-10-21",
  };
}

const base = file({ [screen]: { [imports]: 3, [styles]: 2 } });

test("a suppression count that stays or shrinks passes", () => {
  expect(checkSuppressions(snapshot(base, base))).toEqual([]);
  expect(
    checkSuppressions(
      snapshot(base, file({ [screen]: { [imports]: 2, [styles]: 2 } })),
    ),
  ).toEqual([]);
  expect(
    checkSuppressions(snapshot(base, file({ [screen]: { [imports]: 1 } }))),
  ).toEqual([]);
  expect(checkSuppressions(snapshot(base, "{}"))).toEqual([]);
  expect(checkSuppressions(snapshot(base, undefined))).toEqual([]);
});

test("a grown count fails and names the file and the rule", () => {
  const grown = file({ [screen]: { [imports]: 4, [styles]: 2 } });
  const issues = checkSuppressions(snapshot(base, grown));
  expect(issues).toHaveLength(1);
  expect(issues[0]).toMatchObject({ check: 10, path: screen });
  expect(issues[0]?.reason).toContain(imports);
  expect(issues[0]?.reason).toContain("3 in the base, 4 now");
});

test("a new file or a new rule in a known file counts as growth", () => {
  const newFile = file({
    [screen]: { [imports]: 3, [styles]: 2 },
    [moved]: { [styles]: 1 },
  });
  expect(
    checkSuppressions(snapshot(base, newFile)).map((issue) => issue.path),
  ).toEqual([moved]);
  const newRule = file({
    [screen]: {
      [imports]: 3,
      [styles]: 2,
      "telephone.computer/ui/no-native-ui": 1,
    },
  });
  const issues = checkSuppressions(snapshot(base, newRule));
  expect(issues).toHaveLength(1);
  expect(issues[0]?.reason).toContain("telephone.computer/ui/no-native-ui");
});

test("a renamed file carries its counts and cannot grow them", () => {
  const renames = new Map([[screen, moved]]);
  const same = file({ [moved]: { [imports]: 3, [styles]: 2 } });
  expect(checkSuppressions(snapshot(base, same, renames))).toEqual([]);
  const grown = file({ [moved]: { [imports]: 3, [styles]: 3 } });
  const issues = checkSuppressions(snapshot(base, grown, renames));
  expect(issues).toHaveLength(1);
  expect(issues[0]).toMatchObject({ path: moved });
  expect(checkSuppressions(snapshot(base, same))).toHaveLength(2);
});

test("a base without the file lets the tree that introduces it pass", () => {
  expect(checkSuppressions(snapshot(undefined, base))).toEqual([]);
});

test("a malformed suppressions file fails in the tree or the base", () => {
  for (const bad of [
    "{",
    "[]",
    JSON.stringify({ [screen]: [] }),
    JSON.stringify({ [screen]: { [imports]: {} } }),
    JSON.stringify({ [screen]: { [imports]: { count: 0 } } }),
    JSON.stringify({ [screen]: { [imports]: { count: "2" } } }),
  ]) {
    expect(checkSuppressions(snapshot(base, bad))).toHaveLength(1);
    expect(checkSuppressions(snapshot(bad, base))).toHaveLength(1);
  }
});

async function repository(
  run: r<(root: string) => void>,
  committed: string,
): Promise<void> {
  const root = await makeTempDir("telephone-computer-guard-suppressions-");
  try {
    const files: Record<string, string> = {
      "package.json": JSON.stringify({ packageManager: `bun@${Bun.version}` }),
      "tooling/legacy-files.json": JSON.stringify({ shape: [], safety: {} }),
      "tests/quarantine.json": "[]",
      ".env.example": "EXAMPLE_KEY=placeholder\n",
      [path]: committed,
    };
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(resolve(root, name)), { recursive: true });
      writeFileSync(resolve(root, name), text);
    }
    const git = (args: r<readonly string[]>) =>
      execFileSync("git", args, { cwd: root, stdio: "ignore" });
    git(["init", "-q"]);
    git(["add", "--all"]);
    git([
      "-c",
      "user.name=Guard test",
      "-c",
      "user.email=guard@example.invalid",
      "commit",
      "-qm",
      "Create suppressions test tree",
    ]);
    run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

// spawns the guard; Bun's 5 s default is not part of the behaviour under test
test("the guard reads the committed file as its base and fails the CLI when a count grows", async () => {
  await repository((root) => {
    const guard = () =>
      Bun.spawnSync([process.execPath, "--no-env-file", entrypoint], {
        cwd: root,
        env: { PATH: process.env.PATH, RATCHET_BASE: "HEAD" },
      });
    expect(guard().exitCode).toBe(0);
    expect(
      loadGuardSnapshot(root, "HEAD", Bun.version, "2026-10-21")
        .suppressionsBase,
    ).toBe(base);
    writeFileSync(
      resolve(root, path),
      file({ [screen]: { [imports]: 4, [styles]: 2 } }),
    );
    const grown = guard();
    expect(grown.exitCode).toBe(1);
    const message = grown.stderr.toString();
    expect(message).toContain(`guard 10: ${screen}:`);
    expect(message).toContain(imports);
    writeFileSync(
      resolve(root, path),
      file({ [screen]: { [imports]: 2, [styles]: 2 } }),
    );
    expect(guard().exitCode).toBe(0);
  }, base);
}, 30_000);
