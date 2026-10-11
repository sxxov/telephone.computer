import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { makeTempDir } from "../support/tmp.js";

const configuration = readFileSync(
  resolve(import.meta.dir, "../../knip.jsonc"),
  "utf8",
);
const cli = resolve(import.meta.dir, "../../node_modules/knip/bin/knip.js");

// spawns Knip; Bun's 5 s default is not part of the behaviour under test
test("production Knip accepts a reachable export and reports an export used only by a test", async () => {
  const root = await makeTempDir("telephone-computer-knip-");
  try {
    const files: Record<string, string> = {
      "package.json": JSON.stringify({
        name: "knip-public-interface-test",
        private: true,
        type: "module",
        workspaces: ["packages/*/*"],
      }),
      "knip.jsonc": configuration,
      "packages/common/contracts/package.json": JSON.stringify({
        name: "@common/contracts",
        type: "module",
        exports: { "./api": "./api.ts" },
      }),
      "packages/common/contracts/api.ts": "export const reachable = 1;\n",
      "packages/client/messenger/package.json": JSON.stringify({
        name: "@client/messenger",
        private: true,
        type: "module",
        main: "index.ts",
        dependencies: { "@common/contracts": "workspace:*" },
      }),
      "packages/client/messenger/index.ts":
        "import { reachable } from '@common/contracts/api';\nprocess.stdout.write(String(reachable));\n",
    };
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(resolve(root, path)), { recursive: true });
      writeFileSync(resolve(root, path), text);
    }
    const run = () =>
      Bun.spawnSync(
        [
          process.execPath,
          "--no-env-file",
          cli,
          "--production",
          "--reporter",
          "json",
        ],
        { cwd: root, env: { PATH: process.env.PATH } },
      );
    const reachable = run();
    expect(reachable.stderr.toString()).toBe("");
    expect(JSON.parse(reachable.stdout.toString())).toEqual({ issues: [] });
    expect(reachable.exitCode).toBe(0);

    writeFileSync(
      resolve(root, "packages/common/contracts/api.ts"),
      "export const reachable = 1;\nexport const testOnly = 17;\n",
    );
    mkdirSync(resolve(root, "tests"), { recursive: true });
    writeFileSync(
      resolve(root, "tests/consumer.unit.test.ts"),
      "import { expect, test } from 'bun:test';\nimport { testOnly } from '../packages/common/contracts/api.js';\ntest('reads the test-only export', () => expect(testOnly).toBe(17));\n",
    );
    const testOnly = run();
    expect(testOnly.exitCode).toBe(1);
    const report = JSON.parse(testOnly.stdout.toString());
    expect(report.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          file: "packages/common/contracts/api.ts",
          exports: expect.arrayContaining([
            expect.objectContaining({ name: "testOnly" }),
          ]),
        }),
      ]),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 30_000);
