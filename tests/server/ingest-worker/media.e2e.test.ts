import type { SourceMessageEvent } from "@common/contracts/ws/job-stream";
import type { ExtractWindowInput } from "@server/common/memory/extract";
import { createLogger } from "@server/common/platform/logger";
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { pngWithText, toneWav } from "../../support/llm-media";
import { localMachines, startWorkerApi } from "../../support/worker-api";
import {
  scratchEntries,
  syntheticEvents,
  windowBegin,
  windowDescriptor,
} from "../../support/worker-device";
import {
  bootedMachine,
  connectToJob,
  enqueueWindowJob,
  exitCode,
  lockedDevice,
  streamAttachment,
} from "../../support/worker-job";

const WORKER = fileURLToPath(
  new URL(
    "../../../packages/server/ingest-worker/src/main.ts",
    import.meta.url,
  ),
);
const TRANSCRIPT = "The team meets at the harbour cafe on Friday.";
const IMAGE_TEXT = "OPEN 14:00";

/** Five messages: text, a voice note, a photo with a caption, a video clip, text. */
function chatEvents(): SourceMessageEvent[] {
  const media: Record<number, { text: string; mediaHandle: string }> = {
    2: { text: "", mediaHandle: "voice-2" },
    3: { text: "menu", mediaHandle: "photo-3" },
    4: { text: "", mediaHandle: "clip-4" },
  };
  return syntheticEvents(5).map((event) => ({
    ...event,
    text: event.sequence === 1 ? "Where do we meet?" : "ok",
    ...media[event.sequence],
  }));
}

/** A fake model that remembers every message carrying derived media text, citing it. */
function rememberMedia(input: r<ExtractWindowInput>) {
  return {
    memories: input.messages
      .filter((message) => message.text.includes("["))
      .map((message) => ({
        content: `Remembered: ${message.text}`,
        sourceRefIds: [message.id],
        speakerRef: message.sender,
        subjectRef: null,
        supersedesIds: [],
        calendar: [],
      })),
  };
}

