import { readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

// Lists a capture run's sets in one manifest (plan064 NU-18):
//   bun --no-env-file scripts/snapshots/manifest.ts <captures dir> --platform android --commit <hash> [--date <ISO>]
// <captures dir>/<platform>/<set>/ holds one set: <screen>--<state>.png files, where the set is light, dark,
// light-large or dark-large (the appearance, then "-large" for the largest text size). It writes
// <captures dir>/manifest.json: the commit, the date and, per capture, its screen, state, appearance, text size and file.

export type Appearance = "light" | "dark";
export type TextSize = "default" | "large";

export type Capture = {
  screen: string;
  state: string;
  platform: string;
  appearance: Appearance;
  textSize: TextSize;
  file: string;
};

export type Manifest = {
  commit: string;
  date: string;
  platform: string;
  captures: Capture[];
};

/** The appearance and text size a set's directory name stands for; undefined for a name that is none. */
export function parseSet(
  set: string,
): { appearance: Appearance; textSize: TextSize } | undefined {
  const match = /^(light|dark)(-large)?$/.exec(set);
  const appearance = match?.[1];
  if (appearance !== "light" && appearance !== "dark") return undefined;
  return {
    appearance,
    textSize: match?.[2] === undefined ? "default" : "large",
  };
}

/** The screen and state a capture's file name says: `chats--space-tab.png` is the Chats screen, in its space-tab state. */
export function parseName(
  file: string,
): { screen: string; state: string } | undefined {
  const match = /^(.+?)--(.+)\.png$/.exec(file);
  const screen = match?.[1];
  const state = match?.[2];
  return screen === undefined || state === undefined
    ? undefined
    : { screen, state };
}

/** The captures of one set's files, in file-name order; files that are not captures are left out. */
export function setCaptures(
  platform: string,
  set: string,
  files: readonly string[],
): Capture[] {
  const kind = parseSet(set);
  if (kind === undefined) return [];
  return [...files].sort().flatMap((file) => {
    const named = parseName(file);
    if (named === undefined) return [];
    return [
      { ...named, platform, ...kind, file: `${platform}/${set}/${file}` },
    ];
  });
}

async function main(argv: readonly string[]): Promise<number> {
  const [dir, ...rest] = argv;
  const option = (name: string) => {
    const at = rest.indexOf(name);
    return at < 0 ? undefined : rest[at + 1];
  };
  const platform = option("--platform");
  const commit = option("--commit");
  if (dir === undefined || platform === undefined || commit === undefined) {
    console.error(
      "usage: manifest.ts <captures dir> --platform <name> --commit <hash> [--date <ISO>]",
    );
    return 2;
  }
  const sets = (await readdir(join(dir, platform), { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  const captures: Capture[] = [];
  for (const set of sets)
    captures.push(
      ...setCaptures(platform, set, await readdir(join(dir, platform, set))),
    );
  const manifest: Manifest = {
    commit,
    date: option("--date") ?? new Date().toISOString(),
    platform,
    captures,
  };
  await writeFile(
    join(dir, "manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  console.log(
    `${String(captures.length)} captures in ${String(sets.length)} sets`,
  );
  return 0;
}

if (import.meta.main) process.exitCode = await main(Bun.argv.slice(2));
