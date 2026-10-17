import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ESLint } from "eslint";
import config from "../../eslint.config.mjs";

const root = resolve(import.meta.dirname, "../..");
const fixtureRoot = resolve(import.meta.dirname, "fixtures");
const configured = new ESLint({ cwd: root });
const physical = new ESLint({
  cwd: root,
  overrideConfigFile: true,
  overrideConfig: config.slice(1),
});

async function lintResolvedFixture(target, fixture, ruleId, source) {
  const resolved = await configured.calculateConfigForFile(
    resolve(root, target),
  );
  expect(resolved).toBeDefined();
  const rule = resolved.rules[ruleId];
  const options = rule ? { [ruleId]: rule } : {};
  const lint = new ESLint({
    cwd: root,
    overrideConfigFile: true,
    overrideConfig: {
      files: ["**/*.mjs"],
      linterOptions: { noInlineConfig: true },
      rules: options,
    },
  });
  const filePath = resolve(fixtureRoot, fixture);
  const [result] = await lint.lintText(
    source ?? readFileSync(filePath, "utf8"),
    { filePath },
  );
  return result.messages;
}

for (const name of [
  "no-floating-promises",
  "no-misused-promises",
  "only-throw-error",
  "switch-exhaustiveness-check",
]) {
  test(`typed safety rule ${name} rejects its physical fixture`, async () => {
    const [result] = await physical.lintFiles([
      resolve(fixtureRoot, name, "invalid/source.ts"),
    ]);
    expect(result.messages.map((message) => message.ruleId)).toEqual([
      `@typescript-eslint/${name}`,
    ]);
    expect(result.messages[0].severity).toBe(2);
  });
}

for (const fixture of [
  "bare-catch",
  "json-clone",
  "structured-clone",
  "console",
]) {
  test(`core syntax rule rejects physical ${fixture} fixture`, async () => {
    const target =
      fixture === "console" ? "tooling/example.mjs" : "scripts/example.mjs";
    const effective = await lintResolvedFixture(
      target,
      `no-restricted-syntax/invalid/${fixture}.mjs`,
      "no-restricted-syntax",
    );
    expect(effective.map((message) => message.ruleId)).toEqual([
      "no-restricted-syntax",
    ]);
  });
}

test("app timers fail outside schedulers and pass inside their exact scope", async () => {
  const fixture = "no-restricted-syntax/invalid/timer.mjs";
  const denied = await lintResolvedFixture(
    "packages/server/api/src/routes/example.mjs",
    fixture,
    "no-restricted-syntax",
  );
  expect(denied.map((message) => message.ruleId)).toEqual([
    "no-restricted-syntax",
  ]);
  expect(
    await lintResolvedFixture(
      "packages/server/api/src/schedulers/example.mjs",
      fixture,
      "no-restricted-syntax",
    ),
  ).toEqual([]);
  expect(
    (
      await lintResolvedFixture(
        "packages/server/api/src/adapters/example.mjs",
        fixture,
        "no-restricted-syntax",
      )
    ).map((message) => message.ruleId),
  ).toEqual(["no-restricted-syntax"]);
});

test("app fetch fails outside adapters and remains forbidden in schedulers", async () => {
  const fixture = "no-restricted-syntax/invalid/fetch.mjs";
  expect(
    (
      await lintResolvedFixture(
        "packages/server/api/src/routes/example.mjs",
        fixture,
        "no-restricted-syntax",
      )
    ).map((message) => message.ruleId),
  ).toEqual(["no-restricted-syntax"]);
  expect(
    await lintResolvedFixture(
      "packages/server/api/src/adapters/example.mjs",
      fixture,
      "no-restricted-syntax",
    ),
  ).toEqual([]);
  expect(
    (
      await lintResolvedFixture(
        "packages/server/api/src/schedulers/example.mjs",
        fixture,
        "no-restricted-syntax",
      )
    ).map((message) => message.ruleId),
  ).toEqual(["no-restricted-syntax"]);
  for (const packageName of ["memory", "suggest"]) {
    expect(
      (
        await lintResolvedFixture(
          `packages/server/common/${packageName}/example.mjs`,
          fixture,
          "no-restricted-syntax",
        )
      ).map((message) => message.ruleId),
    ).toEqual(["no-restricted-syntax"]);
  }
});

