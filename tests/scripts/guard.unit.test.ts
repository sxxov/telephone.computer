import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  checkBunVersion,
  checkRatchet,
  checkPortableTestPaths,
  checkTestTiers,
  checkPackageBoundaries,
  checkBannedPatterns,
  checkEnvironmentKeys,
  checkQuarantine,
  checkResponseAssertions,
  loadGuardSnapshot,
  type GuardSnapshot,
} from "../../scripts/guard.js";
import { makeTempDir } from "../support/tmp.js";

const today = "2026-10-10";
const emptyRatchet = JSON.stringify({ shape: [], safety: {} });
const defaults: Record<string, string> = {
  "package.json": JSON.stringify({ packageManager: `bun@${Bun.version}` }),
  "tooling/legacy-files.json": emptyRatchet,
  "tooling/response-assert-baseline.json": "{}",
  "tests/quarantine.json": "[]",
  ".env.example": "EXAMPLE_KEY=placeholder\n",
};
const entrypoint = resolve(import.meta.dir, "../../scripts/guard.ts");

async function repository(
  files: r<Record<string, string>>,
  run: r<(root: string, input: r<GuardSnapshot>) => void>,
): Promise<void> {
  const root = await makeTempDir("telephone-computer-guard-");
  try {
    for (const [path, text] of Object.entries({ ...defaults, ...files })) {
      mkdirSync(dirname(resolve(root, path)), { recursive: true });
      writeFileSync(resolve(root, path), text);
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
      "Create guard test tree",
    ]);
    run(root, loadGuardSnapshot(root, "HEAD", Bun.version, today));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("guard version check reads tracked package metadata and rejects mismatch or malformed metadata", async () => {
  await repository({}, (_root, input) => {
    expect(checkBunVersion(input)).toEqual([]);
    expect(checkBunVersion({ ...input, runtimeVersion: "0.0.0" })).toHaveLength(
      1,
    );
  });
  await repository({ "package.json": "{" }, (_root, input) =>
    expect(checkBunVersion(input)).toHaveLength(1),
  );
});

test("guard ratchet rejects growth independently for shape and each safety rule", async () => {
  const files = {
    "scripts/existing.ts": "export const value = 1;",
    "scripts/new.ts": "export const value = 2;",
  };
  await repository(files, (_root, input) => {
    const base = JSON.stringify({
      shape: ["scripts/existing.ts"],
      safety: { ruleA: ["scripts/existing.ts"] },
    });
    const check = (
      shape: r<readonly string[]>,
      safety: r<Record<string, readonly string[]>>,
    ) =>
      checkRatchet({
        ...input,
        ratchetBase: base,
        files: {
          ...input.files,
          "tooling/legacy-files.json": JSON.stringify({ shape, safety }),
        },
      });
    expect(check([], { ruleA: [] })).toEqual([]);
    expect(
      check(["scripts/existing.ts"], { ruleA: ["scripts/existing.ts"] }),
    ).toEqual([]);
    expect(check(["scripts/new.ts"], { ruleA: [] }).length).toBeGreaterThan(0);
    expect(check([], { ruleA: ["scripts/new.ts"] }).length).toBeGreaterThan(0);
    expect(
      check([], { ruleB: ["scripts/existing.ts"] }).length,
    ).toBeGreaterThan(0);
    expect(check(["scripts/missing.ts"], {}).length).toBeGreaterThan(0);
    expect(checkRatchet({ ...input, ratchetBase: "{" }).length).toBeGreaterThan(
      0,
    );
  });
});

test("guard temporary path check is raw text in tracked test sources and JSON", async () => {
  // split so the guard does not match itself
  const forbidden = ["", "private", "tmp"].join("/");
  await repository(
    { "tests/portable.unit.test.ts": "const path = '/tmp';" },
    (_root, input) => expect(checkPortableTestPaths(input)).toEqual([]),
  );
  for (const path of [
    "tests/bad.unit.test.ts",
    "legacy/tests/bad.unit.test.mjs",
    "tests/data.json",
  ]) {
    await repository({ [path]: `// ${forbidden}` }, (_root, input) =>
      expect(checkPortableTestPaths(input)).toHaveLength(1),
    );
  }
  await repository({}, (root, input) => {
    mkdirSync(resolve(root, "tests"), { recursive: true });
    writeFileSync(resolve(root, "tests/untracked.unit.test.ts"), forbidden);
    expect(
      checkPortableTestPaths(
        loadGuardSnapshot(root, "HEAD", input.runtimeVersion, today),
      ),
    ).toEqual([]);
  });
});

test("guard test tiers require real value imports for live tests", async () => {
  const files: Record<string, string> = {};
  for (const tier of ["unit", "db", "e2e", "scenario"])
    files[`tests/good.${tier}.test.ts`] = "export {};";
  files["tests/good.live.test.ts"] =
    "import { describeLive as live } from '../support/live.js';";
  await repository(files, (_root, input) =>
    expect(checkTestTiers(input)).toEqual([]),
  );
  for (const text of [
    "// import describeLive",
    "const label = 'describeLive';",
    "import type { describeLive } from './live.js';",
  ]) {
    await repository({ "tests/bad.live.test.ts": text }, (_root, input) =>
      expect(checkTestTiers(input)).toHaveLength(1),
    );
  }
  await repository({ "tests/bad.test.ts": "export {};" }, (_root, input) =>
    expect(checkTestTiers(input)).toHaveLength(1),
  );
  await repository(
    { "packages/server/example/src/bad.test.ts": "export {};" },
    (_root, input) => expect(checkTestTiers(input)).toHaveLength(1),
  );
  await repository(
    { "legacy/packages/example/src/bad.test.ts": "export {};" },
    (_root, input) => expect(checkTestTiers(input)).toHaveLength(1),
  );
  await repository(
    {
      "packages/server/example/src/bad.live.test.ts":
        "const label = 'describeLive';",
    },
    (_root, input) => expect(checkTestTiers(input)).toHaveLength(1),
  );
});

// Each test builds at most a few git repositories, so none depends on the host being idle.
test("guard package imports accept declared leftward layers", async () => {
  await repository(
    {
      "packages/server/common/package.json": JSON.stringify({
        dependencies: { "@common/contracts": "workspace:*" },
      }),
      "packages/server/common/platform/index.ts":
        "import type { Network } from '@common/contracts/primitives'; export { Network } from '@common/contracts/primitives'; import('@common/contracts/primitives'); type N = import('@common/contracts/primitives').Network;",
      "packages/server/common/jobs/index.ts":
        "import '@server/common/platform/errors';",
    },
    (_root, input) => expect(checkPackageBoundaries(input)).toEqual([]),
  );
  await repository(
    {
      "packages/server/notification-relay/package.json": JSON.stringify({
        dependencies: {
          "@common/contracts": "workspace:*",
          "@server/common": "workspace:*",
        },
      }),
      "packages/server/notification-relay/src/main.ts":
        "import '@common/contracts/primitives'; import '@server/common/platform/errors';",
    },
    (_root, input) => expect(checkPackageBoundaries(input)).toEqual([]),
  );
});

test("guard package imports reject undeclared, legacy, malformed and bare imports", async () => {
  await repository(
    {
      "packages/server/common/package.json": "{}",
      "packages/server/common/platform/index.ts":
        "import '@common/contracts/primitives';",
    },
    (_root, input) => expect(checkPackageBoundaries(input)).toHaveLength(1),
  );
  await repository(
    {
      "packages/server/common/package.json": "{}",
      "packages/server/common/platform/index.ts":
        "import '../../../../legacy/module.js';",
    },
    (_root, input) => expect(checkPackageBoundaries(input)).toHaveLength(1),
  );
  await repository(
    { "packages/server/common/package.json": "{" },
    (_root, input) => expect(checkPackageBoundaries(input)).toHaveLength(1),
  );
  await repository(
    {
      "packages/server/common/platform/index.ts": "import '@common/contracts';",
    },
    (_root, input) => expect(checkPackageBoundaries(input)).toHaveLength(1),
  );
});

test.each([
  [
    "packages/common/contracts",
    "index.ts",
    "@server/common",
    "@server/common/platform/errors",
  ],
  [
    "packages/server/common",
    "control-db/index.ts",
    undefined,
    "@server/common/tenant-db/client",
  ],
  [
    "packages/server/common",
    "tenant-db/index.ts",
    undefined,
    "@server/common/control-db/client",
  ],
  [
    "packages/server/common",
    "platform/index.ts",
    undefined,
    "@server/common/jobs/lifecycle",
  ],
  [
    "packages/server/common",
    "platform/index.ts",
    undefined,
    "../jobs/lifecycle.js",
  ],
  [
    "packages/server/common",
    "jobs/index.ts",
    undefined,
    "../platform/errors.js",
  ],
  [
    "packages/server/notification-relay",
    "src/index.ts",
    "@server/common",
    "@server/common/jobs/lifecycle",
  ],
  [
    "packages/client/messenger",
    "src/index.ts",
    "@server/common",
    "@server/common/platform/errors",
  ],
  [
    "packages/server/api",
    "src/index.ts",
    "@server/ingest-worker",
    "@server/ingest-worker/app",
  ],
  [
    "packages/server/common",
    "platform/index.ts",
    "@server/api",
    "@server/api/app",
  ],
] as const)(
  "guard package imports reject %s importing %s",
  async (owner, source, dependency, imported) => {
    await repository(
      {
        [`${owner}/package.json`]: JSON.stringify({
          dependencies: dependency ? { [dependency]: "workspace:*" } : {},
        }),
        [`${owner}/${source}`]: `import '${imported}';`,
      },
      (_root, input) =>
        expect(checkPackageBoundaries(input).length).toBeGreaterThan(0),
    );
  },
);

test("guard banned raw text respects exact case, scopes and named budget exception", async () => {
  // split so the guard does not match itself
  const exact = ["over", "budget"].join("_");
  // split so the guard does not match itself
  const phrase = ["exceeds", "budget"].join(" ");
  for (const text of [exact, phrase, phrase.toUpperCase()]) {
    await repository({ "scripts/bad.ts": `// ${text}` }, (_root, input) =>
      expect(checkBannedPatterns(input)).toHaveLength(1),
    );
  }
  await repository(
    { "scripts/good.ts": `// ${exact.toUpperCase()}` },
    (_root, input) => expect(checkBannedPatterns(input)).toEqual([]),
  );
  for (const path of [
    "root-check.cts",
    "tooling/check.cjs",
    "scripts/dist/check.ts",
    "scripts/.build/check.mts",
  ]) {
    await repository({ [path]: `// ${exact}` }, (_root, input) =>
      expect(checkBannedPatterns(input)).toHaveLength(1),
    );
  }
  await repository(
    { "packages/common/contracts/terminal-binding.ts": `// ${exact}` },
    (_root, input) => expect(checkBannedPatterns(input)).toEqual([]),
  );
  for (const path of [
    "legacy/tests/old.unit.test.ts",
    "packages/client/messenger/src/frozen.ts",
  ]) {
    await repository(
      {
        [path]: `// ${exact}`,
        "tooling/legacy-files.json": JSON.stringify({
          shape: [path],
          safety: {},
        }),
      },
      (_root, input) => expect(checkBannedPatterns(input)).toEqual([]),
    );
  }
});

test("guard production identifier check ignores comments and strings but checks named AST forms", async () => {
  // split so the guard does not match itself
  const names = [
    ["fix", "ture"].join(""),
    ["planned", "local"].join("_"),
    ["syn", "thetic"].join(""),
  ];
  for (const name of names) {
    await repository(
      {
        "packages/server/example/src/name.ts": `const ${name.toUpperCase()}Value = 1;`,
      },
      (_root, input) => expect(checkBannedPatterns(input)).toHaveLength(1),
    );
    await repository(
      {
        "packages/server/example/src/name.tsx": `// ${name}\nconst value = '${name}';`,
      },
      (_root, input) => expect(checkBannedPatterns(input)).toEqual([]),
    );
  }
  const name = names[0];
  for (const text of [
    `class ${name} {}`,
    `type ${name} = string;`,
    `const value = { ${name}: 1 };`,
    `enum Choice { ${name} }`,
    `function value(${name}: string) {}`,
  ]) {
    await repository(
      { "packages/server/example/src/name.ts": text },
      (_root, input) => expect(checkBannedPatterns(input)).toHaveLength(1),
    );
  }
  await repository(
    { "packages/server/example/src/name.mts": `const ${name} = 1;` },
    (_root, input) => expect(checkBannedPatterns(input)).toEqual([]),
  );
});

test("guard sampling labels are case insensitive only under messenger source", async () => {
  // split so the guard does not match itself
  const labels = [
    ["Refresh", "sample"].join(" "),
    ["account", "window"].join(" "),
    ["page", "depth"].join(" "),
  ];
  for (const label of labels) {
    await repository(
      {
        "packages/client/messenger/src/view.tsx": `const text = '${label.toUpperCase()}';`,
      },
      (_root, input) => expect(checkBannedPatterns(input)).toHaveLength(1),
    );
    await repository(
      { "scripts/view.ts": `const text = '${label}';` },
      (_root, input) => expect(checkBannedPatterns(input)).toEqual([]),
    );
  }
});

test("guard environment coverage follows actual accesses, config helpers and Env schema keys", async () => {
  const files = {
    "legacy/packages/control/src/config.ts":
      "function required(name: string) { return env[name]; } required('CONTROL_KEY'); const token = env.CONTROL_TOKEN;",
    "legacy/packages/ingest/src/config.ts":
      "function required(name: string) { return env[name]; } function path(name: string) { return required(name); } path('PATH_KEY'); required('INGEST_KEY');",
    "packages/server/api/src/env.ts":
      "const Env = type({ 'SCHEMA_KEY?': 'string' }); const key = process.env.DIRECT_KEY; const other = Bun.env['INDEX_KEY'];",
    ".env.example":
      "CONTROL_KEY=x\nCONTROL_TOKEN=x\nPATH_KEY=x\nINGEST_KEY=x\nSCHEMA_KEY=x\nDIRECT_KEY=x\nINDEX_KEY=x\n",
  };
  await repository(files, (_root, input) =>
    expect(checkEnvironmentKeys(input)).toEqual([]),
  );
  await repository(
    { ...files, ".env.example": "CONTROL_KEY=x\n" },
    (_root, input) => expect(checkEnvironmentKeys(input)).toHaveLength(6),
  );
  await repository(
    { "packages/server/api/src/env.ts": "const value = process.env[key];" },
    (_root, input) => expect(checkEnvironmentKeys(input)).toHaveLength(1),
  );
  await repository(
    { "packages/server/api/src/env.ts": "const Env = type({ ...other });" },
    (_root, input) => expect(checkEnvironmentKeys(input)).toHaveLength(1),
  );
});

test("guard environment coverage handles the actual nested arrow helpers without editing configs", async () => {
  const files = {
    "legacy/packages/control/src/config.ts":
      "export function readControlConfig(env: r<Record<string, string | undefined>>) { const required = (name: string): string => { const value = env[name]; return value; }; return { url: required('ARROW_CONTROL'), token: env.ARROW_TOKEN }; }",
    "legacy/packages/ingest/src/config.ts":
      "export function readIngestConfig(env: r<Record<string, string | undefined>>) { const required = (name: string): string => { const value = env[name]; return value; }; const path = (name: string): string => { const value = required(name); return value; }; return { origin: required('ARROW_INGEST'), directory: path('ARROW_PATH') }; }",
    ".env.example":
      "ARROW_CONTROL=x\nARROW_TOKEN=x\nARROW_INGEST=x\nARROW_PATH=x\n",
  };
  await repository(files, (_root, input) =>
    expect(checkEnvironmentKeys(input)).toEqual([]),
  );
  await repository(
    { ...files, ".env.example": "ARROW_CONTROL=x\n" },
    (_root, input) => expect(checkEnvironmentKeys(input)).toHaveLength(3),
  );
  await repository(
    {
      "legacy/packages/control/src/config.ts":
        "const required = (name: string) => env[key]; required('KEY');",
      ".env.example": "KEY=x\n",
    },
    (_root, input) => expect(checkEnvironmentKeys(input)).toHaveLength(1),
  );
  await repository(
    {
      "legacy/packages/ingest/src/config.ts":
        "const required = (name: string) => env[name]; const path = (name: string) => required(name); path('KEY');",
      ".env.example": "KEY=x\n",
    },
    (_root, input) => expect(checkEnvironmentKeys(input)).toEqual([]),
  );
});

test("guard quarantine checks an inclusive injected UTC window and real dates", async () => {
  const file = "tests/known.unit.test.ts";
  for (const until of [today, "2026-10-24"]) {
    await repository(
      {
        [file]: "export {};",
        "tests/quarantine.json": JSON.stringify([
          { file, owner: "owner", reason: "known failure", until },
        ]),
      },
      (_root, input) => expect(checkQuarantine(input)).toEqual([]),
    );
  }
  for (const until of [
    "2026-10-09",
    "2026-10-25",
    "2026-02-30",
    "tomorrow",
    "2026-1-1",
  ]) {
    await repository(
      {
        [file]: "export {};",
        "tests/quarantine.json": JSON.stringify([
          { file, owner: "owner", reason: "known failure", until },
        ]),
      },
      (_root, input) =>
        expect(checkQuarantine(input).length).toBeGreaterThan(0),
    );
  }
  for (const entry of [
    { file, reason: "known failure", until: today },
    { file, owner: " ", reason: "known failure", until: today },
    { file, owner: "owner", until: today },
    { file, owner: "owner", reason: "", until: today },
    { owner: "owner", reason: "known failure", until: today },
  ]) {
    await repository(
      {
        [file]: "export {};",
        "tests/quarantine.json": JSON.stringify([entry]),
      },
      (_root, input) =>
        expect(checkQuarantine(input).length).toBeGreaterThan(0),
    );
  }
  await repository(
    {
      "tests/quarantine.json": JSON.stringify([
        { file, owner: "owner", reason: "known failure", until: today },
      ]),
    },
    (_root, input) => expect(checkQuarantine(input).length).toBeGreaterThan(0),
  );
  await repository({ "tests/quarantine.json": "{" }, (_root, input) =>
    expect(checkQuarantine(input)).toHaveLength(1),
  );
});

test("guard assertion ratchet counts the first argument and ignores receiver names", async () => {
  const file = "packages/client/messenger/src/data/client.ts";
  const baseline = JSON.stringify({ [file]: 2 });
  await repository(
    {
      [file]:
        "Schema.assert(response); Other.assert(value.payload); response.assert(other); payload.assert(other);",
      "tooling/response-assert-baseline.json": baseline,
    },
    (_root, input) => {
      expect(checkResponseAssertions(input)).toEqual([]);
      expect(
        checkResponseAssertions({
          ...input,
          files: { ...input.files, [file]: "Schema.assert(payload);" },
        }),
      ).toEqual([]);
      expect(
        checkResponseAssertions({
          ...input,
          files: {
            ...input.files,
            [file]:
              "Schema.assert(response); Schema.assert(payload); Schema.assert(value.response);",
          },
        }),
      ).toHaveLength(1);
      expect(
        checkResponseAssertions({
          ...input,
          files: {
            ...input.files,
            "tooling/response-assert-baseline.json": JSON.stringify({
              [file]: 3,
            }),
          },
        }),
      ).toHaveLength(1);
    },
  );
  await repository({ [file]: "Schema.assert(response);" }, (_root, input) =>
    expect(checkResponseAssertions(input)).toHaveLength(1),
  );
  await repository({}, (_root, input) => {
    expect(
      checkResponseAssertions({
        ...input,
        files: {
          ...input.files,
          "tooling/response-assert-baseline.json": JSON.stringify({
            [file]: 0,
          }),
        },
      }).length,
    ).toBeGreaterThan(0);
    expect(
      checkResponseAssertions({
        ...input,
        files: { ...input.files, "tooling/response-assert-baseline.json": "{" },
      }),
    ).toHaveLength(1);
  });
});

test("guard assertion baseline cannot appear against an absent comparison baseline", async () => {
  await repository({}, (_root, input) => {
    expect(
      checkResponseAssertions({ ...input, responseBase: undefined }),
    ).toHaveLength(1);
    const files: Record<string, string> = {};
    for (const [path, text] of Object.entries(input.files))
      if (path !== "tooling/response-assert-baseline.json") files[path] = text;
    expect(
      checkResponseAssertions({ ...input, files, responseBase: undefined }),
    ).toEqual([]);
    expect(checkResponseAssertions({ ...input, files })).toEqual([]);
    expect(
      checkResponseAssertions({ ...input, files, responseBase: "{" }),
    ).toHaveLength(1);
    files["packages/client/messenger/src/client.ts"] =
      "Schema.assert(payload);";
    expect(
      checkResponseAssertions({ ...input, files, responseBase: undefined }),
    ).toHaveLength(1);
  });
});

test("guard assertion matching treats only the approved syntax wrappers as transparent", async () => {
  const file = "packages/client/messenger/src/client.ts";
  for (const text of [
    "Schema.assert((payload));",
    "Schema.assert(payload!);",
    "Schema.assert(payload as T);",
    "Schema.assert(<T>payload);",
    "Schema.assert(payload satisfies T);",
    "(Schema.assert)(payload);",
    "Schema.assert(ctx.response!);",
  ]) {
    await repository({ [file]: text }, (_root, input) =>
      expect(checkResponseAssertions(input)).toHaveLength(1),
    );
  }
  await repository({ [file]: "Schema.assert(other);" }, (_root, input) =>
    expect(checkResponseAssertions(input)).toEqual([]),
  );
  await repository(
    { [file]: "Schema['assert'](payload); Schema.assert(ctx['payload']);" },
    (_root, input) => expect(checkResponseAssertions(input)).toEqual([]),
  );
});

test("guard snapshot distinguishes absent committed paths from revision errors", async () => {
  await repository({}, (root) => {
    rmSync(resolve(root, "tooling/response-assert-baseline.json"));
    execFileSync("git", ["add", "--all"], { cwd: root, stdio: "ignore" });
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Guard test",
        "-c",
        "user.email=guard@example.invalid",
        "commit",
        "-qm",
        "Remove assertion baseline",
      ],
      { cwd: root, stdio: "ignore" },
    );
    expect(
      loadGuardSnapshot(root, "HEAD", Bun.version, today).responseBase,
    ).toBeUndefined();
    expect(() =>
      loadGuardSnapshot(root, "missing-revision", Bun.version, today),
    ).toThrow();
  });
});

