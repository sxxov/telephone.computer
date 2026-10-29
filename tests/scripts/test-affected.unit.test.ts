import { expect, test } from "bun:test";
import { buildGraph } from "../../scripts/affected/graph.js";
import { scanSource } from "../../scripts/affected/scan.js";
import { selectAffected } from "../../scripts/affected/select.js";

// A small repo: an app with a kit behind two barrels, a server package reached by name, and tests that load things the
// ways the real ones do (imports, a helper that turns "lists/FormRow.tsx" into a path, a folder walk).
const app = "packages/client/messenger";
const files = new Map<string, string>([
  ["package.json", '{ "name": "fixture" }'],
  [
    `${app}/package.json`,
    '{ "name": "@client/messenger", "main": "expo-router/entry" }',
  ],
  [
    `${app}/tsconfig.json`,
    '{ // paths, as the app has them\n "compilerOptions": { "paths": { "@/*": ["./src/*"] } } }',
  ],
  [
    `${app}/src/ui/index.ts`,
    'export { FormRow, type FormRowProps } from "./lists";\nexport { Stack } from "./primitives";\nexport * from "./overlays";',
  ],
  [
    `${app}/src/ui/lists/index.ts`,
    'export { FormRow, type FormRowProps } from "./FormRow";\nexport { Row } from "./Row";',
  ],
  [
    `${app}/src/ui/lists/FormRow.tsx`,
    'import { Row } from "./Row";\nexport const FormRow = Row;',
  ],
  [`${app}/src/ui/lists/Row.tsx`, "export const Row = 1;"],
  [`${app}/src/ui/primitives/index.ts`, 'export { Stack } from "./Stack";'],
  [`${app}/src/ui/primitives/Stack.tsx`, "export const Stack = 1;"],
  [`${app}/src/ui/overlays/index.ts`, 'export { Sheet } from "./Sheet";'],
  [`${app}/src/ui/overlays/Sheet.tsx`, "export const Sheet = 1;"],
  [
    `${app}/src/features/chat/ChatScreen.tsx`,
    'import { Stack } from "@/ui";\nexport const ChatScreen = Stack;',
  ],
  [
    `${app}/src/features/form/FormScreen.tsx`,
    'import { FormRow } from "@/ui";\nexport const FormScreen = FormRow;',
  ],
  [`${app}/src/features/lazy/Lazy.ts`, "export const lazy = 1;"],
  [`${app}/src/features/lone/Lone.ts`, "export const lone = 1;"],
  [
    "packages/server/common/package.json",
    '{ "name": "@server/common", "exports": { "./platform/*": "./platform/*.ts" } }',
  ],
  ["packages/server/common/platform/logger.ts", "export const log = 1;"],
  ["packages/server/api/package.json", '{ "name": "@server/api" }'],
  [
    "packages/server/api/src/app.ts",
    'import { log } from "@server/common/platform/logger";\nexport const app = log;',
  ],
  [
    "tests/server/api/app.unit.test.ts",
    'import { app } from "@server/api/src/app";\nimport { test } from "bun:test";\ntest("x", () => app);',
  ],
  [
    "tests/server/api/other.unit.test.ts",
    'import { test } from "bun:test";\ntest("x", () => 1);',
  ],
  [
    "tests/client/messenger/ui.support.ts",
    [
      "const messenger = (path: string) =>",
      "  new URL(`../../../packages/client/messenger/${path}`, import.meta.url);",
      "export const load = (path: string) => import(`${messenger(`src/ui/${path}`)}`);",
      "export const feature = (path: string) => import(`${messenger(`src/features/${path}`)}`);",
    ].join("\n"),
  ],
  [
    "tests/client/messenger/form-row.unit.test.ts",
    'import { load } from "./ui.support";\nawait load("lists/FormRow.tsx");',
  ],
  [
    "tests/client/messenger/stack.unit.test.ts",
    'import { load } from "./ui.support";\nawait load("primitives/Stack.tsx");',
  ],
  [
    "tests/client/messenger/flow.unit.test.ts",
    'import { feature } from "./ui.support";\nconst folder = "lazy";\nawait feature(`${folder}/Lazy.ts`);',
  ],
  ["packages/other/Native.swift", "struct Native {}"],
  [`${app}/modules/go/runtime.go`, "package runtime"],
  [`${app}/modules/go/other.go`, "package runtime"],
  [
    "tests/client/messenger/chat.unit.test.ts",
    'import { ChatScreen } from "../../../packages/client/messenger/src/features/chat/ChatScreen";\nexport { ChatScreen };',
  ],
  [
    "tests/client/messenger/form-screen.unit.test.ts",
    'import { FormScreen } from "../../../packages/client/messenger/src/features/form/FormScreen";\nexport { FormScreen };',
  ],
  [
    "tests/client/messenger/lazy.unit.test.ts",
    'const lazy = await import("../../../packages/client/messenger/src/features/lazy/Lazy");\nexport { lazy };',
  ],
  [
    "tests/client/messenger/source.unit.test.ts",
    [
      'import { readdirSync } from "node:fs";',
      'const root = new URL("../../../packages/client/messenger/", import.meta.url);',
      'export const found = ["src"].flatMap((dir) => readdirSync(new URL(dir, root)));',
    ].join("\n"),
  ],
  [
    "tests/client/messenger/text.unit.test.ts",
    [
      'import { readFileSync } from "node:fs";',
      'export const row = readFileSync("packages/client/messenger/src/ui/lists/Row.tsx", "utf8");',
    ].join("\n"),
  ],
  ["packages/common/contracts/native/send.ts", "export const Send = 1;"],
  [
    "tests/common/contracts/snapshots.unit.test.ts",
    [
      'import { test } from "bun:test";',
      'const name = process.argv[2] ?? "";',
      'test("x", async () => import(`@common/contracts/${name}`));',
    ].join("\n"),
  ],
  ["tests/client/messenger/orphan.support.ts", "export const orphan = 1;"],
  ["tests/scripts/runner.unit.test.ts", "export const runner = 1;"],
  ["tests/scripts/runner.live.test.ts", "export const live = 1;"],
  ["docs/plans/plan.md", "# plan"],
]);
const graph = buildGraph(
  [...files.keys()].filter((path) => !path.startsWith("docs/")),
  (path) => files.get(path) ?? "",
);
const pick = (...changed: readonly string[]) => selectAffected(graph, changed);

