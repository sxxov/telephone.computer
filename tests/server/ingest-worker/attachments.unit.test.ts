import { MAX_FRAME_BYTES } from "@common/contracts/limits";
import type {
  AttachmentBegin,
  SourceMessageEvent,
  WorkerFrame,
} from "@common/contracts/ws/job-stream";
import { createLogger } from "@server/common/platform/logger";
import { WINDOW_BUFFER_BYTES } from "@server/ingest-worker/limits";
import { attachmentMaxBytes } from "@server/ingest-worker/pipeline/media";
import { createJobSession } from "@server/ingest-worker/session";
import { createWindowAdmission } from "@server/ingest-worker/validate-window";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash, randomBytes } from "node:crypto";
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { makeTempDir } from "../../support/tmp";
import {
  syntheticEvents,
  windowBegin,
  windowDescriptor,
} from "../../support/worker-device";

const invalidFrame = { kind: "rejected", code: "invalid_frame" } as const;
const invalidWindow = { kind: "rejected", code: "invalid_window" } as const;
const ok = { kind: "ok" } as const;
const EVENTS_BYTES = 100;

let scratchDir = "";
beforeEach(async () => {
  scratchDir = await makeTempDir("telephone-computer-attachments-");
});
afterEach(() => {
  rmSync(scratchDir, { recursive: true, force: true });
});

/** Three messages: text, a voice note (event-2) and a captioned photo (event-3). */
function mediaEvents(): SourceMessageEvent[] {
  return syntheticEvents(3).map((event) =>
    event.sequence === 1
      ? event
      : { ...event, mediaHandle: `media-${event.sequence}` },
  );
}

/** A window whose events all arrived, ready for attachments. */
function admitted(bufferBytes = WINDOW_BUFFER_BYTES, attach = true) {
  const events = mediaEvents();
  const window = windowDescriptor(events);
  const admission = createWindowAdmission(
    window,
    bufferBytes,
    attach ? { scratchDir, maxBytes: attachmentMaxBytes } : undefined,
  );
  expect(admission.begin(windowBegin(window))).toEqual(ok);
  expect(admission.events(events, EVENTS_BYTES).kind).toBe("ok");
  return admission;
}

function beginOf(
  eventId: string,
  bytes: r<Uint8Array>,
  mime = "audio/wav",
): AttachmentBegin {
  return {
    kind: "attachment_begin",
    eventId,
    mime,
    bytes: bytes.byteLength,
    digest: createHash("sha256")
      .update(bytes as wr.unsafe<typeof bytes>)
      .digest("hex"),
  };
}

function chunks(bytes: r<Uint8Array>): Uint8Array[] {
  const view = bytes as wr.unsafe<typeof bytes>;
  const parts: Uint8Array[] = [];
  for (let offset = 0; offset < view.byteLength; offset += MAX_FRAME_BYTES)
    parts.push(view.subarray(offset, offset + MAX_FRAME_BYTES));
  return parts;
}

describe("kept attachments", () => {
  test("an attachment streamed in chunks is written to scratch whole, counted in the buffer and deleted on clear", () => {
    const admission = admitted();
    const voice = randomBytes(MAX_FRAME_BYTES * 2 + 17);
    expect(admission.attachmentBegin(beginOf("event-2", voice))).toEqual({
      kind: "kept",
    });
    const parts = chunks(voice);
    expect(parts).toHaveLength(3);
    for (const part of parts)
      expect(admission.attachmentChunk(part)).toEqual(ok);
    expect(admission.attachmentEnd()).toEqual(ok);
    const ended = admission.end();
    if (ended.kind !== "admitted") throw new Error("Window not admitted");
    expect(ended.window.bytes).toBe(EVENTS_BYTES + voice.byteLength);
    const stored = ended.window.attachments?.get("event-2");
    expect(stored).toMatchObject({ mime: "audio/wav", bytes: voice.length });
    expect(readFileSync(stored!.path).equals(voice)).toBe(true);
    expect(stored!.path.startsWith(scratchDir)).toBe(true);
    admission.clear();
    expect(readdirSync(scratchDir)).toEqual([]);
  });

  test("a window without attachments admits no attachment map", () => {
    const ended = admitted().end();
    expect(ended.kind === "admitted" && ended.window.attachments).toBe(
      undefined,
    );
  });
});

