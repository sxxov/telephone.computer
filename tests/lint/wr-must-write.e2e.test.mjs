import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ESLint } from "eslint";
import parser from "@typescript-eslint/parser";
import config from "../../eslint.config.mjs";
import wrMustWrite from "../../tooling/eslint/wr-must-write.mjs";

const root = resolve(import.meta.dirname, "../..");
const valid = "tests/lint/fixtures/wr-must-write/valid/cases.ts";
const invalid = "tests/lint/fixtures/invalid/wr-must-write.ts";
const semantics = "tests/lint/fixtures/invalid/wr-intent-semantics.ts";
const ruleId = "telephone.computer/wr-must-write";
const fixtureLint = new ESLint({
  cwd: root,
  overrideConfigFile: true,
  overrideConfig: config.slice(1),
});
const isolatedLint = new ESLint({
  cwd: root,
  overrideConfigFile: true,
  overrideConfig: [
    {
      files: ["**/*.ts"],
      linterOptions: { noInlineConfig: true },
      languageOptions: {
        parser,
        parserOptions: {
          project: "tests/lint/fixtures/tsconfig.json",
          tsconfigRootDir: root,
        },
      },
      plugins: {
        "telephone.computer": { rules: { "wr-must-write": wrMustWrite } },
      },
      rules: { [ruleId]: "error" },
    },
  ],
});
const expectedWrites = (file) =>
  readFileSync(resolve(root, file), "utf8")
    .split("\n")
    .flatMap((line, index) => {
      const marker = line.match(/\/\/ expect-(?:readonly-)?(wr-re|wr|re)$/);
      return marker
        ? marker[1].split("-").map((wrapper) => ({ line: index + 2, wrapper }))
        : [];
    });
const expected = expectedWrites(invalid);

describe("written parameter intent", () => {
  test("named write, alias, handoff, closure and subtree escape cases pass public ESLint", async () => {
    const [result] = await fixtureLint.lintFiles([valid]);
    expect(result.messages).toEqual([]);
  });

  test("each missing represented intent reports the exact diagnostic without a fix", async () => {
    const [result] = await fixtureLint.lintFiles([invalid]);
    expect(expected.length).toBeGreaterThan(0);
    expect(
      result.messages.map((message) => ({
        line: message.line,
        wrapper: message.messageId === "neverNested" ? "re" : "wr",
      })),
    ).toEqual(expected);
    for (const message of result.messages) {
      expect(message.ruleId).toBe(ruleId);
      expect(message.severity).toBe(2);
      expect(message.message).toMatch(
        message.messageId === "neverNested"
          ? /^'.+' is declared re<> but never written below the top level; declare r<> or wr<>\.$/
          : /^'.+' is declared wr<> but never written; declare r<>\.$/,
      );
      expect(message.fix).toBeUndefined();
      expect(message.suggestions).toBeUndefined();
    }
  });

  test("isolated intent analysis resolves aliases, rest and bodyless handoff declarations", async () => {
    const paths = [valid, invalid, semantics];
    const results = await isolatedLint.lintFiles(paths);
    for (const [index, path] of paths.entries()) {
      expect(
        results[index].messages.map((message) => ({
          line: message.line,
          wrapper: message.messageId === "neverNested" ? "re" : "wr",
        })),
      ).toEqual(expectedWrites(path));
      expect(
        results[index].messages.every((message) => message.ruleId === ruleId),
      ).toBe(true);
    }
  });

  // spawns ESLint; Bun's 5 s default is not part of the behaviour under test
  test("real Bun ESLint CLI accepts writes and rejects dishonest intent", () => {
    const cli = resolve(root, "node_modules/eslint/bin/eslint.js");
    const accepted = Bun.spawnSync([process.execPath, cli, valid], {
      cwd: root,
    });
    expect(accepted.exitCode).toBe(0);
    expect(accepted.stderr.toString()).toBe("");
    const rejected = Bun.spawnSync(
      [process.execPath, cli, "--no-ignore", invalid, "--format", "json"],
      { cwd: root },
    );
    expect(rejected.exitCode).toBe(1);
    expect(rejected.stderr.toString()).toBe("");
    const [result] = JSON.parse(rejected.stdout.toString());
    expect(result.messages.length).toBe(expected.length);
    expect(result.messages.every((message) => message.ruleId === ruleId)).toBe(
      true,
    );
  }, 30_000);

  test("nonlegacy typed paths include frozen messenger while legacy stays excluded", async () => {
    const eslint = new ESLint({ cwd: root });
    for (const path of [
      "packages/server/common/platform/retry.ts",
      "packages/client/messenger/src/features/chats/MessengerHome.tsx",
      valid,
    ]) {
      const resolved = await eslint.calculateConfigForFile(path);
      expect(resolved.rules[ruleId][0]).toBe(2);
    }
    const legacy = await eslint.calculateConfigForFile(
      "legacy/tests/toolchain/toolchain.e2e.test.ts",
    );
    expect(legacy.rules[ruleId]).toBeUndefined();
  });
});
