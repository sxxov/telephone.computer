import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { makeTempDir } from "./tmp";

// 5x7 glyphs for the characters the live vision call prints.
const GLYPHS: Record<string, readonly string[]> = {
  A: [".###.", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  C: [".###.", "#...#", "#....", "#....", "#....", "#...#", ".###."],
  E: ["#####", "#....", "#....", "####.", "#....", "#....", "#####"],
  F: ["#####", "#....", "#....", "####.", "#....", "#....", "#...."],
  N: ["#...#", "##..#", "#.#.#", "#..##", "#...#", "#...#", "#...#"],
  O: [".###.", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
  P: ["####.", "#...#", "#...#", "####.", "#....", "#....", "#...."],
  S: [".####", "#....", "#....", ".###.", "....#", "....#", "####."],
  "0": [".###.", "#...#", "#..##", "#.#.#", "##..#", "#...#", ".###."],
  "1": ["..#..", ".##..", "..#..", "..#..", "..#..", "..#..", ".###."],
  "4": ["...#.", "..##.", ".#.#.", "#..#.", "#####", "...#.", "...#."],
  ":": [".....", "..#..", "..#..", ".....", "..#..", "..#..", "....."],
  " ": [".....", ".....", ".....", ".....", ".....", ".....", "....."],
};
const SCALE = 8;
const MARGIN = 2;

function chunk(kind: string, data: r<Uint8Array>): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.byteLength);
  // Buffer.concat only reads the chunk data.
  const bytes = data as wr.unsafe<typeof data>;
  const body = Buffer.concat([Buffer.from(kind, "ascii"), bytes]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

// A grayscale PNG of black block letters on white.
export function pngWithText(text: string): Uint8Array {
  const columns = text.length * 6 - 1 + MARGIN * 2;
  const rows = 7 + MARGIN * 2;
  const width = columns * SCALE;
  const height = rows * SCALE;
  const pixels = Buffer.alloc((width + 1) * height, 255);
  for (let y = 0; y < height; y++) pixels[y * (width + 1)] = 0;
  [...text].forEach((character: string, position: number) => {
    const glyph = GLYPHS[character];
    if (glyph === undefined) throw new Error(`No glyph for ${character}`);
    glyph.forEach((line: string, row: number) => {
      [...line].forEach((cell: string, column: number) => {
        if (cell !== "#") return;
        const left = (MARGIN + position * 6 + column) * SCALE;
        const top = (MARGIN + row) * SCALE;
        for (let dy = 0; dy < SCALE; dy++)
          pixels.fill(
            0,
            (top + dy) * (width + 1) + 1 + left,
            (top + dy) * (width + 1) + 1 + left + SCALE,
          );
      });
    });
  });
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 0, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", new Uint8Array(0)),
  ]);
}

/** A 440 Hz tone of `seconds` as 16 kHz mono PCM16 WAV: synthetic audio with a known duration. */
export function toneWav(seconds: number): Uint8Array {
  const samples = Math.round(seconds * 16_000);
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write("RIFF", 0, "ascii");
  wav.writeUInt32LE(36 + samples * 2, 4);
  wav.write("WAVEfmt ", 8, "ascii");
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(16_000, 24);
  wav.writeUInt32LE(32_000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36, "ascii");
  wav.writeUInt32LE(samples * 2, 40);
  for (let index = 0; index < samples; index++)
    wav.writeInt16LE(
      Math.round(8000 * Math.sin((2 * Math.PI * 440 * index) / 16_000)),
      44 + index * 2,
    );
  return wav;
}

// Speech from the macOS `say` command as 16 kHz mono PCM16 WAV.
export async function spokenWav(
  text: string,
): Promise<{ bytes: Uint8Array; durationSeconds: number }> {
  const directory = await makeTempDir("telephone-computer-llm-audio-");
  try {
    const path = join(directory, "speech.wav");
    const spoken = Bun.spawnSync([
      "say",
      "-o",
      path,
      "--file-format=WAVE",
      "--data-format=LEI16@16000",
      text,
    ]);
    if (spoken.exitCode !== 0) throw new Error("say failed");
    const bytes = new Uint8Array(await readFile(path));
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let dataBytes = 0;
    let audible = false;
    for (let offset = 12; offset + 8 <= bytes.byteLength;) {
      const size = view.getUint32(offset + 4, true);
      const name = String.fromCharCode(...bytes.subarray(offset, offset + 4));
      if (name === "data") {
        dataBytes = size;
        for (let sample = 0; sample + 1 < size && !audible; sample += 2)
          audible = view.getInt16(offset + 8 + sample, true) !== 0;
      }
      offset += 8 + size + (size % 2);
    }
    // A silent file would still be billed, so fail before the paid call.
    if (dataBytes === 0 || !audible) throw new Error("say produced no audio");
    return { bytes, durationSeconds: dataBytes / (16_000 * 2) };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