describe("frame validation", () => {
  const voice = randomBytes(64);

  test("attachments come after the window's last events, one at a time, each naming one of its media events once", () => {
    const events = mediaEvents();
    const window = windowDescriptor(events);
    const early = createWindowAdmission(window, WINDOW_BUFFER_BYTES, {
      scratchDir,
      maxBytes: attachmentMaxBytes,
    });
    expect(early.attachmentBegin(beginOf("event-2", voice))).toEqual(
      invalidFrame,
    );
    early.begin(windowBegin(window));
    early.events(events.slice(0, 2), EVENTS_BYTES);
    expect(early.attachmentBegin(beginOf("event-2", voice))).toEqual(
      invalidFrame,
    );
    // event-1 has no media; event-9 is not in the window.
    for (const eventId of ["event-1", "event-9"])
      expect(admitted().attachmentBegin(beginOf(eventId, voice))).toEqual(
        invalidWindow,
      );
    const admission = admitted();
    expect(admission.attachmentBegin(beginOf("event-2", voice)).kind).toBe(
      "kept",
    );
    expect(admission.attachmentBegin(beginOf("event-3", voice))).toEqual(
      invalidFrame,
    );
    expect(admission.end()).toEqual(invalidFrame);
    expect(admission.attachmentChunk(voice)).toEqual(ok);
    expect(admission.attachmentEnd()).toEqual(ok);
    expect(admission.attachmentBegin(beginOf("event-2", voice))).toEqual(
      invalidWindow,
    );
  });

  test("a chunk outside an attachment, empty, over MAX_FRAME_BYTES or past the declared size is invalid_frame", () => {
    expect(admitted().attachmentChunk(voice)).toEqual(invalidFrame);
    expect(admitted().attachmentEnd()).toEqual(invalidFrame);
    const big = randomBytes(MAX_FRAME_BYTES + 1);
    for (const [declared, chunk] of [
      [voice, new Uint8Array(0)],
      [randomBytes(MAX_FRAME_BYTES * 2), big],
      [voice, randomBytes(65)],
    ] as const) {
      const admission = admitted();
      admission.attachmentBegin(beginOf("event-2", declared));
      expect(admission.attachmentChunk(chunk)).toEqual(invalidFrame);
    }
  });

  test("the digest check: bytes that differ from the declared digest, or fewer than declared, reject the window and leave no file", () => {
    const changed = Buffer.from(voice);
    changed[0] = changed[0]! ^ 0xff;
    for (const sent of [changed, voice.subarray(1)]) {
      const admission = admitted();
      admission.attachmentBegin(beginOf("event-2", voice));
      expect(admission.attachmentChunk(sent)).toEqual(ok);
      expect(admission.attachmentEnd()).toEqual(invalidWindow);
      expect(readdirSync(scratchDir)).toEqual([]);
    }
  });
});

