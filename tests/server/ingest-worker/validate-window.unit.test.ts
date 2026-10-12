import { MAX_FRAME_BYTES } from "@common/contracts/limits";
import type { SourceMessageEvent } from "@common/contracts/ws/job-stream";
import {
  createWindowAdmission,
  decodeDeviceFrame,
} from "@server/ingest-worker/validate-window";
import { WINDOW_BUFFER_BYTES } from "@server/ingest-worker/limits";
import { describe, expect, test } from "bun:test";
import {
  SYNTHETIC_CHAT,
  syntheticEvents,
  windowBegin,
  windowDescriptor,
} from "../../support/worker-device";

const invalidWindow = { kind: "rejected", code: "invalid_window" } as const;
const invalidFrame = { kind: "rejected", code: "invalid_frame" } as const;

function admit(
  events: readonly SourceMessageEvent[],
  declared = events,
  bufferBytes = WINDOW_BUFFER_BYTES,
) {
  const window = windowDescriptor(declared);
  const admission = createWindowAdmission(window, bufferBytes);
  expect(admission.begin(windowBegin(window))).toEqual({ kind: "ok" });
  return { admission, window };
}

/** Feeds the events in one frame and ends the window. */
function run(events: readonly SourceMessageEvent[], declared = events) {
  const { admission } = admit(events, declared);
  const fed = admission.events(events, 100);
  return fed.kind === "rejected" ? fed : admission.end();
}

describe("frame bounds", () => {
  test("a frame over MAX_FRAME_BYTES, binary data, bad JSON or an unknown shape is invalid_frame", () => {
    expect(decodeDeviceFrame(JSON.stringify({ kind: "window_end" }))).toEqual({
      kind: "frame",
      frame: { kind: "window_end" },
      bytes: 21,
    });
    const padded = JSON.stringify({
      kind: "window_end",
      pad: "x".repeat(MAX_FRAME_BYTES),
    });
    for (const message of [
      padded,
      new TextEncoder().encode('{"kind":"window_end"}'),
      "{",
      JSON.stringify({ kind: "window_end", extra: 1 }),
      JSON.stringify({ kind: "unknown" }),
    ])
      expect(decodeDeviceFrame(message)).toEqual(invalidFrame);
    // The bound is on UTF-8 bytes, not characters.
    const event = { ...syntheticEvents(1)[0]!, text: "\u00e9".repeat(100) };
    const frame = JSON.stringify({
      kind: "events",
      sourceMessageEvents: [event],
    });
    const bytes = Buffer.byteLength(frame);
    expect(bytes).toBe(frame.length + 100);
    expect(decodeDeviceFrame(frame, bytes).kind).toBe("frame");
    expect(decodeDeviceFrame(frame, bytes - 1)).toEqual(invalidFrame);
  });
});

