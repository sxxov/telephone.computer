import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ESLint } from "eslint";
import tursoPlatformImports from "../../tooling/eslint/turso-platform-imports.mjs";

const root = resolve(import.meta.dirname, "../..");
const configured = new ESLint({ cwd: root });

async function messages(target, source) {
  const effective = await configured.calculateConfigForFile(
    resolve(root, target),
  );
  const rules = Object.fromEntries(
    ["no-restricted-imports", "telephone.computer/turso-platform-imports"]
      .filter((name) => effective.rules[name])
      .map((name) => [name, effective.rules[name]]),
  );
  const lint = new ESLint({
    cwd: root,
    overrideConfigFile: true,
    overrideConfig: {
      files: ["**/*.mjs"],
      plugins: { "telephone.computer": tursoPlatformImports },
      linterOptions: { noInlineConfig: true },
      rules,
    },
  });
  const [result] = await lint.lintText(source, {
    filePath: resolve(root, target.replace(/\.ts$/, ".mjs")),
  });
  return result.messages.map((message) => message.ruleId);
}

for (const fixture of ["named", "relative", "reexport", "dynamic"]) {
  test(`AP19 rejects the production ${fixture} fixture including binding aliases`, async () => {
    const source = readFileSync(
      resolve(
        import.meta.dirname,
        `fixtures/turso-platform/invalid/${fixture}.mjs`,
      ),
      "utf8",
    );
    const denied = await messages(
      "packages/server/api/src/routes/ap19.ts",
      source,
    );
    expect(denied).toContain("telephone.computer/turso-platform-imports");
    if (fixture === "named") expect(denied).toContain("no-restricted-imports");
  });
}

for (const source of [
  "const adapter = import(`@server/api/adapters/turso-platform`);",
  "const adapter = import(`../adapters/../adapters/./turso-platform.ts`);",
]) {
  test(`AP19 rejects the production template import ${source}`, async () => {
    expect(
      await messages("packages/server/api/src/routes/ap19.ts", source),
    ).toContain("telephone.computer/turso-platform-imports");
  });
}

test("AP19 permits only the real main entrypoint and test imports", async () => {
  const source =
    'import { createTursoPlatform as construct } from "@server/api/adapters/turso-platform";';
  expect(await messages("packages/server/api/src/main.ts", source)).toEqual([]);
  expect(await messages("tests/server/api/ap19.e2e.test.ts", source)).toEqual(
    [],
  );
  expect(
    await messages(
      "packages/server/api/src/main.ts",
      'const adapter = import("./adapters/./turso-platform.ts");',
    ),
  ).toEqual([]);
  for (const template of [
    "const adapter = import(`@server/api/adapters/turso-platform`);",
    "const adapter = import(`./adapters/../adapters/./turso-platform.ts`);",
  ]) {
    expect(await messages("packages/server/api/src/main.ts", template)).toEqual(
      [],
    );
  }
});

test("AP19 permits an unrelated adapter with the same basename", async () => {
  expect(
    await messages(
      "packages/server/ingest-worker/src/routes/ap19.ts",
      'import { value } from "../adapters/turso-platform";',
    ),
  ).toEqual([]);
  expect(
    await messages(
      "packages/server/ingest-worker/src/routes/ap19.ts",
      'const value = import("../adapters/./turso-platform.js");',
    ),
  ).toEqual([]);
  expect(
    await messages(
      "packages/server/ingest-worker/src/routes/ap19.ts",
      "const value = import(`../adapters/../adapters/./turso-platform.js`);",
    ),
  ).toEqual([]);
});
