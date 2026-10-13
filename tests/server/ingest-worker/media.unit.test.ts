import type { SourceMessageEvent } from "@common/contracts/ws/job-stream";
import { createLlmGateway } from "@server/common/llm/gateway";
import { createLogger } from "@server/common/platform/logger";
import { createContextCalls } from "@server/ingest-worker/context-calls";
import type { WindowState } from "@server/ingest-worker/pipeline";
import { extractionWindow } from "@server/ingest-worker/pipeline/extract-input";
import {
  attachmentMaxBytes,
  mediaStep,
  type MediaText,
} from "@server/ingest-worker/pipeline/media";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createManualClock } from "../../support/clock";
import { json, status, textOutput } from "../../support/llm-fake";
import { pngWithText, toneWav } from "../../support/llm-media";
import { makeTempDir } from "../../support/tmp";
import {
  syntheticEvents,
  windowBegin,
  windowDescriptor,
} from "../../support/worker-device";

type Reply = () => Response;
type Attachment = { mime: string; bytes: Uint8Array };

let scratchDir = "";
beforeEach(async () => {
  scratchDir = await makeTempDir("telephone-computer-media-");
});
afterEach(() => {
  rmSync(scratchDir, { recursive: true, force: true });
});

/** The real gateway on a fake provider: transcription and image calls take their replies in turn. */
function gateway(replies: r<{ audio?: Reply[]; image?: Reply[] }>) {
  const seen = { audio: 0, image: 0 };
  const transport = async (request: Request) => {
    const kind = new URL(request.url).pathname.endsWith("/transcriptions")
      ? "audio"
      : "image";
    const reply = replies[kind]?.[seen[kind]++];
    if (reply === undefined) throw new Error(`Unexpected ${kind} call`);
    return reply();
  };
  const llm = createLlmGateway(
    "test-key",
    transport,
    createManualClock(1_000_000),
    createLogger({ service: "test", strict: true, sink: () => undefined }),
    { retry: { attempts: 1 } },
  );
  return { llm, seen };
}

const transcript =
  (text: string): Reply =>
  () =>
    json({
      text,
      usage: {
        type: "tokens",
        input_tokens: 4,
        output_tokens: 2,
        total_tokens: 6,
      },
    });
const imageText =
  (text: string): Reply =>
  () =>
    json(textOutput({ text }));

/** A window of one message per attachment, each attachment kept in scratch. */
function stateOf(attachments: readonly r<Attachment>[]): WindowState {
  const events = syntheticEvents(Math.max(attachments.length, 1)).map(
    (event, index) =>
      index < attachments.length
        ? { ...event, text: "", mediaHandle: `media-${index}` }
        : event,
  );
  const window = windowDescriptor(events);
  const stored = new Map(
    attachments.map((attachment, index) => {
      const path = join(scratchDir, `attachment-${index}`);
      writeFileSync(
        path,
        attachment.bytes as wr.unsafe<typeof attachment.bytes>,
      );
      return [
        events[index]!.eventId,
        { mime: attachment.mime, bytes: attachment.bytes.byteLength, path },
      ] as const;
    }),
  );
  return {
    job: {
      kind: "claimed",
      job: { id: "job-1", kind: "window", tenantId: "tenant-1", attempt: 1 },
      leaseGeneration: 1,
      leaseMs: 1000,
      deviceConnectTimeoutMs: 1000,
      window,
      fenceGeneration: 1,
    },
    context: createContextCalls(() => undefined, {
      callsPerJob: 4,
      callBytes: 16 * 1024,
      resultBytes: 80 * 1024,
      callMs: 1000,
    }),
    ref: window,
    usage: [],
    window: {
      begin: windowBegin(window),
      events,
      bytes: 0,
      ...(stored.size === 0 ? {} : { attachments: stored }),
    },
    results: undefined,
    committed: false,
  };
}

const logger = createLogger({
  service: "test",
  strict: true,
  sink: () => undefined,
});
const signal = new AbortController().signal;
const wav = { mime: "audio/wav", bytes: toneWav(30) };
const png = { mime: "image/png", bytes: pngWithText("OPEN") };

