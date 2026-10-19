import { expect, test } from "bun:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

// The app's Babel config (DR-21): a debug build compiles the shared packages without Fast Refresh. Fast Refresh names
// a function passed to a call that sets a PascalCase constant (`_c`, `_c2`, ...), and ArkType keys compiled
// predicates by function name, numbering repeats, so `_c` taken a sixth time became `_c6` and replaced another
// module's `_c6` predicate: every memory read failed to parse in a debug build.

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const APP = `${ROOT}packages/client/messenger`;
/** The one Babel call this test makes. */
type Babel = {
  transformSync(
    code: string,
    options: r<Record<string, unknown>>,
  ): { code?: string | null } | null;
};

// Babel is the app's toolchain's (expo → @expo/metro-config), not a dependency of the tests.
const fromExpo = createRequire(
  createRequire(`${APP}/package.json`).resolve("expo/package.json"),
);
const babel = createRequire(
  fromExpo.resolve("@expo/metro-config/package.json"),
)("@babel/core") as Babel;

const CONTRACT = [
  'import { type } from "arktype";',
  'export const Content = type("string").narrow((text: string) => text.trim() !== "");',
].join("\n");

/** How Metro asks for a debug build, with Fast Refresh on. */
const METRO_DEBUG = {
  name: "metro",
  bundler: "metro",
  platform: "ios",
  isDev: true,
  isHMREnabled: true,
};

/** The code a Metro debug build makes of the contract at `filename`. */
function debugBuild(filename: string): string {
  const out = babel.transformSync(CONTRACT, {
    filename,
    configFile: `${APP}/babel.config.cjs`,
    babelrc: false,
    cwd: APP,
    caller: METRO_DEBUG,
  });
  return out?.code ?? "";
}

test("a debug build keeps the shared packages' ArkType predicates unnamed, and Fast Refresh for the app's own code", () => {
  const refreshName = /\b_c\d*\s*=\s*text\s*=>/;
  for (const shared of [
    "packages/common/contracts/memory.ts",
    "packages/server/common/memory/brief.ts",
  ]) {
    const code = debugBuild(`${ROOT}${shared}`);
    expect(code).toContain(".narrow(text");
    expect(code).not.toMatch(refreshName);
    expect(code).not.toContain("$RefreshReg$");
  }
  // The app's own files still get Fast Refresh, so the check above is not vacuous.
  const own = debugBuild(`${APP}/src/features/conversation/memory-marks.ts`);
  expect(own).toMatch(refreshName);
  expect(own).toContain("$RefreshReg$");
});