test("platform and scripts have only their specified syntax exceptions", async () => {
  expect(
    await lintResolvedFixture(
      "packages/server/common/platform/example.mjs",
      "no-restricted-syntax/invalid/structured-clone.mjs",
      "no-restricted-syntax",
    ),
  ).toEqual([]);
  expect(
    await lintResolvedFixture(
      "packages/server/common/platform/example.mjs",
      "no-restricted-syntax/invalid/console.mjs",
      "no-restricted-syntax",
    ),
  ).toEqual([]);
  expect(
    await lintResolvedFixture(
      "scripts/example.mjs",
      "no-restricted-syntax/invalid/console.mjs",
      "no-restricted-syntax",
    ),
  ).toEqual([]);
  expect(
    (
      await lintResolvedFixture(
        "packages/server/common/platform/example.mjs",
        "no-restricted-syntax/invalid/json-clone.mjs",
        "no-restricted-syntax",
      )
    ).map((message) => message.ruleId),
  ).toEqual(["no-restricted-syntax"]);
  expect(
    (
      await lintResolvedFixture(
        "packages/server/common/platform/example.mjs",
        "no-restricted-syntax/invalid/bare-catch.mjs",
        "no-restricted-syntax",
      )
    ).map((message) => message.ruleId),
  ).toEqual(["no-restricted-syntax"]);
});

test("package and legacy imports fail while only the messenger source exception passes", async () => {
  const fixture = "no-restricted-imports/invalid/source.mjs";
  expect(
    (
      await lintResolvedFixture(
        "tests/common/contracts/example.unit.test.mjs",
        fixture,
        "no-restricted-imports",
      )
    ).map((message) => message.ruleId),
  ).toEqual(["no-restricted-imports"]);
  for (const source of [
    "../../../storage/src/example",
    "../../../legacy/packages/storage/src/example",
    "legacy-storage/control",
    "../../../packages/server/common/platform/errors",
    "../../../packages/common/contracts/primitives",
    "../../../packages/client/messenger/index",
    "../../../packages/client/messenger/modules/connector-runtime/index",
  ]) {
    expect(
      (
        await lintResolvedFixture(
          "tests/client/messenger/example.unit.test.mjs",
          fixture,
          "no-restricted-imports",
          `import ${JSON.stringify(source)};`,
        )
      ).map((message) => message.ruleId),
    ).toEqual(["no-restricted-imports"]);
  }
  expect(
    await lintResolvedFixture(
      "tests/client/messenger/example.unit.test.mjs",
      fixture,
      "no-restricted-imports",
      'import "../../../packages/client/messenger/src/data/drafts";',
    ),
  ).toEqual([]);
  expect(
    (
      await lintResolvedFixture(
        "tests/common/contracts/example.unit.test.mjs",
        fixture,
        "no-restricted-imports",
        'import "../../../packages/client/messenger/src/data/drafts";',
      )
    ).map((message) => message.ruleId),
  ).toEqual(["no-restricted-imports"]);
});

test("the @/ alias is for the messenger's route files: source and modules import relatively", async () => {
  const alias = 'import "@/features/groups/steps";';
  for (const target of [
    "packages/client/messenger/src/features/groups/example.ts",
    "packages/client/messenger/modules/connector-runtime/example.ts",
  ])
    expect(
      (
        await lintResolvedFixture(
          target,
          "no-restricted-imports/invalid/source.mjs",
          "no-restricted-imports",
          alias,
        )
      ).map((message) => message.ruleId),
    ).toEqual(["no-restricted-imports"]);
  // A route file takes it, and so does the old relative path rule still hold there for other packages.
  expect(
    await lintResolvedFixture(
      "packages/client/messenger/app/groups/new/chats.tsx",
      "no-restricted-imports/invalid/source.mjs",
      "no-restricted-imports",
      alias,
    ),
  ).toEqual([]);
  expect(
    (
      await lintResolvedFixture(
        "packages/client/messenger/app/groups/new/chats.tsx",
        "no-restricted-imports/invalid/source.mjs",
        "no-restricted-imports",
        'import "../../../src/features/groups/steps";',
      )
    ).map((message) => message.ruleId),
  ).toEqual(["no-restricted-imports"]);
});

