import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { environmentKeys } from "../../scripts/guard-ast.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
const MESSENGER = "packages/client/messenger";
const LEGACY = "legacy (deleted at P3-08)";
const sourceFile = /\.(?:[cm]?[jt]s|[jt]sx)$/;

type AppKeys = { section: string; source: string; keys: string[] };

function read(path: string): string {
  return readFileSync(join(root, path), "utf8");
}

function exampleSections(text: string): Map<string, string[]> {
  const sections = new Map<string, string[]>();
  let current = "";
  for (const line of text.split(/\r?\n/)) {
    const heading =
      /^# (@[a-z-]+\/[a-z-]+|legacy \(deleted at P3-08\))(?:\s|$)/.exec(line);
    if (heading?.[1] !== undefined) current = heading[1];
    const key = /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(line)?.[1];
    if (key !== undefined)
      sections.set(current, [...(sections.get(current) ?? []), key]);
  }
  return sections;
}

function serverApps(): AppKeys[] {
  const server = join(root, "packages/server");
  return readdirSync(server, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `packages/server/${entry.name}/src/env.ts`)
    .filter((path) => existsSync(join(root, path)))
    .map((path) => {
      const found = environmentKeys(path, read(path));
      expect(found.invalid).toBe(false);
      return {
        section: `@server/${path.split("/")[2]}`,
        source: path,
        keys: found.keys,
      };
    });
}

function messengerKeys(): AppKeys {
  const files = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard", MESSENGER],
    { cwd: root, encoding: "utf8" },
  )
    .split("\0")
    .filter((path) => sourceFile.test(path));
  const keys = new Set(
    files.flatMap(
      (path) => read(path).match(/\bEXPO_PUBLIC_[A-Z0-9_]+/g) ?? [],
    ),
  );
  return { section: "@client/messenger", source: MESSENGER, keys: [...keys] };
}

function missing(text: string, apps: r<AppKeys[]>): string[] {
  const sections = exampleSections(text);
  return apps.flatMap((app) =>
    app.keys
      .filter((key) => !(sections.get(app.section) ?? []).includes(key))
      .map((key) => `${app.section}: ${key} (${app.source})`),
  );
}

describe(".env.example", () => {
  const example = read(".env.example");
  const apps = [...serverApps(), messengerKeys()];

  test("finds the API Env schema and the messenger's public names", () => {
    expect(apps.map((app) => app.section)).toContain("@server/api");
    expect(apps.find((app) => app.section === "@server/api")?.keys).toContain(
      "SENTRY_DSN_API",
    );
    expect(
      apps.find((app) => app.section === "@client/messenger")?.keys,
    ).toContain("EXPO_PUBLIC_CONTROL_URL");
  });

  test("lists every key each app reads in that app's section", () => {
    expect(missing(example, apps)).toEqual([]);
  });

  test("fails when an app key is missing", () => {
    for (const app of apps) {
      for (const key of app.keys) {
        const without = example
          .split("\n")
          .filter((line) => !line.startsWith(`${key}=`))
          .join("\n");
        const reported = missing(without, apps);
        expect(reported).toContain(`${app.section}: ${key} (${app.source})`);
        expect(reported.every((line) => line.includes(`: ${key} (`))).toBe(
          true,
        );
      }
    }
  });

  test("declares each key once per section and keeps app keys out of the legacy section", () => {
    const sections = exampleSections(example);
    for (const keys of sections.values())
      expect(keys.length).toBe(new Set(keys).size);
    const appKeys = new Set(apps.flatMap((app) => app.keys));
    expect(
      (sections.get(LEGACY) ?? []).filter((key) => appKeys.has(key)),
    ).toEqual([]);
    expect(sections.get("") ?? []).toEqual([]);
  });
});
