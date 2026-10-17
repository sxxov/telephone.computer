// Shrinks a PNG for the Live Activity's asset catalogue (plan064 NU-14).
//
// The activity draws the app's icon at 24 pt, up to about 43 pt at the largest
// Dynamic Type size, so a 1024 px icon would be decoded at full size inside an
// extension with a small memory limit for no visible gain. The plugin writes
// the icon at `size` pixels instead. This is a dependency-free box filter over
// the 8-bit RGB and RGBA, non-interlaced PNGs that app icons are; it needs
// nothing beyond node:zlib, so a prebuild on any machine gives the same files.
const { deflateSync, inflateSync } = require("node:zlib");

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const RGB = 2;
const RGBA = 6;

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let bit = 0; bit < 8; bit++)
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "latin1");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

// The chunks of a PNG, by type; the image data chunks are joined.
function readChunks(png) {
  if (!png.subarray(0, 8).equals(SIGNATURE)) throw new Error("Not a PNG");
  const found = { IHDR: null, IDAT: [] };
  for (let at = 8; at < png.length;) {
    const length = png.readUInt32BE(at);
    const type = png.toString("latin1", at + 4, at + 8);
    const data = png.subarray(at + 8, at + 8 + length);
    if (type === "IHDR") found.IHDR = data;
    if (type === "IDAT") found.IDAT.push(data);
    at += 12 + length;
  }
  if (found.IHDR === null) throw new Error("PNG has no header");
  return { header: found.IHDR, data: Buffer.concat(found.IDAT) };
}

function paeth(left, up, upLeft) {
  const estimate = left + up - upLeft;
  const toLeft = Math.abs(estimate - left);
  const toUp = Math.abs(estimate - up);
  const toUpLeft = Math.abs(estimate - upLeft);
  if (toLeft <= toUp && toLeft <= toUpLeft) return left;
  return toUp <= toUpLeft ? up : upLeft;
}

// Undoes the per-row filters: the pixels as rows of `bytes` bytes.
function unfilter(raw, width, height, bytes) {
  const stride = width * bytes;
  const pixels = Buffer.alloc(stride * height);
  for (let row = 0; row < height; row++) {
    const filter = raw[row * (stride + 1)];
    const source = row * (stride + 1) + 1;
    for (let at = 0; at < stride; at++) {
      const left = at >= bytes ? pixels[row * stride + at - bytes] : 0;
      const up = row > 0 ? pixels[(row - 1) * stride + at] : 0;
      const upLeft =
        row > 0 && at >= bytes ? pixels[(row - 1) * stride + at - bytes] : 0;
      const predicted = [
        0,
        left,
        up,
        (left + up) >> 1,
        paeth(left, up, upLeft),
      ];
      if (filter > 4) throw new Error("PNG row has an unknown filter");
      pixels[row * stride + at] = (raw[source + at] + predicted[filter]) & 0xff;
    }
  }
  return pixels;
}

/** Decodes an 8-bit RGB or RGBA, non-interlaced PNG to RGBA pixels. */
function decodePng(png) {
  const { header, data } = readChunks(png);
  const width = header.readUInt32BE(0);
  const height = header.readUInt32BE(4);
  const [depth, colorType, , , interlace] = header.subarray(8, 13);
  if (
    depth !== 8 ||
    (colorType !== RGB && colorType !== RGBA) ||
    interlace !== 0
  )
    throw new Error(
      "The Live Activity needs the app's icon as an 8-bit RGB or RGBA PNG that is not interlaced",
    );
  const bytes = colorType === RGBA ? 4 : 3;
  const pixels = unfilter(inflateSync(data), width, height, bytes);
  if (bytes === 4) return { width, height, rgba: pixels };
  const rgba = Buffer.alloc(width * height * 4, 255);
  for (let at = 0; at < width * height; at++)
    pixels.copy(rgba, at * 4, at * 3, at * 3 + 3);
  return { width, height, rgba };
}

// The average of the source pixels one output pixel covers, weighted by the
// share of each it covers, with colour weighted by alpha so a transparent
// edge does not darken its neighbours.
function averageAt(image, scale, column, row) {
  const left = column * scale;
  const top = row * scale;
  let alpha = 0;
  const colour = [0, 0, 0];
  let area = 0;
  for (
    let y = Math.floor(top);
    y < Math.min(image.height, Math.ceil(top + scale));
    y++
  ) {
    const heightShare = Math.min(y + 1, top + scale) - Math.max(y, top);
    for (
      let x = Math.floor(left);
      x < Math.min(image.width, Math.ceil(left + scale));
      x++
    ) {
      const weight =
        heightShare * (Math.min(x + 1, left + scale) - Math.max(x, left));
      const at = (y * image.width + x) * 4;
      const a = image.rgba[at + 3] * weight;
      for (let channel = 0; channel < 3; channel++)
        colour[channel] += image.rgba[at + channel] * a;
      alpha += a;
      area += weight;
    }
  }
  if (alpha === 0) return [0, 0, 0, 0];
  return [
    ...colour.map((sum) => Math.round(sum / alpha)),
    Math.round(alpha / area),
  ];
}

/**
 * The PNG `png` scaled down to `size` by `size` pixels, as 8-bit RGBA. The
 * icon must be square and at least `size` pixels wide.
 */
function resizePng(png, size) {
  const image = decodePng(png);
  if (image.width !== image.height || image.width < size)
    throw new Error(
      `The Live Activity needs a square app icon of at least ${size} px`,
    );
  const scale = image.width / size;
  const rows = Buffer.alloc((size * 4 + 1) * size);
  for (let row = 0; row < size; row++)
    for (let column = 0; column < size; column++)
      rows.set(
        averageAt(image, scale, column, row),
        row * (size * 4 + 1) + 1 + column * 4,
      );
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, RGBA, 0, 0, 0], 8);
  return Buffer.concat([
    SIGNATURE,
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

module.exports = { resizePng };
