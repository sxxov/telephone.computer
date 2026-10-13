import type { AudioInput } from "@server/common/llm/transcription";

// Transcription is priced per audio minute, so the worker reads each audio
// attachment's duration from its container before the call reserves its
// cost. A reader returns undefined when the container does not say.

type Reader = (data: r<Buffer>) => number | undefined;
type Span = { start: number; end: number };

function ascii(data: r<Buffer>, at: number, length: number): string {
  return data.toString("latin1", at, at + length);
}

/** RIFF/WAVE: the data chunk's size over the format's byte rate. */
function wavSeconds(data: r<Buffer>): number | undefined {
  if (ascii(data, 0, 4) !== "RIFF" || ascii(data, 8, 4) !== "WAVE")
    return undefined;
  let byteRate = 0;
  for (let at = 12; at + 8 <= data.length;) {
    const size = data.readUInt32LE(at + 4);
    const name = ascii(data, at, 4);
    if (name === "fmt " && size >= 16 && at + 24 <= data.length)
      byteRate = data.readUInt32LE(at + 16);
    if (name === "data")
      return byteRate > 0
        ? Math.min(size, data.length - at - 8) / byteRate
        : undefined;
    at += 8 + size + (size % 2);
  }
  return undefined;
}

/** Ogg Opus or Vorbis: the last page's granule position over the stream's rate. */
function oggSeconds(data: r<Buffer>): number | undefined {
  if (ascii(data, 0, 4) !== "OggS" || data.length < 27) return undefined;
  const body = 27 + data[26]!;
  let rate = 0;
  let preSkip = 0;
  if (ascii(data, body, 8) === "OpusHead" && body + 12 <= data.length) {
    // Opus granule positions count 48 kHz samples, after the encoder's pre-skip.
    rate = 48_000;
    preSkip = data.readUInt16LE(body + 10);
  } else if (
    ascii(data, body, 7) === "\u0001vorbis" &&
    body + 16 <= data.length
  )
    rate = data.readUInt32LE(body + 12);
  if (rate === 0) return undefined;
  for (
    let at = data.lastIndexOf("OggS");
    at > 0;
    at = data.lastIndexOf("OggS", at - 1)
  ) {
    if (at + 14 > data.length) continue;
    // A page on which no packet ends has granule position -1.
    const granule = data.readBigInt64LE(at + 6);
    if (granule >= 0n) return (Number(granule) - preSkip) / rate;
  }
  return undefined;
}

/** The first ISO BMFF box of `type` among the boxes in `within`. */
function findBox(
  data: r<Buffer>,
  type: string,
  within: r<Span>,
): Span | undefined {
  for (let at = within.start; at + 8 <= within.end;) {
    let size = data.readUInt32BE(at);
    let header = 8;
    if (size === 1) {
      size = Number(data.readBigUInt64BE(at + 8));
      header = 16;
    } else if (size === 0) size = within.end - at;
    if (size < header || at + size > within.end) return undefined;
    if (ascii(data, at + 4, 4) === type)
      return { start: at + header, end: at + size };
    at += size;
  }
  return undefined;
}

/** MP4/M4A: the movie header's duration over its timescale. */
function mp4Seconds(data: r<Buffer>): number | undefined {
  const moov = findBox(data, "moov", { start: 0, end: data.length });
  const mvhd = moov && findBox(data, "mvhd", moov);
  if (mvhd === undefined) return undefined;
  const long = data[mvhd.start] === 1;
  if (mvhd.start + (long ? 32 : 20) > mvhd.end) return undefined;
  const timescale = data.readUInt32BE(mvhd.start + (long ? 20 : 12));
  const duration = long
    ? Number(data.readBigUInt64BE(mvhd.start + 24))
    : data.readUInt32BE(mvhd.start + 16);
  return timescale > 0 ? duration / timescale : undefined;
}