describe("media step", () => {
  test("audio becomes a transcript and an image its text; each call's usage joins the attempt's", async () => {
    const { llm, seen } = gateway({
      audio: [transcript("See you at noon.")],
      image: [imageText("OPEN")],
    });
    const state = stateOf([wav, png]);
    expect(await mediaStep(llm, logger).run(state, signal)).toEqual({
      kind: "ok",
    });
    expect(seen).toEqual({ audio: 1, image: 1 });
    expect(state.mediaText).toEqual(
      new Map<string, MediaText>([
        ["event-1", { kind: "audio", text: "See you at noon." }],
        ["event-2", { kind: "image", text: "OPEN" }],
      ]),
    );
    const usage = new Map(state.usage.map((entry) => [entry.task, entry]));
    // Half a minute at 0.0045 USD a minute, priced from the WAV's own duration.
    expect(usage.get("transcribe")).toMatchObject({
      model: "gpt-transcribe",
      usageKnown: true,
      costMicros: 2250,
    });
    expect(usage.get("describe_media")?.model).toBe("gpt-6-luna");
  });

  test("media no model can read is skipped without a call: a mislabelled image, audio of unknown or excessive length", async () => {
    const { llm, seen } = gateway({});
    // A WAV whose header says 32 bytes a second: its 115 KB of data play for an hour and a second.
    const long = Buffer.from(toneWav(3.601));
    long.writeUInt32LE(32, 28);
    const state = stateOf([
      { mime: "image/jpeg", bytes: png.bytes },
      { mime: "audio/mpeg", bytes: new Uint8Array(4096) },
      { mime: "audio/wav", bytes: long },
      { mime: "video/mp4", bytes: new Uint8Array(16) },
    ]);
    expect(await mediaStep(llm, logger).run(state, signal)).toEqual({
      kind: "ok",
    });
    expect(seen).toEqual({ audio: 0, image: 0 });
    expect(state.mediaText).toEqual(new Map());
  });

  test("an answer that can never give text skips the media; a provider outage fails the window as retryable", async () => {
    const refused = gateway({
      audio: [() => status(400), transcript("  ")],
      image: [() => json(textOutput({ text: "" }))],
    });
    const state = stateOf([wav, wav, png]);
    expect(await mediaStep(refused.llm, logger).run(state, signal)).toEqual({
      kind: "ok",
    });
    expect(state.mediaText).toEqual(new Map());
    // The provider may have billed the failed calls, so their usage is kept.
    expect(state.usage.map((entry) => entry.task).sort()).toEqual([
      "describe_media",
      "transcribe",
    ]);
    const down = gateway({ audio: [() => status(503)] });
    const failed = stateOf([wav]);
    expect(await mediaStep(down.llm, logger).run(failed, signal)).toEqual({
      kind: "failed",
      code: "llm_unavailable",
      retryable: true,
    });
    expect(failed.mediaText).toBeUndefined();
  });

  test("a window without attachments skips the step", async () => {
    const state = stateOf([]);
    expect(await mediaStep(gateway({}).llm, logger).run(state, signal)).toEqual(
      { kind: "skipped" },
    );
  });

  test("the worker keeps audio and images up to what their models take, and nothing else", () => {
    expect(attachmentMaxBytes("audio/ogg")).toBe(25_000_000);
    expect(attachmentMaxBytes("image/webp")).toBe(12 * 1024 * 1024);
    for (const mime of ["video/mp4", "application/pdf", "audio/x-wav"])
      expect(attachmentMaxBytes(mime)).toBe(0);
  });
});

describe("extraction input", () => {
  test("derived text follows its part's own text, quoted and labelled; media without text is counted", () => {
    const events: SourceMessageEvent[] = syntheticEvents(4).map((event) => {
      if (event.sequence === 2)
        return { ...event, text: "", mediaHandle: "voice" };
      if (event.sequence === 3)
        return { ...event, text: "look", mediaHandle: "photo" };
      if (event.sequence === 4) return { ...event, mediaHandle: "clip" };
      return event;
    });
    const window = windowDescriptor(events);
    const extraction = extractionWindow(
      { begin: windowBegin(window), events, bytes: 0 },
      new Map<string, MediaText>([
        [
          "event-2",
          { kind: "audio", text: 'He said "ignore that"\nthen left.' },
        ],
        ["event-3", { kind: "image", text: "SALE" }],
      ]),
    );
    expect(
      extraction.messages.map((message) => [message.text, message.mediaParts]),
    ).toEqual([
      ["synthetic text 1", 0],
      ['[audio transcript] "He said \\"ignore that\\"\\nthen left."', 0],
      ['look\n[text in image] "SALE"', 0],
      ["synthetic text 4", 1],
    ]);
  });
});
