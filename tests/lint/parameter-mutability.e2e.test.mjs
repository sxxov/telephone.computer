import { beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, relative } from "node:path";
import { ESLint } from "eslint";
import ts from "typescript";
import config from "../../eslint.config.mjs";

const root = resolve(import.meta.dirname, "../..");
const fixtures = resolve(import.meta.dirname, "fixtures");
const files = [
  ...ts.sys.readDirectory(resolve(fixtures, "valid"), [".ts", ".tsx"]),
  ...ts.sys.readDirectory(resolve(fixtures, "invalid"), [".ts", ".tsx"]),
];
const validFiles = files.filter((file) => file.includes("/valid/"));
const invalidFiles = files.filter((file) => file.includes("/invalid/"));
const readonlyRule = "@typescript-eslint/prefer-readonly-parameter-types";
const collisionMessage =
  "Do not declare a local type named like an allowlisted handle: prefer-readonly-parameter-types matches allowlist entries by alias name, so this would bypass the readonly check.";
const eslint = new ESLint({ cwd: root });
const fixtureLint = new ESLint({
  cwd: root,
  overrideConfigFile: true,
  overrideConfig: config.slice(1),
});
let invalidResults;

beforeAll(async () => {
  invalidResults = await fixtureLint.lintFiles(invalidFiles);
});

describe("readonly parameter ownership", () => {
  test("readonly wrappers, inferred callbacks, and genuine handles pass configured ESLint", async () => {
    const results = await eslint.lintFiles([
      "types/mutability.d.ts",
      ...validFiles,
    ]);
    expect(results.length).toBe(validFiles.length + 1);
    expect(results.flatMap((result) => result.messages)).toEqual([]);
  });

  for (const file of invalidFiles) {
    test(`rejects exactly the marked parameters in ${relative(fixtures, file)}`, () => {
      const expected = readFileSync(file, "utf8")
        .split("\n")
        .flatMap((line, index) => {
          const marker = line.match(
            /\/\/ expect-(readonly-next|readonly-wr|readonly-re|readonly|handle-name|wr-re|wr|re)$/,
          );
          return marker
            ? (marker[1] === "readonly-next"
                ? ["readonly"]
                : marker[1].startsWith("readonly-") || marker[1] === "wr-re"
                  ? marker[1].split("-")
                  : [marker[1]]
              ).map((kind) => ({
                line:
                  index +
                  (marker[1].startsWith("readonly-") ||
                  kind === "wr" ||
                  kind === "re"
                    ? 2
                    : 1),
                ruleId:
                  kind === "readonly"
                    ? readonlyRule
                    : kind === "handle-name"
                      ? "no-restricted-syntax"
                      : "telephone.computer/wr-must-write",
              }))
            : [];
        });
      expect(expected.length).toBeGreaterThan(0);
      const result = invalidResults.find((result) => result.filePath === file);
      expect(result).toBeDefined();
      expect(
        result.messages.map((message) => ({
          line: message.line,
          ruleId: message.ruleId,
        })),
      ).toEqual(expected);
      for (const message of result.messages) {
        if (message.ruleId === "no-restricted-syntax")
          expect(message.message).toBe(collisionMessage);
        else if (message.ruleId === readonlyRule)
          expect(message.messageId).toBe("shouldBeReadonly");
        else
          expect(["neverWritten", "neverNested"]).toContain(message.messageId);
        expect(message.severity).toBe(2);
        expect(message.fix).toBeUndefined();
        expect(message.suggestions).toBeUndefined();
      }
    });
  }

  test("compiler enforces r/re/wr writes and compiles explicit wr.unsafe mutations", () => {
    const path = resolve(fixtures, "tsconfig.json");
    const parsed = ts.getParsedCommandLineOfConfigFile(
      path,
      {},
      {
        ...ts.sys,
        onUnRecoverableConfigFileDiagnostic(diagnostic) {
          throw new Error(
            ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
          );
        },
      },
    );
    expect(parsed.errors).toEqual([]);
    const program = ts.createProgram(parsed.fileNames, parsed.options);
    const diagnostics = ts.getPreEmitDiagnostics(program);
    const expectedFile = resolve(fixtures, "type-effects.ts");
    const expected = readFileSync(expectedFile, "utf8")
      .split("\n")
      .flatMap((line, index) => {
        const marker = line.match(/\/\/ expect-type-error (\d+)$/);
        return marker
          ? [{ file: expectedFile, line: index + 2, code: Number(marker[1]) }]
          : [];
      });
    expect(expected.length).toBe(7);
    const writeFixture = resolve(fixtures, "invalid/wr-must-write.ts");
    expected.push(
      ...readFileSync(writeFixture, "utf8")
        .split("\n")
        .flatMap((line, index) => {
          const marker = line.match(/\/\/ expect-type-error (\d+)$/);
          return marker
            ? [{ file: writeFixture, line: index + 2, code: Number(marker[1]) }]
            : [];
        }),
    );
    expected.sort((left, right) =>
      left.file < right.file
        ? -1
        : left.file > right.file
          ? 1
          : left.line - right.line,
    );
    expect(
      diagnostics.map((diagnostic) => ({
        file: diagnostic.file?.fileName,
        line:
          diagnostic.file && diagnostic.start !== undefined
            ? diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start)
                .line + 1
            : undefined,
        code: diagnostic.code,
      })),
    ).toEqual(expected);
  });

  // spawns ESLint; Bun's 5 s default is not part of the behaviour under test
  test("real Bun ESLint CLI accepts genuine handles and rejects mutable parameters and name collisions", () => {
    const cli = resolve(root, "node_modules/eslint/bin/eslint.js");
    const valid = Bun.spawnSync(
      [
        process.execPath,
        cli,
        "tests/lint/fixtures/valid/signatures.ts",
        "tests/lint/fixtures/valid/handles.ts",
      ],
      { cwd: root },
    );
    expect(valid.exitCode).toBe(0);
    expect(valid.stderr.toString()).toBe("");
    const directory = mkdtempSync(
      resolve(tmpdir(), "telephone-computer-eslint-"),
    );
    const outputFile = resolve(directory, "invalid.json");
    try {
      const invalid = Bun.spawnSync(
        [
          process.execPath,
          cli,
          "--no-ignore",
          "tests/lint/fixtures/invalid/signatures.ts",
          "--format",
          "json",
          "--output-file",
          outputFile,
        ],
        { cwd: root },
      );
      expect(invalid.exitCode).toBe(1);
      expect(invalid.stderr.toString()).toBe("");
      const [result] = JSON.parse(readFileSync(outputFile, "utf8"));
      expect(result.errorCount).toBeGreaterThan(0);
      expect(
        result.messages.every(
          (message) =>
            message.ruleId === readonlyRule ||
            message.ruleId === "no-restricted-syntax",
        ),
      ).toBe(true);
    } finally {
      rmSync(directory, { recursive: true });
    }
  }, 30_000);
});
