import { expect, test } from "bun:test";
import {
  compareRaster,
  compareSets,
  defaultOptions,
  parseArgs,
  report,
  unchanged,
  type Raster,
} from "../../scripts/snapshots/compare.js";
import {
  parseName,
  parseSet,
  setCaptures,
} from "../../scripts/snapshots/manifest.js";

/** A width x height image of one colour. */
function plain(width: number, height: number, rgba: readonly number[]): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let at = 0; at < data.length; at += 4) data.set(rgba, at);
  return { width, height, data };
}

/** The same image with `count` pixels of the first rows turned another colour. */
function marked(
  image: r<Raster>,
  count: number,
  rgba: readonly number[],
): Raster {
  const data = new Uint8Array(image.data);
  for (let pixel = 0; pixel < count; pixel++) data.set(rgba, pixel * 4);
  return { width: image.width, height: image.height, data };
}

const WHITE = [255, 255, 255, 255];
const BLACK = [0, 0, 0, 255];

test("an image equal to its stored twin is the same", () => {
  const { finding } = compareRaster(
    "chats--all",
    plain(10, 10, WHITE),
    plain(10, 10, WHITE),
    defaultOptions,
  );
  expect(finding).toEqual({ kind: "same", name: "chats--all", percent: 0 });
});

test("a change under the threshold is the same and one over it is changed, with the share of pixels", () => {
  const stored = plain(10, 10, WHITE);
  const options = { ...defaultOptions, threshold: 5 };
  const small = compareRaster(
    "a--b",
    stored,
    marked(stored, 5, BLACK),
    options,
  ).finding;
  expect(small).toEqual({ kind: "same", name: "a--b", percent: 5 });
  const large = compareRaster(
    "a--b",
    stored,
    marked(stored, 6, BLACK),
    options,
  );
  expect(large.finding).toEqual({ kind: "changed", name: "a--b", percent: 6 });
  expect(large.image).toBeDefined();
});

test("a colour change too small for the colour distance is no change", () => {
  const stored = plain(4, 4, [200, 200, 200, 255]);
  const { finding } = compareRaster(
    "a--b",
    stored,
    plain(4, 4, [201, 200, 200, 255]),
    {
      ...defaultOptions,
      threshold: 0,
    },
  );
  expect(finding.kind).toBe("same");
});

test("the rows at the top, where the status bar clock moves, are not compared", () => {
  const stored = plain(10, 10, WHITE);
  const current = marked(stored, 10, BLACK);
  expect(
    compareRaster("a--b", stored, current, defaultOptions).finding.kind,
  ).toBe("changed");
  const ignoring = { ...defaultOptions, ignoreTop: 1 };
  expect(compareRaster("a--b", stored, current, ignoring).finding.kind).toBe(
    "same",
  );
});

test("images of two sizes are reported as resized", () => {
  const { finding } = compareRaster(
    "a--b",
    plain(10, 10, WHITE),
    plain(10, 12, WHITE),
    defaultOptions,
  );
  expect(finding).toEqual({
    kind: "resized",
    name: "a--b",
    stored: "10x10",
    current: "10x12",
  });
});

test("two sets report what is the same, changed, missing and added, in name order, and the report says so", () => {
  const white = plain(10, 10, WHITE);
  const stored = new Map([
    ["b--b", white],
    ["a--a", white],
    ["c--c", white],
  ]);
  const current = new Map([
    ["a--a", white],
    ["b--b", marked(white, 50, BLACK)],
    ["d--d", white],
  ]);
  const { findings, images } = compareSets(stored, current, defaultOptions);
  expect(findings.map((finding) => `${finding.kind} ${finding.name}`)).toEqual([
    "same a--a",
    "changed b--b",
    "missing c--c",
    "added d--d",
  ]);
  expect([...images.keys()]).toEqual(["b--b"]);
  expect(unchanged(findings)).toBe(false);
  expect(report(findings)).toBe(
    [
      "changed  b--b  50.00% of pixels",
      "missing  c--c",
      "added    d--d",
      "CHANGED: 1 of 4 screens the same",
    ].join("\n"),
  );
});

test("a set compared with itself reports no change", () => {
  const set = new Map([
    ["a--a", plain(10, 10, WHITE)],
    ["b--b", plain(10, 10, BLACK)],
  ]);
  const { findings } = compareSets(set, set, defaultOptions);
  expect(unchanged(findings)).toBe(true);
  expect(report(findings)).toBe("no change: 2 of 2 screens the same");
});

test("the command line takes two directories and the options, and nothing else", () => {
  expect(parseArgs(["a", "b"])).toEqual({
    stored: "a",
    current: "b",
    options: defaultOptions,
    diffDir: undefined,
  });
  expect(
    parseArgs([
      "a",
      "b",
      "--threshold",
      "2",
      "--ignore-top",
      "130.9",
      "--diff-dir",
      "d",
    ]),
  ).toEqual({
    stored: "a",
    current: "b",
    options: { ...defaultOptions, threshold: 2, ignoreTop: 130 },
    diffDir: "d",
  });
  for (const bad of [
    ["a"],
    ["a", "b", "c"],
    ["a", "b", "--threshold"],
    ["a", "b", "--threshold", "x"],
    ["a", "b", "--what"],
  ])
    expect(typeof parseArgs(bad)).toBe("string");
});

test("a set's directory names its appearance and text size", () => {
  expect(parseSet("light")).toEqual({
    appearance: "light",
    textSize: "default",
  });
  expect(parseSet("dark-large")).toEqual({
    appearance: "dark",
    textSize: "large",
  });
  expect(parseSet("sepia")).toBeUndefined();
  expect(parseSet("light-small")).toBeUndefined();
});

test("a capture's file name names its screen and state", () => {
  expect(parseName("chats--space-tab.png")).toEqual({
    screen: "chats",
    state: "space-tab",
  });
  expect(parseName("new-space-chats--select-all.png")).toEqual({
    screen: "new-space-chats",
    state: "select-all",
  });
  expect(parseName("notes.png")).toBeUndefined();
  expect(parseName("chats--all.log")).toBeUndefined();
});

test("a set's manifest entries are its captures in name order, each with its set's appearance and size", () => {
  expect(
    setCaptures("android", "dark-large", [
      "settings--top.png",
      "run.log",
      "chats--all.png",
    ]),
  ).toEqual([
    {
      screen: "chats",
      state: "all",
      platform: "android",
      appearance: "dark",
      textSize: "large",
      file: "android/dark-large/chats--all.png",
    },
    {
      screen: "settings",
      state: "top",
      platform: "android",
      appearance: "dark",
      textSize: "large",
      file: "android/dark-large/settings--top.png",
    },
  ]);
  expect(setCaptures("android", "tmp", ["chats--all.png"])).toEqual([]);
});