// spawns the guard; Bun's 5 s default is not part of the behaviour under test
test("guard public CLI accepts a tracked tree and fails with a numeric exit for a bad tree", async () => {
  await repository({}, (root) => {
    const run = () =>
      Bun.spawnSync([process.execPath, "--no-env-file", entrypoint], {
        cwd: root,
        env: { PATH: process.env.PATH, RATCHET_BASE: "HEAD" },
      });
    const good = run();
    expect(good.exitCode).toBe(0);
    expect(good.stdout.toString()).toContain("9 checks passed");
    mkdirSync(resolve(root, "tests"), { recursive: true });
    writeFileSync(resolve(root, "tests/bad.test.ts"), "export {};");
    execFileSync("git", ["add", "tests/bad.test.ts"], {
      cwd: root,
      stdio: "ignore",
    });
    const bad = run();
    expect(bad.exitCode).toBe(1);
    expect(bad.stderr.toString()).toContain("guard 4:");
  });
}, 30_000);

test("guard ratchets follow only detected listed origins and keep counts bounded", async () => {
  const old = "scripts/original.ts";
  const moved = "scripts/renamed.ts";
  const other = "scripts/unlisted.ts";
  const oldResponse = ["messenger", "src", "original.ts"].join("/");
  const response = "packages/client/messenger/src/renamed.ts";
  await repository(
    { [moved]: "export {};", [response]: "Schema.assert(payload);" },
    (_root, input) => {
      const renames = new Map([
        [old, moved],
        [oldResponse, response],
      ]);
      const base = JSON.stringify({ shape: [old], safety: { ruleA: [old] } });
      const files = {
        ...input.files,
        "tooling/legacy-files.json": JSON.stringify({
          shape: [moved],
          safety: { ruleA: [moved] },
        }),
        "tooling/response-assert-baseline.json": JSON.stringify({
          [response]: 1,
        }),
      };
      const snapshot = {
        ...input,
        files,
        renames,
        ratchetBase: base,
        responseBase: JSON.stringify({ [oldResponse]: 1 }),
      };
      expect(checkRatchet(snapshot)).toEqual([]);
      expect(checkResponseAssertions(snapshot)).toEqual([]);
      expect(
        checkRatchet({
          ...snapshot,
          files: {
            ...files,
            "tooling/legacy-files.json": JSON.stringify({
              shape: [moved, moved],
              safety: { ruleA: [moved] },
            }),
          },
        }).length,
      ).toBeGreaterThan(0);
      expect(
        checkResponseAssertions({
          ...snapshot,
          files: {
            ...files,
            "tooling/response-assert-baseline.json": JSON.stringify({
              [response]: 2,
            }),
          },
        }).length,
      ).toBeGreaterThan(0);
      expect(
        checkRatchet({
          ...snapshot,
          ratchetBase: JSON.stringify({
            shape: [moved],
            safety: { ruleA: [moved] },
          }),
          renames: new Map([[other, moved]]),
        }).length,
      ).toBeGreaterThan(0);
      expect(
        checkResponseAssertions({
          ...snapshot,
          responseBase: JSON.stringify({ [response]: 1 }),
          renames: new Map([[oldResponse, response]]),
        }).length,
      ).toBeGreaterThan(0);
      expect(
        checkResponseAssertions({ ...snapshot, responseBase: "{}" }).length,
      ).toBeGreaterThan(0);
    },
  );
});

test("guard snapshot loads actual git rename pairs into pure check inputs", async () => {
  const from = "scripts/original.ts";
  const to = "scripts/renamed.ts";
  await repository({ [from]: "export const value = 1;" }, (root) => {
    execFileSync("git", ["mv", from, to], { cwd: root, stdio: "ignore" });
    const snapshot = loadGuardSnapshot(root, "HEAD", Bun.version, today);
    expect(snapshot.renames.get(from)).toBe(to);
    expect(snapshot.renames.size).toBe(1);
    expect(
      checkRatchet({
        ...snapshot,
        ratchetBase: JSON.stringify({ shape: [from], safety: {} }),
        files: {
          ...snapshot.files,
          "tooling/legacy-files.json": JSON.stringify({
            shape: [to],
            safety: {},
          }),
        },
      }),
    ).toEqual([]);
  });
});