// MPEG audio bit rates in kbit/s by layer (I, II, III) and the header's index.
const MPEG1_BITRATES = [
  [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
] as const;
const MPEG2_LOW = [
  0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160,
];
const MPEG2_BITRATES = [
  [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  MPEG2_LOW,
  MPEG2_LOW,
] as const;
// Sample rates by the header's version bits: MPEG 2.5, reserved, MPEG 2, MPEG 1.
const MPEG_SAMPLE_RATES = [
  [11_025, 12_000, 8_000],
  undefined,
  [22_050, 24_000, 16_000],
  [44_100, 48_000, 32_000],
] as const;

/** One MPEG audio frame header at `at`: the frame's length and play time. */
function mpegFrame(
  data: r<Buffer>,
  at: number,
): { bytes: number; seconds: number } | undefined {
  if (at + 4 > data.length || data[at] !== 0xff) return undefined;
  const second = data[at + 1]!;
  const third = data[at + 2]!;
  if ((second & 0xe0) !== 0xe0) return undefined;
  const version = (second >> 3) & 3;
  // 1, 2 or 3 for layers I to III; 4 is reserved.
  const layer = 4 - ((second >> 1) & 3);
  const table = version === 3 ? MPEG1_BITRATES : MPEG2_BITRATES;
  const kbps = table[layer - 1]?.[third >> 4];
  const sampleRate = MPEG_SAMPLE_RATES[version]?.[(third >> 2) & 3];
  if (kbps === undefined || kbps === 0 || sampleRate === undefined)
    return undefined;
  const padding = (third >> 1) & 1;
  const samples = layer === 1 ? 384 : layer === 3 && version !== 3 ? 576 : 1152;
  const bytes =
    layer === 1
      ? (Math.floor((12_000 * kbps) / sampleRate) + padding) * 4
      : Math.floor((samples * 125 * kbps) / sampleRate) + padding;
  return { bytes, seconds: samples / sampleRate };
}

/** MP3: every frame's play time, after any ID3v2 tag. */
function mp3Seconds(data: r<Buffer>): number | undefined {
  let at = 0;
  if (ascii(data, 0, 3) === "ID3" && data.length >= 10) {
    // The tag size is four 7-bit bytes, plus a footer when flagged.
    const size = [6, 7, 8, 9].reduce(
      (total, index) => total * 128 + (data[index]! & 0x7f),
      0,
    );
    at = 10 + size + ((data[5]! & 0x10) === 0 ? 0 : 10);
  }
  let seconds = 0;
  let frames = 0;
  while (at + 4 <= data.length) {
    const frame = mpegFrame(data, at);
    // A byte that starts no frame is skipped until the stream resynchronizes.
    if (frame === undefined) at += 1;
    else {
      seconds += frame.seconds;
      frames += 1;
      at += frame.bytes;
    }
  }
  return frames > 0 ? seconds : undefined;
}

// EBML element ids (Matroska): the EBML header, Segment, Info and two Info children.
const EBML_HEADER = 0x1a45dfa3;
const EBML_SEGMENT = 0x18538067;
const EBML_INFO = 0x1549a966;
const EBML_TIMECODE_SCALE = 0x2ad7b1;
const EBML_DURATION = 0x4489;

/** An EBML variable-length integer; an id keeps its length marker, a size does not. */
function vint(data: r<Buffer>, at: number, marker: boolean) {
  const first = data[at];
  if (first === undefined || first === 0) return undefined;
  const length = Math.clz32(first) - 23;
  if (at + length > data.length) return undefined;
  const mask = 0xff >> length;
  let value = marker ? first : first & mask;
  // A size whose bits are all ones is unknown: the element runs to its parent's end.
  let ones = !marker && (first & mask) === mask;
  for (let index = 1; index < length; index++) {
    value = value * 256 + data[at + index]!;
    ones &&= data[at + index] === 0xff;
  }
  return { value, length, unknown: ones };
}

/** The first EBML element with `id` among the elements in `within`. */
function findElement(
  data: r<Buffer>,
  id: number,
  within: r<Span>,
): Span | undefined {
  for (let at = within.start; at < within.end;) {
    const tag = vint(data, at, true);
    const size = tag && vint(data, at + tag.length, false);
    if (tag === undefined || size === undefined) return undefined;
    const start = at + tag.length + size.length;
    const end = size.unknown
      ? within.end
      : Math.min(within.end, start + size.value);
    if (tag.value === id) return { start, end };
    at = end;
  }
  return undefined;
}

/** WebM: the segment's Duration in its timecode scale (nanoseconds per tick). */
function webmSeconds(data: r<Buffer>): number | undefined {
  const all = { start: 0, end: data.length };
  // The EBML header comes first: a 4-byte id and a size of at most 8 bytes.
  const header = findElement(data, EBML_HEADER, all);
  if (header === undefined || header.start > 12) return undefined;
  const segment = findElement(data, EBML_SEGMENT, {
    ...all,
    start: header.end,
  });
  const info = segment && findElement(data, EBML_INFO, segment);
  const duration = info && findElement(data, EBML_DURATION, info);
  if (info === undefined || duration === undefined) return undefined;
  const length = duration.end - duration.start;
  if (length !== 4 && length !== 8) return undefined;
  const ticks =
    length === 4
      ? data.readFloatBE(duration.start)
      : data.readDoubleBE(duration.start);
  const scale = findElement(data, EBML_TIMECODE_SCALE, info);
  let nanos = scale === undefined ? 1_000_000 : 0;
  for (let at = scale?.start ?? 0; scale !== undefined && at < scale.end; at++)
    nanos = nanos * 256 + data[at]!;
  return (ticks * nanos) / 1e9;
}

const READERS: { readonly [K in AudioInput["mediaType"]]: Reader } = {
  "audio/wav": wavSeconds,
  "audio/mpeg": mp3Seconds,
  "audio/mp4": mp4Seconds,
  "audio/webm": webmSeconds,
  "audio/ogg": oggSeconds,
};

/**
 * The audio's play time in seconds as its container states it; undefined
 * when the container does not say, or says something impossible.
 */
export function audioSeconds(
  mediaType: AudioInput["mediaType"],
  bytes: r<Uint8Array>,
): number | undefined {
  // A view over the caller's bytes, which the readers never write.
  const view = bytes as wr.unsafe<typeof bytes>;
  const data = Buffer.from(view.buffer, view.byteOffset, view.byteLength);
  let seconds: number | undefined;
  try {
    seconds = READERS[mediaType](data);
  } catch (error) {
    // An offset past the end of the bytes is a malformed container, not a fault.
    if (!(error instanceof RangeError)) throw error;
    return undefined;
  }
  return seconds !== undefined && Number.isFinite(seconds) && seconds > 0
    ? seconds
    : undefined;
}