test("a kit file selects the tests that load it by string path or import its name through the barrels, and no others", () => {
  expect(pick(`${app}/src/ui/lists/FormRow.tsx`).tests).toEqual([
    "tests/client/messenger/form-row.unit.test.ts",
    "tests/client/messenger/form-screen.unit.test.ts",
    "tests/client/messenger/source.unit.test.ts",
  ]);
});

test("a file named only through the barrels reaches the screens that import its name, not those that import another name", () => {
  const picked = pick(`${app}/src/ui/primitives/Stack.tsx`);
  expect(picked.tests).toEqual([
    "tests/client/messenger/chat.unit.test.ts",
    "tests/client/messenger/source.unit.test.ts",
    "tests/client/messenger/stack.unit.test.ts",
  ]);
  expect(picked.why.get("tests/client/messenger/stack.unit.test.ts")).toBe(
    `${app}/src/ui/primitives/Stack.tsx`,
  );
});

test("a file under an export-star barrel is reached through the star", () => {
  const picked = pick(`${app}/src/ui/overlays/Sheet.tsx`);
  expect(picked.tests).toEqual(["tests/client/messenger/source.unit.test.ts"]);
});

test("a file a test reads as text selects that test, and a folder walk selects the folder's files", () => {
  expect(pick(`${app}/src/ui/lists/Row.tsx`).tests).toContain(
    "tests/client/messenger/text.unit.test.ts",
  );
  expect(pick(`${app}/src/features/lone/Lone.ts`).tests).toEqual([
    "tests/client/messenger/source.unit.test.ts",
  ]);
});

test("what a reader reads is not run: a change below a read file does not select the reader", () => {
  expect(pick("packages/server/common/platform/logger.ts").tests).toEqual([
    "tests/server/api/app.unit.test.ts",
  ]);
});

test("package names resolve through the exports map and a package without one by path", () => {
  expect(pick("packages/server/api/src/app.ts").tests).toEqual([
    "tests/server/api/app.unit.test.ts",
  ]);
});

test("a dynamic import of a path is followed, and so is a template whose variables are constants of the file", () => {
  expect(pick(`${app}/src/features/lazy/Lazy.ts`).tests).toEqual([
    "tests/client/messenger/flow.unit.test.ts",
    "tests/client/messenger/lazy.unit.test.ts",
    "tests/client/messenger/source.unit.test.ts",
  ]);
});

test("with whole barrels, an import of a barrel loads everything it passes through, whichever names it lists", () => {
  const stack = `${app}/src/ui/primitives/Stack.tsx`;
  const screen = "tests/client/messenger/form-screen.unit.test.ts";
  expect(pick(stack).tests).not.toContain(screen);
  const whole = buildGraph(
    [...files.keys()].filter((path) => !path.startsWith("docs/")),
    (path) => files.get(path) ?? "",
    true,
  );
  expect(selectAffected(whole, [stack]).tests).toContain(screen);
});

test("device code no test reads selects nothing and says so, and a Go change names the package to test", () => {
  expect(pick("packages/other/Native.swift")).toEqual({
    tests: [],
    why: new Map(),
    notes: [
      "no test reads packages/other/Native.swift (device code: the device run covers it)",
    ],
  });
  expect(
    pick(`${app}/modules/go/runtime.go`, `${app}/modules/go/other.go`).notes,
  ).toEqual([`go test ./${app}/modules/go/... (a Go file changed)`]);
});

