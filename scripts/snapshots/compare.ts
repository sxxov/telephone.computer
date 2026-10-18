import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";

// Compares a new capture set with a stored one and reports the screens that changed (plan064 NU-18):
//   bun --no-env-file scripts/snapshots/compare.ts <stored dir> <new dir> [--threshold <percent>] [--ignore-top <px>]
//       [--diff-dir <dir>]
// A capture is a PNG named <screen>--<state>.png. A screen changed when more than --threshold percent of its pixels
// differ (default 0.5), after the top --ignore-top pixels (the system status bar, whose clock moves) are left out.
// A screen that is in one set only, or whose size differs, is reported too. --diff-dir writes the changed screens'
// difference images. Exits 1 when any screen changed or is in one set only, 0 when nothing changed.

/** Raw RGBA pixels, four bytes each, row by row. */
export type Raster = { width: number; height: number; data: Uint8Array };

export type Options = {
  /** The percent of pixels that may differ before a screen counts as changed. */
  threshold: number;
  /** Rows of pixels at the top of both images that are not compared. */
  ignoreTop: number;
  /** pixelmatch's colour distance (0 to 1) under which two pixels are the same. */
  colourDistance: number;
};

export const defaultOptions: Options = {
  threshold: 0.5,
  ignoreTop: 0,
  colourDistance: 0.1,
};

export type Finding =
  | { kind: "same"; name: string; percent: number }
  | { kind: "changed"; name: string; percent: number }
  | { kind: "resized"; name: string; stored: string; current: string }
  | { kind: "missing"; name: string }
  | { kind: "added"; name: string };

/** The part of an image under its first `rows` rows, as a view of the same bytes. */
function below(image: r<Raster>, rows: number): Raster {
  const top = Math.min(rows, image.height);
  return {
    width: image.width,
    height: image.height - top,
    data: image.data.subarray(top * image.width * 4),
  };
}

/** How many pixels of two same-sized images differ, and the image of the differences. */
export function diffPixels(
  stored: r<Raster>,
  current: r<Raster>,
  options: r<Pick<Options, "ignoreTop" | "colourDistance">>,
): { differing: number; total: number; image: Uint8Array } {
  const a = below(stored, options.ignoreTop);
  const b = below(current, options.ignoreTop);
  const image = new Uint8Array(a.width * a.height * 4);
  const differing = pixelmatch(a.data, b.data, image, a.width, a.height, {
    threshold: options.colourDistance,
  });
  return { differing, total: a.width * a.height, image };
}

/** One capture against its stored twin: same, changed past the threshold, or of another size. */
export function compareRaster(
  name: string,
  stored: r<Raster>,
  current: r<Raster>,
  options: r<Options>,
): { finding: Finding; image: Uint8Array | undefined } {
  if (stored.width !== current.width || stored.height !== current.height)
    return {
      finding: {
        kind: "resized",
        name,
        stored: `${String(stored.width)}x${String(stored.height)}`,
        current: `${String(current.width)}x${String(current.height)}`,
      },
      image: undefined,
    };
  const { differing, total, image } = diffPixels(stored, current, options);
  const percent = total === 0 ? 0 : (differing / total) * 100;
  const kind = percent > options.threshold ? "changed" : "same";
  return { finding: { kind, name, percent }, image };
}

/** Every capture of both sets, by name, in name order. */
export function compareSets(
  stored: ReadonlyMap<string, r<Raster>>,
  current: ReadonlyMap<string, r<Raster>>,
  options: r<Options>,
): { findings: Finding[]; images: Map<string, Uint8Array> } {
  const findings: Finding[] = [];
  const images = new Map<string, Uint8Array>();
  const names = [...new Set([...stored.keys(), ...current.keys()])].sort();
  for (const name of names) {
    const was = stored.get(name);
    const now = current.get(name);
    if (was === undefined) findings.push({ kind: "added", name });
    else if (now === undefined) findings.push({ kind: "missing", name });
    else {
      const result = compareRaster(name, was, now, options);
      findings.push(result.finding);
      if (result.finding.kind === "changed" && result.image !== undefined)
        images.set(name, result.image);
    }
  }
  return { findings, images };
}

/** True when nothing changed: every screen is the same, none missing or added. */
export function unchanged(findings: readonly Finding[]): boolean {
  return findings.every((finding) => finding.kind === "same");
}

/** One line per screen that is not the same, then a total. */
export function report(findings: readonly Finding[]): string {
  const lines = findings.flatMap((finding) => {
    if (finding.kind === "same") return [];
    if (finding.kind === "changed")
      return [
        `changed  ${finding.name}  ${finding.percent.toFixed(2)}% of pixels`,
      ];
    if (finding.kind === "resized")
      return [
        `resized  ${finding.name}  ${finding.stored} -> ${finding.current}`,
      ];
    return [`${finding.kind.padEnd(8)} ${finding.name}`];
  });
  const same = findings.filter((finding) => finding.kind === "same").length;
  const verdict = unchanged(findings) ? "no change" : "CHANGED";
  return [
    ...lines,
    `${verdict}: ${String(same)} of ${String(findings.length)} screens the same`,
  ].join("\n");
}

/** The PNGs of a directory, by file name without the extension. */
async function readSet(dir: string): Promise<Map<string, Raster>> {
  const set = new Map<string, Raster>();
  const files = (await readdir(dir)).filter((file) => file.endsWith(".png"));
  for (const file of files.sort()) {
    const png = PNG.sync.read(Buffer.from(await readFile(join(dir, file))));
    set.set(file.slice(0, -4), {
      width: png.width,
      height: png.height,
      data: new Uint8Array(png.data),
    });
  }
  return set;
}

type Args = {
  stored: string;
  current: string;
  options: Options;
  diffDir: string | undefined;
};

const usage =
  "usage: compare.ts <stored dir> <new dir> [--threshold <percent>] [--ignore-top <px>] [--diff-dir <dir>]";

/** The command line, or a usage text when it is not one. */
export function parseArgs(argv: readonly string[]): Args | string {
  const paths: string[] = [];
  const options = { ...defaultOptions };
  let diffDir: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === "--threshold" || flag === "--ignore-top") {
      const value = Number(argv[++i]);
      if (!Number.isFinite(value) || value < 0) return usage;
      if (flag === "--threshold") options.threshold = value;
      else options.ignoreTop = Math.trunc(value);
    } else if (flag === "--diff-dir") {
      diffDir = argv[++i];
      if (diffDir === undefined) return usage;
    } else if (flag !== undefined && !flag.startsWith("--")) paths.push(flag);
    else return usage;
  }
  const [stored, current] = paths;
  if (paths.length !== 2 || stored === undefined || current === undefined)
    return usage;
  return { stored, current, options, diffDir };
}

async function main(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv);
  if (typeof args === "string") {
    console.error(args);
    return 2;
  }
  const { findings, images } = compareSets(
    await readSet(args.stored),
    await readSet(args.current),
    args.options,
  );
  console.log(report(findings));
  if (args.diffDir !== undefined) {
    await mkdir(args.diffDir, { recursive: true });
    const current = await readSet(args.current);
    for (const [name, data] of images) {
      const size = current.get(name);
      if (size === undefined) continue;
      const png = new PNG({
        width: size.width,
        height: size.height - args.options.ignoreTop,
      });
      png.data = Buffer.from(data);
      await writeFile(join(args.diffDir, `${name}.png`), PNG.sync.write(png));
    }
  }
  return unchanged(findings) ? 0 : 1;
}

if (import.meta.main) process.exitCode = await main(Bun.argv.slice(2));
