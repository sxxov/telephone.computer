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

describe("canonical parameter intent", () => {
  test("valid declarations and root-selected fixtures pass configured ESLint", async () => {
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
          const marker = line.match(/\/\/ expect-(intent|any)$/);
          return marker ? [{ line: index + 1, messageId: marker[1] }] : [];
        });
      expect(expected.length).toBeGreaterThan(0);
      const result = invalidResults.find((result) => result.filePath === file);
      expect(result).toBeDefined();
      expect(
        result.messages.map((message) => ({
          line: message.line,
          messageId: message.messageId,
        })),
      ).toEqual(expected);
      for (const message of result.messages) {
        expect(message.ruleId).toBe("telephone/require-parameter-mutability");
        expect(message.severity).toBe(2);
        expect(message.fix).toBeUndefined();
        expect(message.suggestions).toBeUndefined();
      }
    });
  }

  test("compiler checks deep/shallow writes and preserves existing readonly properties", () => {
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
    expect(expected.length).toBe(5);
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

  test("real Bun ESLint CLI returns zero for valid files and nonzero for missing intent", () => {
    const cli = resolve(root, "node_modules/eslint/bin/eslint.js");
    const valid = Bun.spawnSync(
      [process.execPath, cli, "tests/lint/fixtures/valid/signatures.ts"],
      { cwd: root },
    );
    expect(valid.exitCode).toBe(0);
    expect(valid.stderr.toString()).toBe("");
    const directory = mkdtempSync(resolve(tmpdir(), "telephone-eslint-"));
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
            message.ruleId === "telephone/require-parameter-mutability",
        ),
      ).toBe(true);
    } finally {
      rmSync(directory, { recursive: true });
    }
  });
});