describe("size caps", () => {
  test("a type with no model, or more than its model takes, is skipped without writing a byte", () => {
    const admission = admitted();
    const clip = randomBytes(1024);
    expect(
      admission.attachmentBegin(beginOf("event-2", clip, "video/mp4")),
    ).toEqual({ kind: "skipped" });
    // A skipped attachment's chunks are dropped and it may end early.
    expect(admission.attachmentChunk(clip.subarray(0, 512))).toEqual(ok);
    expect(admission.attachmentEnd()).toEqual(ok);
    expect(
      admission.attachmentBegin({
        ...beginOf("event-3", clip, "image/png"),
        bytes: 12 * 1024 * 1024 + 1,
      }),
    ).toEqual({ kind: "skipped" });
    expect(admission.attachmentEnd()).toEqual(ok);
    const ended = admission.end();
    expect(ended.kind === "admitted" && ended.window).toMatchObject({
      bytes: EVENTS_BYTES,
    });
    expect(readdirSync(scratchDir)).toEqual([]);
  });

  test("attachments share the window buffer: one that does not fit what is left is skipped whole, never truncated", () => {
    const admission = admitted(EVENTS_BYTES + 3000);
    const first = randomBytes(2000);
    expect(admission.attachmentBegin(beginOf("event-2", first)).kind).toBe(
      "kept",
    );
    admission.attachmentChunk(first);
    admission.attachmentEnd();
    const second = randomBytes(1001);
    expect(admission.attachmentBegin(beginOf("event-3", second))).toEqual({
      kind: "skipped",
    });
    expect(admission.attachmentChunk(second)).toEqual(ok);
    expect(admission.attachmentEnd()).toEqual(ok);
    const ended = admission.end();
    if (ended.kind !== "admitted") throw new Error("Window not admitted");
    expect([...(ended.window.attachments?.keys() ?? [])]).toEqual(["event-2"]);
    expect(ended.window.bytes).toBe(EVENTS_BYTES + 2000);
    expect(readdirSync(scratchDir)).toHaveLength(1);
  });

  test("a job without a scratch policy keeps no attachment", () => {
    const admission = admitted(WINDOW_BUFFER_BYTES, false);
    expect(
      admission.attachmentBegin(beginOf("event-2", randomBytes(32))),
    ).toEqual({ kind: "skipped" });
  });
});

describe("job session", () => {
  test("binary frames feed the open attachment and the device hears which attachments are skipped", async () => {
    const sent: WorkerFrame[] = [];
    const session = createJobSession(
      WINDOW_BUFFER_BYTES,
      (frame) => sent.push(frame as WorkerFrame),
      createLogger({ service: "test", strict: true, sink: () => undefined }),
      { scratchDir, maxBytes: attachmentMaxBytes },
    );
    const events = mediaEvents();
    const window = windowDescriptor(events);
    const result = session.expect(window, false);
    const audio = randomBytes(MAX_FRAME_BYTES + 1);
    session.receive(JSON.stringify(windowBegin(window)));
    session.receive(
      JSON.stringify({ kind: "events", sourceMessageEvents: events }),
    );
    session.receive(JSON.stringify(beginOf("event-2", audio, "audio/ogg")));
    for (const part of chunks(audio)) session.receive(part);
    session.receive(JSON.stringify({ kind: "attachment_end" }));
    session.receive(JSON.stringify(beginOf("event-3", audio, "text/plain")));
    session.receive(JSON.stringify({ kind: "attachment_end" }));
    session.receive(JSON.stringify({ kind: "window_end" }));
    const admittedWindow = await result;
    if (admittedWindow.kind !== "admitted") throw new Error("Not admitted");
    expect([...(admittedWindow.window.attachments?.keys() ?? [])]).toEqual([
      "event-2",
    ]);
    expect(sent).toEqual([
      { kind: "ack", throughSeq: 3 },
      { kind: "attachment_skipped", eventId: "event-3" },
    ]);
    // A stray chunk after the window settled leaves the file its pipeline reads.
    session.receive(new Uint8Array([1]));
    expect(readdirSync(scratchDir)).toHaveLength(1);
    session.clear();
    expect(readdirSync(scratchDir)).toEqual([]);
  });

  test("a binary frame with no attachment open rejects the window as invalid_frame", async () => {
    const session = createJobSession(
      WINDOW_BUFFER_BYTES,
      () => undefined,
      createLogger({ service: "test", strict: true, sink: () => undefined }),
      { scratchDir, maxBytes: attachmentMaxBytes },
    );
    session.receive(new Uint8Array([1, 2, 3]));
    expect(
      await session.expect(windowDescriptor(mediaEvents()), false),
    ).toEqual(invalidFrame);
  });
});
