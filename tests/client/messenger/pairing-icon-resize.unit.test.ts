import { expect, test } from "bun:test";
import { createRequire } from "node:module";
import { deflateSync, inflateSync } from "node:zlib";
import { fileURLToPath } from "node:url";

// The Live Activity's icon is written at the size it is drawn (plan064 NU-14), by a
// dependency-free resizer in the config plugin's folder.

const messenger = fileURLToPath(
  new URL("../../../packages/client/messenger/", import.meta.url),
);
const { resizePng } = createRequire(messenger)(
  "./plugins/pairing-widget/resize-png.cjs",
) as { resizePng(png: r<Buffer>, size: number): Buffer };

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function chunk(type: string, data: r<Buffer>) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "latin1");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(Bun.hash.crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

/** A PNG of `rows` of raw pixel bytes, each row stored with `filter` (0 none, 1 sub, 2 up). */
function makePng(
  width: number,
  colorType: number,
  rows: readonly (readonly number[])[],
  options: r<{ depth?: number; interlace?: number; filter?: 0 | 1 | 2 }> = {},
) {
  const bytes = colorType === 6 ? 4 : colorType === 2 ? 3 : 1;
  const filter = options.filter ?? 0;
  const stored = rows.flatMap((row, at) => [
    filter,
    ...row.map((value, index) => {
      const left = index >= bytes ? row[index - bytes]! : 0;
      const up = at > 0 ? rows[at - 1]![index]! : 0;
      return (value - (filter === 1 ? left : filter === 2 ? up : 0)) & 0xff;
    }),
  ]);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(rows.length, 4);
  header.set([options.depth ?? 8, colorType, 0, 0, options.interlace ?? 0], 8);
  return Buffer.concat([
    SIGNATURE,
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.from(stored))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** The RGBA pixels of a PNG the resizer wrote (8-bit RGBA, filter 0), by row. */
function pixels(png: r<Buffer>) {
  const size = png.readUInt32BE(16);
  expect(png.readUInt32BE(20)).toBe(size);
  expect([...png.subarray(24, 29)]).toEqual([8, 6, 0, 0, 0]);
  const data: Buffer[] = [];
  for (let at = 8; at < png.length; at += 12 + png.readUInt32BE(at))
    if (png.toString("latin1", at + 4, at + 8) === "IDAT")
      data.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)));
  const raw = inflateSync(Buffer.concat(data));
  return Array.from({ length: size }, (_, row) =>
    Array.from({ length: size }, (_, column) => {
      const start = row * (size * 4 + 1) + 1 + column * 4;
      return [...raw.subarray(start, start + 4)];
    }),
  );
}

const RED = [255, 0, 0, 255];
const GREEN = [0, 255, 0, 255];
const BLUE = [0, 0, 255, 255];
const WHITE = [255, 255, 255, 255];

/** A 4 x 4 image of four 2 x 2 blocks: red and green above, blue and white below. */
function blocks() {
  const top = [...RED, ...RED, ...GREEN, ...GREEN];
  const bottom = [...BLUE, ...BLUE, ...WHITE, ...WHITE];
  return [top, top, bottom, bottom];
}

test("a block of one colour keeps its colour, for every row filter", () => {
  for (const filter of [0, 1, 2] as const)
    expect(pixels(resizePng(makePng(4, 6, blocks(), { filter }), 2))).toEqual([
      [RED, GREEN],
      [BLUE, WHITE],
    ]);
});

test("pixels are averaged by the area they cover, and by alpha so a clear edge does not darken colour", () => {
  // Four opaque colours become their mean.
  const mean = pixels(
    resizePng(
      makePng(2, 6, [
        [...RED, ...GREEN],
        [...BLUE, ...WHITE],
      ]),
      1,
    ),
  );
  expect(mean).toEqual([[[128, 128, 128, 255]]]);
  // An opaque red beside a clear pixel is half-transparent red, not dark red.
  expect(
    pixels(
      resizePng(
        makePng(2, 6, [
          [...RED, 0, 0, 0, 0],
          [...RED, 0, 0, 0, 0],
        ]),
        1,
      ),
    ),
  ).toEqual([[[255, 0, 0, 128]]]);
  // A source that is not a whole multiple of the target is still covered fully: 3 px to 2.
  const three = pixels(
    resizePng(
      makePng(3, 6, [
        [...RED, ...RED, ...RED],
        [...RED, ...RED, ...RED],
        [...RED, ...RED, ...RED],
      ]),
      2,
    ),
  );
  expect(three.flat()).toEqual([RED, RED, RED, RED]);
});

test("an RGB icon without alpha comes out opaque", () => {
  const rgb = makePng(2, 2, [
    [255, 0, 0, 255, 0, 0],
    [255, 0, 0, 255, 0, 0],
  ]);
  expect(pixels(resizePng(rgb, 1))).toEqual([[RED]]);
});

test("the output is a valid PNG: signature, header, one data chunk and an end chunk with correct checksums", () => {
  const png = resizePng(makePng(4, 6, blocks()), 2);
  expect(png.subarray(0, 8).equals(SIGNATURE)).toBe(true);
  const types: string[] = [];
  for (let at = 8; at < png.length; at += 12 + png.readUInt32BE(at)) {
    const length = png.readUInt32BE(at);
    types.push(png.toString("latin1", at + 4, at + 8));
    expect(png.readUInt32BE(at + 8 + length)).toBe(
      Bun.hash.crc32(png.subarray(at + 4, at + 8 + length)),
    );
  }
  expect(types).toEqual(["IHDR", "IDAT", "IEND"]);
});

test("an icon the resizer cannot read faithfully is refused with the reason", () => {
  const row = [...RED, ...RED];
  const refused = [
    [makePng(2, 6, [row, row], { interlace: 1 }), 1, "not interlaced"],
    [makePng(2, 6, [row, row], { depth: 16 }), 1, "8-bit RGB or RGBA"],
    [
      makePng(2, 3, [
        [0, 1],
        [1, 0],
      ]),
      1,
      "8-bit RGB or RGBA",
    ],
    [makePng(2, 6, [row, row]), 4, "at least 4 px"],
    [makePng(2, 6, [row]), 1, "square"],
    [Buffer.from("not a png"), 1, "Not a PNG"],
  ] as const;
  for (const [png, size, reason] of refused)
    expect(() => resizePng(png, size)).toThrow(reason);
});