describe("window admission", () => {
  test("a window whose events, count and digest match its descriptor is admitted", () => {
    const events = syntheticEvents(250);
    const { admission } = admit(events);
    expect(admission.events(events.slice(0, 100), 1000)).toEqual({
      kind: "ok",
      throughSeq: 100,
    });
    expect(admission.events(events.slice(100), 1000)).toEqual({
      kind: "ok",
      throughSeq: 250,
    });
    const ended = admission.end();
    expect(ended.kind).toBe("admitted");
    if (ended.kind === "admitted") {
      expect(ended.window.events).toHaveLength(250);
      expect(ended.window.bytes).toBe(2000);
    }
  });

  test("window_begin must repeat the job's descriptor exactly and name each participant once", () => {
    const events = syntheticEvents(3);
    const window = windowDescriptor(events);
    for (const change of [
      { chatKey: "f".repeat(64) },
      { fromSeq: 2 },
      { throughSeq: 4 },
      { messageCount: 2 },
      { digest: "0".repeat(64) },
    ]) {
      const admission = createWindowAdmission(window, WINDOW_BUFFER_BYTES);
      expect(admission.begin({ ...windowBegin(window), ...change })).toEqual(
        invalidWindow,
      );
    }
    const admission = createWindowAdmission(window, WINDOW_BUFFER_BYTES);
    const begin = windowBegin(window);
    expect(
      admission.begin({
        ...begin,
        participants: [...begin.participants, begin.participants[0]!],
      }),
    ).toEqual(invalidWindow);
  });

  test("frames out of order are invalid_frame", () => {
    const events = syntheticEvents(2);
    const window = windowDescriptor(events);
    const admission = createWindowAdmission(window, WINDOW_BUFFER_BYTES);
    expect(admission.events(events, 10)).toEqual(invalidFrame);
    expect(admission.end()).toEqual(invalidFrame);
    expect(admission.begin(windowBegin(window))).toEqual({ kind: "ok" });
    expect(admission.begin(windowBegin(window))).toEqual(invalidFrame);
    expect(admission.events(events, 10).kind).toBe("ok");
    expect(admission.end().kind).toBe("admitted");
    expect(admission.events(events, 10)).toEqual(invalidFrame);
    expect(admission.end()).toEqual(invalidFrame);
  });

  test("every event must be in the job's chat, and so must a reply target", () => {
    const other = { ...SYNTHETIC_CHAT, conversationId: "other-conversation" };
    const foreign = syntheticEvents(1, 2, other)[0]!;
    const events = syntheticEvents(2);
    expect(run([events[0]!, foreign], events)).toEqual(invalidWindow);
    const reply: SourceMessageEvent = {
      ...events[1]!,
      kind: "message",
      replyTo: { chat: other, messageId: "m" },
    } as SourceMessageEvent;
    expect(run([events[0]!, reply], [events[0]!, reply])).toEqual(
      invalidWindow,
    );
    // A realm makes a different chat key even with the same conversation.
    const realm = syntheticEvents(1, 2, {
      ...SYNTHETIC_CHAT,
      realmId: "realm",
    })[0]!;
    expect(run([events[0]!, realm], [events[0]!, realm])).toEqual(
      invalidWindow,
    );
  });

  test("sequences strictly increase within fromSeq..throughSeq", () => {
    const events = syntheticEvents(3);
    const reordered = [events[0]!, events[2]!, events[1]!];
    expect(run(reordered, reordered)).toEqual(invalidWindow);
    const repeated = [events[0]!, { ...events[1]!, sequence: 1 }, events[2]!];
    expect(run(repeated, repeated)).toEqual(invalidWindow);
    const { admission } = admit(events);
    expect(admission.events([{ ...events[0]!, sequence: 4 }], 10)).toEqual(
      invalidWindow,
    );
    const late = admit(events);
    expect(late.admission.events(events.slice(0, 2), 10).kind).toBe("ok");
    expect(late.admission.events([events[1]!], 10)).toEqual(invalidWindow);
  });

  test("an event below fromSeq is rejected", () => {
    const events = syntheticEvents(2, 5);
    const window = windowDescriptor(events, 5);
    const admission = createWindowAdmission(window, WINDOW_BUFFER_BYTES);
    expect(admission.begin(windowBegin(window))).toEqual({ kind: "ok" });
    expect(admission.events(syntheticEvents(1, 4), 10)).toEqual(invalidWindow);
  });

  test("duplicate [kind, eventId] or a repeated part revision is rejected", () => {
    const events = syntheticEvents(2);
    const sameEvent = [
      events[0]!,
      { ...events[1]!, eventId: events[0]!.eventId },
    ];
    expect(run(sameEvent, sameEvent)).toEqual(invalidWindow);
    const samePart = [events[0]!, { ...events[1]!, source: events[0]!.source }];
    expect(run(samePart, samePart)).toEqual(invalidWindow);
    // An edit of the same part with a revision is a different part revision.
    const edit: SourceMessageEvent = {
      kind: "edit",
      sequence: 2,
      eventId: "edit-1",
      observedAt: null,
      source: { ...events[0]!.source, revisionId: "r2" },
    };
    expect(run([events[0]!, edit]).kind).toBe("admitted");
  });

  test("the count and the digest must match what window_begin declared", () => {
    const events = syntheticEvents(3);
    expect(run(events.slice(0, 2), events)).toEqual(invalidWindow);
    const { admission } = admit(events.slice(0, 2));
    expect(admission.events(events, 10)).toEqual(invalidWindow);
    const edited = events.map((event) => ({
      ...event,
      eventId: `${event.eventId}x`,
    }));
    expect(run(edited, events)).toEqual(invalidWindow);
  });

  test("a window past the buffer bound ends with window_too_large; it is never truncated", () => {
    const events = syntheticEvents(3);
    const { admission } = admit(events, events, 250);
    expect(admission.events(events.slice(0, 1), 200).kind).toBe("ok");
    expect(admission.events(events.slice(1, 2), 51)).toEqual({
      kind: "rejected",
      code: "window_too_large",
    });
  });

  test("clear drops the buffered events and accepts nothing after", () => {
    const events = syntheticEvents(2);
    const { admission } = admit(events);
    expect(admission.events(events, 10).kind).toBe("ok");
    admission.clear();
    expect(admission.events(events, 10)).toEqual(invalidFrame);
    expect(admission.end()).toEqual(invalidFrame);
  });
});