for (const ruleId of [
  "max-lines",
  "max-lines-per-function",
  "complexity",
  "max-depth",
]) {
  test(`shape rule ${ruleId} rejects its physical fixture`, async () => {
    const messages = await lintResolvedFixture(
      "tooling/example.mjs",
      `${ruleId}/invalid/source.mjs`,
      ruleId,
    );
    expect(messages.map((message) => message.ruleId)).toEqual([ruleId]);
  });
}

test("test line and function limits differ from source limits", async () => {
  const longSource = readFileSync(
    resolve(fixtureRoot, "max-lines/invalid/source.mjs"),
    "utf8",
  );
  expect(
    await lintResolvedFixture(
      "tests/example.unit.test.mjs",
      "max-lines/invalid/source.mjs",
      "max-lines",
      longSource,
    ),
  ).toEqual([]);
  const longerSource =
    longSource +
    Array.from(
      { length: 400 },
      (_, index) => `export const more${index} = ${index};`,
    ).join("\n") +
    "\n";
  expect(
    (
      await lintResolvedFixture(
        "tests/example.unit.test.mjs",
        "max-lines/invalid/source.mjs",
        "max-lines",
        longerSource,
      )
    ).map((message) => message.ruleId),
  ).toEqual(["max-lines"]);
  expect(
    await lintResolvedFixture(
      "tests/example.unit.test.mjs",
      "max-lines-per-function/invalid/source.mjs",
      "max-lines-per-function",
    ),
  ).toEqual([]);
});

test("shape ratchets leave safety active and disable only the shape rules", async () => {
  const ratchet = JSON.parse(
    readFileSync(resolve(root, "tooling/legacy-files.json"), "utf8"),
  );
  for (const path of ratchet.shape) {
    const resolved = await configured.calculateConfigForFile(
      resolve(root, path),
    );
    expect(resolved.rules["max-lines"]).toBeUndefined();
    if (/\.tsx?$/.test(path)) {
      expect(resolved.rules["@typescript-eslint/no-floating-promises"][0]).toBe(
        2,
      );
      expect(
        resolved.rules["@typescript-eslint/prefer-readonly-parameter-types"][0],
      ).toBe(2);
    }
    if (!ratchet.safety["no-restricted-syntax"].includes(path))
      expect(resolved.rules["no-restricted-syntax"][0]).toBe(2);
    if (/\.tsx?$/.test(path)) {
      expect(
        resolved.rules["no-restricted-syntax"].some(
          (option) =>
            typeof option === "object" &&
            option.selector?.includes("TSTypeAliasDeclaration"),
        ),
      ).toBe(true);
    }
  }
});

test("all typed safety rules and inline-config prevention are active on ordinary TypeScript", async () => {
  const resolved = await configured.calculateConfigForFile(
    resolve(root, "packages/server/common/platform/retry.ts"),
  );
  expect(resolved.linterOptions.noInlineConfig).toBe(true);
  for (const name of [
    "no-floating-promises",
    "no-misused-promises",
    "only-throw-error",
    "switch-exhaustiveness-check",
  ])
    expect(resolved.rules[`@typescript-eslint/${name}`][0]).toBe(2);
});

test("allowlisted declaration names are banned only in TypeScript outside the canonical declarations", async () => {
  for (const [path, expected] of [
    ["packages/server/common/platform/retry.ts", true],
    ["packages/server/api/src/routes/example.ts", true],
    ["packages/server/api/src/adapters/example.ts", true],
    ["packages/server/api/src/schedulers/example.ts", true],
    ["types/mutability.d.ts", false],
    ["tooling/example.mjs", false],
  ]) {
    const resolved = await configured.calculateConfigForFile(
      resolve(root, path),
    );
    const hasBan = (resolved.rules["no-restricted-syntax"] ?? []).some(
      (option) =>
        typeof option === "object" &&
        option.selector?.includes("TSTypeAliasDeclaration"),
    );
    expect(hasBan).toBe(expected);
  }
});
