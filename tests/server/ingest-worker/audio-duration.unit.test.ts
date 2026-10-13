import { audioSeconds } from "@server/ingest-worker/pipeline/audio-duration";
import { describe, expect, test } from "bun:test";
import { toneWav } from "../../support/llm-media";

// Minimal containers with known play times; only the fields the reader uses are real.

function u16le(value: number): Buffer {
  const bytes = Buffer.alloc(2);
  bytes.writeUInt16LE(value);
  return bytes;
}

function u32le(value: number): Buffer {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32LE(value);
  return bytes;
}

function oggPage(granule: bigint, payload: r<Uint8Array>): Buffer {
  const header = Buffer.alloc(28);
  header.write("OggS", 0, "ascii");
  header.writeBigInt64LE(granule, 6);
  header.writeUInt32LE(1, 14);
  header[26] = 1;
  header[27] = payload.byteLength;
  return Buffer.concat([header, payload as wr.unsafe<typeof payload>]);
}

function ogg(head: r<Uint8Array>, lastGranule: bigint): Buffer {
  const audio = Buffer.alloc(40, 7);
  return Buffer.concat([
    oggPage(0n, head),
    oggPage(-1n, audio),
    oggPage(lastGranule, audio),
  ]);
}

const OPUS_HEAD = Buffer.concat([
  Buffer.from("OpusHead", "ascii"),
  Buffer.from([1, 1]),
  u16le(312),
  u32le(48_000),
  Buffer.alloc(3),
]);
const VORBIS_HEAD = Buffer.concat([
  Buffer.from("\u0001vorbis", "latin1"),
  u32le(0),
  Buffer.from([1]),
  u32le(44_100),
  Buffer.alloc(14),
]);

function box(type: string, ...content: readonly r<Uint8Array>[]): Buffer {
  const body = Buffer.concat(
    content.map((part) => part as wr.unsafe<typeof part>),
  );
  const header = Buffer.alloc(8);
  header.writeUInt32BE(8 + body.byteLength);
  header.write(type, 4, "ascii");
  return Buffer.concat([header, body]);
}

function mvhd(version: 0 | 1, timescale: number, duration: number): Buffer {
  const fields = Buffer.alloc(version === 1 ? 108 : 96);
  fields[0] = version;
  if (version === 1) {
    fields.writeUInt32BE(timescale, 20);
    fields.writeBigUInt64BE(BigInt(duration), 24);
  } else {
    fields.writeUInt32BE(timescale, 12);
    fields.writeUInt32BE(duration, 16);
  }
  return box("mvhd", fields);
}

function mp4(movieHeader: r<Uint8Array>): Buffer {
  return Buffer.concat([
    box("ftyp", Buffer.from("M4A \u0000\u0000\u0000\u0000", "latin1")),
    box("mdat", Buffer.alloc(64, 3)),
    box("moov", movieHeader),
  ]);
}

/** `count` MPEG frames of `length` bytes after an ID3v2 tag of 20 bytes. */
function mp3(header: readonly number[], length: number, count: number) {
  const frame = Buffer.alloc(length);
  frame.set(header);
  const tag = Buffer.concat([
    Buffer.from("ID3", "ascii"),
    Buffer.from([3, 0, 0, 0, 0, 0, 20]),
    Buffer.alloc(20),
  ]);
  return Buffer.concat([tag, ...Array.from({ length: count }, () => frame)]);
}

function ebml(
  id: readonly number[],
  size: readonly number[],
  body = Buffer.alloc(0),
) {
  return Buffer.concat([Buffer.from(id), Buffer.from(size), body]);
}

function webm(duration: r<Uint8Array>, scale?: readonly number[]): Buffer {
  const view = duration as wr.unsafe<typeof duration>;
  const info = Buffer.concat([
    ...(scale === undefined
      ? []
      : [ebml([0x2a, 0xd7, 0xb1], [0x80 | scale.length], Buffer.from(scale))]),
    ebml([0x44, 0x89], [0x80 | view.byteLength], Buffer.from(view)),
  ]);
  return Buffer.concat([
    ebml(
      [0x1a, 0x45, 0xdf, 0xa3],
      [0x87],
      ebml([0x42, 0x82], [0x84], Buffer.from("webm")),
    ),
    // The segment's size is unknown, as a live recorder writes it.
    ebml(
      [0x18, 0x53, 0x80, 0x67],
      [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff],
    ),
    ebml([0x15, 0x49, 0xa9, 0x66], [0x80 | info.byteLength], info),
    ebml([0x1f, 0x43, 0xb6, 0x75], [0x84], Buffer.alloc(4)),
  ]);
}

function float(bytes: 4 | 8, value: number): Buffer {
  const data = Buffer.alloc(bytes);
  if (bytes === 4) data.writeFloatBE(value);
  else data.writeDoubleBE(value);
  return data;
}

describe("audio durations", () => {
  test("each container's own play time is read", () => {
    expect(audioSeconds("audio/wav", toneWav(2.5))).toBe(2.5);
    // Opus counts 48 kHz samples after a 312-sample pre-skip.
    expect(audioSeconds("audio/ogg", ogg(OPUS_HEAD, 144_312n))).toBe(3);
    expect(audioSeconds("audio/ogg", ogg(VORBIS_HEAD, 88_200n))).toBe(2);
    expect(audioSeconds("audio/mp4", mp4(mvhd(0, 1000, 4500)))).toBe(4.5);
    expect(audioSeconds("audio/mp4", mp4(mvhd(1, 600, 1800)))).toBe(3);
    // MPEG-1 layer III, 128 kbit/s at 44.1 kHz: 417-byte frames of 1,152 samples.
    expect(
      audioSeconds("audio/mpeg", mp3([0xff, 0xfb, 0x90, 0x00], 417, 10)),
    ).toBeCloseTo((10 * 1152) / 44_100, 9);
    // MPEG-2 layer III, 64 kbit/s at 22.05 kHz: 208-byte frames of 576 samples.
    expect(
      audioSeconds("audio/mpeg", mp3([0xff, 0xf3, 0x80, 0x00], 208, 25)),
    ).toBeCloseTo((25 * 576) / 22_050, 9);
    expect(
      audioSeconds("audio/webm", webm(float(4, 2500), [0x0f, 0x42, 0x40])),
    ).toBe(2.5);
    // Without a TimecodeScale the default is a millisecond per tick.
    expect(audioSeconds("audio/webm", webm(float(8, 1250)))).toBe(1.25);
  });

  test("a container that does not state its length, or states nothing playable, has no duration", () => {
    const wav = Buffer.from(toneWav(1));
    for (const [mediaType, bytes] of [
      ["audio/wav", wav.subarray(0, 36)],
      [
        "audio/wav",
        Buffer.concat([wav.subarray(0, 28), u32le(0), wav.subarray(32)]),
      ],
      ["audio/ogg", ogg(Buffer.from("NotAHead00000000"), 48_000n)],
      ["audio/ogg", oggPage(0n, OPUS_HEAD)],
      ["audio/mp4", box("moov", box("free"))],
      ["audio/mp4", mp4(mvhd(0, 0, 4500))],
      // A box claiming more bytes than the file holds.
      ["audio/mp4", Buffer.from([0, 0, 1, 0, 0x6d, 0x6f, 0x6f, 0x76])],
      ["audio/mpeg", Buffer.alloc(2048)],
      ["audio/webm", webm(Buffer.alloc(2))],
      ["audio/webm", Buffer.from("not a webm file")],
      ["audio/mp4", mp4(mvhd(0, 1000, 0))],
    ] as const)
      expect(audioSeconds(mediaType, bytes)).toBeUndefined();
  });
});