test("a change under the contracts selects the snapshot test, which imports them by a name it builds", () => {
  const found = pick("packages/common/contracts/native/send.ts");
  expect(found.tests).toContain(
    "tests/common/contracts/snapshots.unit.test.ts",
  );
  expect(found.why.get("tests/common/contracts/snapshots.unit.test.ts")).toBe(
    "packages/common/contracts/native/send.ts",
  );
  // A change elsewhere does not.
  expect(pick(`${app}/src/ui/lists/Row.tsx`).tests).not.toContain(
    "tests/common/contracts/snapshots.unit.test.ts",
  );
});

test("a changed test file selects itself, and a support file selects the tests that import it", () => {
  expect(pick("tests/server/api/other.unit.test.ts").tests).toEqual([
    "tests/server/api/other.unit.test.ts",
  ]);
  const support = pick("tests/client/messenger/ui.support.ts").tests;
  expect(support).toEqual([
    "tests/client/messenger/flow.unit.test.ts",
    "tests/client/messenger/form-row.unit.test.ts",
    "tests/client/messenger/stack.unit.test.ts",
  ]);
});

test("a change the graph cannot place selects the whole mirrored folder, never nothing", () => {
  const folder = [...files.keys()].filter((path) =>
    /^tests\/client\/messenger\/.*\.test\./.test(path),
  );
  expect(pick(`${app}/package.json`).tests).toEqual(folder.sort());
  expect(pick("tests/client/messenger/orphan.support.ts").tests).toEqual(
    folder.sort(),
  );
  expect(pick("package.json").tests).toEqual([
    "tests/scripts/runner.live.test.ts",
    "tests/scripts/runner.unit.test.ts",
  ]);
});

test("a deleted file selects the files that still import it", () => {
  const deleted = pick(`${app}/src/features/gone/Gone.ts`);
  expect(deleted.tests).toEqual(
    [...files.keys()]
      .filter((path) => /^tests\/client\/messenger\/.*\.test\./.test(path))
      .sort(),
  );
  const stale = buildGraph(
    ["tests/a.unit.test.ts", "tests/b.unit.test.ts"],
    (path) =>
      path === "tests/a.unit.test.ts" ? 'import "./gone";' : "export {};",
  );
  expect(selectAffected(stale, ["tests/gone.ts"]).tests).toEqual([
    "tests/a.unit.test.ts",
  ]);
});

test("documents select nothing, and a source file no test reaches is said so", () => {
  expect(pick("docs/plans/plan.md")).toMatchObject({ tests: [], notes: [] });
  const lone = buildGraph(["src/a.ts"], () => "export const a = 1;");
  expect(selectAffected(lone, ["src/a.ts"])).toMatchObject({
    tests: [],
    notes: ["no test reaches src/a.ts (typecheck and lint cover it)"],
  });
});

test("the scan keeps value imports and drops type-only ones, and tells a barrel from a file that only has exports", () => {
  const scan = scanSource(
    "a.ts",
    'import type { T } from "./types";\nimport { type U, v } from "./values";\nimport * as w from "./whole";\nexport type { X } from "./x";\nexport { y } from "./y";\nconst z = require("./z");',
  );
  expect(scan.imports).toEqual([
    { specifier: "./values", names: ["v"] },
    { specifier: "./whole", names: "all" },
    { specifier: "./y", names: ["y"] },
    { specifier: "./z", names: "all" },
  ]);
  expect(scan.barrel).toBeUndefined();
  expect(
    scanSource(
      "index.ts",
      'export * from "./a";\nexport { b as c } from "./b";',
    ).barrel,
  ).toEqual({
    names: new Map([["c", { specifier: "./b", original: "b" }]]),
    stars: ["./a"],
  });
});

test("the mirrored folder follows the package path, and files outside the packages have their own", () => {
  const tests = [
    "tests/server/api/a.unit.test.ts",
    "tests/support/b.unit.test.ts",
    "tests/scripts/c.unit.test.ts",
    "tests/lint/d.unit.test.ts",
    "tests/deploy/e.unit.test.ts",
    "tests/evals/f.unit.test.ts",
  ] as const;
  const mirror = buildGraph(tests, () => "export {};");
  const folderOf = (changed: string) => selectAffected(mirror, [changed]).tests;
  expect(folderOf("packages/server/api/package.json")).toEqual([tests[0]]);
  expect(folderOf("tests/support/clock.ts")).toEqual([tests[1]]);
  expect(folderOf("scripts/test.json")).toEqual([tests[2]]);
  expect(folderOf("tooling/eslint/rule.json")).toEqual([tests[3]]);
  expect(folderOf("deploy/fly/a.json")).toEqual([tests[4]]);
  expect(folderOf("evals/data.json")).toEqual([tests[5]]);
  expect(folderOf("bun.lock")).toEqual([tests[2]]);
});
