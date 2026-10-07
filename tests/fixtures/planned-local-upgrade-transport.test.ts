import { expect, test } from "bun:test";
import {
  CorrelatedReplyLedger,
  JsonLineFrameDecoder,
  MAX_LIFECYCLE_FRAME_BYTES,
  encodeJsonLineFrame,
  writeJsonLineFrame,
} from "./planned-local-upgrade-transport.js";

test("decodes UTF-8 split across chunks and multiple frames in one chunk", () => {
  const encoded = encodeJsonLineFrame({ message: "你好 👋" });
  const multibyteByte = encoded.findIndex((byte) => byte >= 0x80);
  const decoder = new JsonLineFrameDecoder();
  const frames: string[] = [];
  decoder.push(encoded.subarray(0, multibyteByte + 1), (frame) =>
    frames.push(frame),
  );
  const second = encodeJsonLineFrame({ sequence: 2 });
  decoder.push(
    new Uint8Array([...encoded.subarray(multibyteByte + 1), ...second]),
    (frame) => frames.push(frame),
  );
  decoder.finish();
  expect(frames).toEqual(['{"message":"你好 👋"}', '{"sequence":2}']);
});

test("accepts an exact 64 KiB JSON body and rejects one byte over", () => {
  const prefix = '{"payload":"';
  const suffix = '"}';
  const body = `${prefix}${"x".repeat(MAX_LIFECYCLE_FRAME_BYTES - prefix.length - suffix.length)}${suffix}`;
  expect(new TextEncoder().encode(body).byteLength).toBe(
    MAX_LIFECYCLE_FRAME_BYTES,
  );
  const decoder = new JsonLineFrameDecoder();
  const frames: string[] = [];
  decoder.push(new TextEncoder().encode(`${body}\n`), (frame) =>
    frames.push(frame),
  );
  decoder.finish();
  expect(frames).toEqual([body]);
  expect(() =>
    encodeJsonLineFrame({
      payload: `${"x".repeat(MAX_LIFECYCLE_FRAME_BYTES)}`,
    }),
  ).toThrow("Lifecycle frame exceeds the byte limit");
  expect(() => {
    const oversized = new JsonLineFrameDecoder();
    oversized.push(new TextEncoder().encode(`${body}x\n`), () => {});
  }).toThrow("Lifecycle frame exceeds the byte limit");
});

test("rejects invalid UTF-8 and a partial final frame", () => {
  const decoder = new JsonLineFrameDecoder();
  expect(() => decoder.push(new Uint8Array([0xc3, 0x0a]), () => {})).toThrow(
    "Lifecycle frame is not valid UTF-8",
  );
  const partial = new JsonLineFrameDecoder();
  partial.push(new TextEncoder().encode('{"kind":"ready"}'), () => {});
  expect(() => partial.finish()).toThrow(
    "Lifecycle stream ended with a partial frame",
  );
});

test("rejects malformed JSON after bounded framing", () => {
  const decoder = new JsonLineFrameDecoder();
  const frames: string[] = [];
  decoder.push(new TextEncoder().encode("{bad}\n"), (frame) =>
    frames.push(frame),
  );
  expect(() => JSON.parse(frames[0] ?? "")).toThrow();
});

test("ledger rejects unknown, mismatched, and duplicate stop replies", async () => {
  const requestId = "1234567890abcdef1234567890abcdef";
  const unknown = new CorrelatedReplyLedger<{
    kind: string;
    requestId: string;
  }>();
  const pending = unknown.register(requestId, "stop");
  unknown.accept({
    kind: "stop",
    requestId: "abcdef1234567890abcdef1234567890",
  });
  await expect(pending).rejects.toThrow(
    "Lifecycle reply request ID is unknown",
  );
  expect(unknown.pendingCount).toBe(0);

  const mismatch = new CorrelatedReplyLedger<{
    kind: string;
    requestId: string;
  }>();
  const mismatched = mismatch.register(requestId, "stop");
  mismatch.accept({ kind: "initialize", requestId });
  await expect(mismatched).rejects.toThrow(
    "Lifecycle reply kind does not match its request",
  );
  expect(mismatch.pendingCount).toBe(0);

  const duplicate = new CorrelatedReplyLedger<{
    kind: string;
    requestId: string;
  }>();
  const stop = duplicate.register(requestId, "stop");
  duplicate.accept({ kind: "stop", requestId });
  await expect(stop).resolves.toMatchObject({ kind: "stop", requestId });
  duplicate.accept({ kind: "stop", requestId });
  expect(duplicate.failed).toBe(true);
  expect(duplicate.pendingCount).toBe(0);
});

test("clears an in-flight command on exit and enforces one pending command", async () => {
  const ledger = new CorrelatedReplyLedger<{
    kind: string;
    requestId: string;
  }>();
  const pending = ledger.register(
    "1234567890abcdef1234567890abcdef",
    "start_old",
  );
  expect(() =>
    ledger.register("abcdef1234567890abcdef1234567890", "stop"),
  ).toThrow("Lifecycle child command is already pending");
  ledger.fail(new Error("Lifecycle child exited"));
  await expect(pending).rejects.toThrow("Lifecycle child exited");
  expect(ledger.pendingCount).toBe(0);
});

test("waits for stream backpressure and flush before resolving a frame write", async () => {
  const pendingWrite: { release: (() => void) | null } = { release: null };
  let completed = false;
  const writer = new WritableStream<Uint8Array>({
    write() {
      return new Promise<void>((resolve: r<() => void>) => {
        pendingWrite.release = resolve;
      });
    },
  }).getWriter();
  const write = writeJsonLineFrame(writer, { kind: "stop" }).then(() => {
    completed = true;
  });
  await Promise.resolve();
  expect(completed).toBe(false);
  pendingWrite.release?.();
  await write;
  expect(completed).toBe(true);
});
