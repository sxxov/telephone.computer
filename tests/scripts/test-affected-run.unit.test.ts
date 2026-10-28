import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { changedFiles, repoFiles } from "../../scripts/affected/git.js";
import { jobCount, runAlone } from "../../scripts/affected/run.js";
import { makeTempDir } from "../support/tmp.js";

const identity = {
  GIT_AUTHOR_NAME: "fabricated",
  GIT_AUTHOR_EMAIL: "fabricated@example.invalid",
  GIT_COMMITTER_NAME: "fabricated",
  GIT_COMMITTER_EMAIL: "fabricated@example.invalid",
};

function git(root: string, ...args: readonly string[]): void {
  execFileSync("git", [...args], {
    cwd: root,
    env: { ...process.env, ...identity },
    stdio: "ignore",
  });
}

async function put(root: string, path: string, text: string): Promise<void> {
  await mkdir(join(root, path, ".."), { recursive: true });
  await writeFile(join(root, path), text);
}

test("the changed files are the branch's commits, the staged and unstaged edits and the new files, deletions included", async () => {
  const root = await makeTempDir("test-affected-git-");
  try {
    git(root, "init", "--quiet", "--initial-branch=main");
    await put(root, "a.ts", "export const a = 1;");
    await put(root, "gone.ts", "export const gone = 1;");
    await put(root, "docs/note.md", "# note");
    await put(root, ".gitignore", "ignored.ts\n");
    git(root, "add", ".");
    git(root, "commit", "--quiet", "-m", "base");
    git(root, "checkout", "--quiet", "-b", "card");
    await put(root, "b.ts", "export const b = 1;");
    git(root, "add", ".");
    git(root, "commit", "--quiet", "-m", "card");
    await put(root, "a.ts", "export const a = 2;");
    await rm(join(root, "gone.ts"));
    await put(root, "new.ts", "export const n = 1;");
    await put(root, "ignored.ts", "export const i = 1;");
    expect(changedFiles(root, "main")).toEqual([
      "a.ts",
      "b.ts",
      "gone.ts",
      "new.ts",
    ]);
    expect(repoFiles(root)).toEqual([".gitignore", "a.ts", "b.ts", "new.ts"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("each test file runs alone, a failing one is reported by name and the counts add up", async () => {
  const root = await makeTempDir("test-affected-run-");
  try {
    await put(
      root,
      "ok.unit.test.ts",
      'import { expect, test } from "bun:test";\ntest("a", () => expect(1).toBe(1));\ntest("b", () => expect(2).toBe(2));',
    );
    await put(
      root,
      "bad.unit.test.ts",
      'import { expect, test } from "bun:test";\ntest("c", () => expect(1).toBe(2));',
    );
    const result = await runAlone(
      root,
      [
        { path: "ok.unit.test.ts", exclusive: false },
        { path: "bad.unit.test.ts", exclusive: true },
      ],
      2,
    );
    expect(result).toMatchObject({
      files: 2,
      failed: ["bad.unit.test.ts"],
      pass: 2,
      fail: 1,
      retried: [],
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the number of jobs is the override when it is a positive integer, else bounded by the cores", () => {
  expect(jobCount("3")).toBe(3);
  for (const bad of ["0", "-1", "two", "1.5", undefined])
    expect(jobCount(bad)).toBeGreaterThanOrEqual(2);
  expect(jobCount(undefined)).toBeLessThanOrEqual(6);
});