test("a voice note's transcript and a photo's text reach memories citing their messages, an unusable clip is skipped and counted, and scratch is empty after exit", async () => {
  const api = await startWorkerApi({
    machines: localMachines(WORKER),
    workerLeaseMs: 60_000,
    deviceConnectTimeoutMs: 20_000,
  });
  try {
    api.llm.answer(rememberMedia);
    const session = await lockedDevice(api, "phone-media");
    const events = chatEvents();
    const window = windowDescriptor(events);
    const jobId = await enqueueWindowJob(api, window);
    const machine = await bootedMachine(api, jobId);
    // What the worker's scratch directory held while the model heard the voice note.
    let scratchDuringCall: string[] = [];
    api.llm.media({
      transcribe: () => {
        scratchDuringCall = scratchEntries(api.machinesRoot, machine.machineId);
        return TRANSCRIPT;
      },
      describe: () => IMAGE_TEXT,
    });
    const started = performance.now();
    const socket = await connectToJob(api, session, jobId, machine.port);
    socket.send(windowBegin(window));
    socket.send({ kind: "events", sourceMessageEvents: events });
    expect(await socket.next()).toEqual({ kind: "ack", throughSeq: 5 });
    // 40 s of 16 kHz audio is 1.28 MB: two binary chunks.
    const voice = toneWav(40);
    streamAttachment(socket, {
      eventId: "event-2",
      mime: "audio/wav",
      bytes: voice,
    });
    streamAttachment(socket, {
      eventId: "event-3",
      mime: "image/png",
      bytes: pngWithText(IMAGE_TEXT),
    });
    streamAttachment(socket, {
      eventId: "event-4",
      mime: "video/mp4",
      bytes: randomBytes(64 * 1024),
    });
    socket.send({ kind: "window_end" });
    expect(await socket.next()).toEqual({
      kind: "attachment_skipped",
      eventId: "event-4",
    });
    const steps: string[] = [];
    for (let frame = await socket.next(); ; frame = await socket.next()) {
      if (frame.kind !== "progress") {
        expect(frame).toEqual({ kind: "done", summary: { processedCount: 5 } });
        break;
      }
      steps.push(frame.step);
    }
    expect(steps).toEqual([
      "validate",
      "media",
      "extract",
      "replyability",
      "embed",
      "commit",
    ]);
    expect(await exitCode(api, machine.machineId)).toBe(0);
    const durationMs = Math.round(performance.now() - started);

    // Both kept attachments were scratch files during the call; nothing is left after exit.
    expect(scratchDuringCall).toHaveLength(2);
    expect(
      scratchDuringCall.every((name) => name.startsWith("attachment-")),
    ).toBe(true);
    expect(scratchEntries(api.machinesRoot, machine.machineId)).toEqual([]);

    const job = await api.control.db
      .selectFrom("jobs")
      .select(["state", "result_summary"])
      .where("id", "=", jobId)
      .executeTakeFirstOrThrow();
    expect(job.state).toBe("succeeded");
    // Only the clip had no text; the voice note and photo were not counted as skipped.
    expect(JSON.parse(job.result_summary)).toEqual({
      processedCount: 5,
      committedCount: 2,
      mediaSkipped: 1,
      textTruncated: 0,
      rejected: {},
    });

    // The model read the derived text quoted on its own message, and only those two calls saw media.
    expect(api.llm.calls.map((call) => call.task).sort()).toEqual([
      "classify_replyability",
      "describe_media",
      "embed",
      "embed",
      "extract_window",
      "transcribe",
    ]);
    const extraction = api.llm.calls.find(
      (call) => call.task === "extract_window",
    );
    if (extraction?.task !== "extract_window") throw new Error("No extraction");
    expect(extraction.input.messages.map((message) => message.text)).toEqual([
      "Where do we meet?",
      `[audio transcript] ${JSON.stringify(TRANSCRIPT)}`,
      `menu\n[text in image] ${JSON.stringify(IMAGE_TEXT)}`,
      "ok",
    ]);
    // Replyability classified the same messages, media text included (P2-06).
    const classified = api.llm.calls.find(
      (call) => call.task === "classify_replyability",
    );
    if (classified?.task !== "classify_replyability")
      throw new Error("No replyability call");
    expect(classified.input.messages.map((message) => message.text)).toEqual(
      extraction.input.messages.map((message) => message.text),
    );

    // Transcription is billed by the duration the worker read from the WAV: 40 s at 0.0045 USD a minute.
    const usage = await api.control.db
      .selectFrom("usage_ledger")
      .select(["task", "cost_micros", "usage_known"])
      .where("job_id", "=", jobId)
      .orderBy("task")
      .execute();
    expect(usage.find((row) => row.task === "transcribe")).toEqual({
      task: "transcribe",
      cost_micros: 3000,
      usage_known: 1,
    });
    expect(usage.map((row) => row.task)).toContain("describe_media");

    const tenant = new Database(join(api.tenantsRoot, `${api.tenantId}.db`), {
      readonly: true,
    });
    try {
      const cited = tenant
        .query(
          `SELECT memory.content, source.source_message_id AS messageId
           FROM memory_citations AS citation
           JOIN memories AS memory ON memory.id = citation.memory_id
           JOIN source_messages AS source ON source.id = citation.source_ref_id
           ORDER BY source.source_message_id`,
        )
        .all() as { content: string; messageId: string }[];
      expect(cited).toEqual([
        {
          content: expect.stringContaining(TRANSCRIPT) as string,
          messageId: "message-2",
        },
        {
          content: expect.stringContaining(IMAGE_TEXT) as string,
          messageId: "message-3",
        },
      ]);
      // Source identities hold digests only: no derived text reached them.
      expect(
        JSON.stringify(tenant.query("SELECT * FROM source_messages").all()),
      ).not.toContain("harbour");
    } finally {
      tenant.close();
    }
    expect(api.lines.join("")).not.toContain("harbour");
    createLogger({ service: "test", strict: true }).info(
      "worker.media_window",
      { bytes: voice.byteLength, durationMs },
    );
  } finally {
    await api.cleanup();
  }
}, 60_000);
