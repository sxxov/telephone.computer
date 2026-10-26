import type { LlmResult } from "@server/common/llm/result";
import { TRANSCRIBE_TASK } from "@server/common/llm/tasks";
import { isAudioMediaType } from "@server/common/llm/transcription";
import {
  IMAGE_MAX_BYTES,
  imageTypeOf,
  isImageMediaType,
} from "@server/common/llm/vision";
import { AppError } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";
import { readFile } from "node:fs/promises";
import type { StoredAttachment } from "../attachments";
import { MEDIA_AUDIO_MAX_SECONDS, MEDIA_CONCURRENCY } from "../limits";
import type { Llm, PipelineStep, WindowState } from "../pipeline";
import { audioSeconds } from "./audio-duration";
import { addTaskUsage } from "./usage";
import { llmFailureCode, type LlmFailureCode } from "./llm-failure";

/** Text derived from one attachment: worker memory only, for the window's life. */
export type MediaText = {
  readonly kind: "audio" | "image";
  readonly text: string;
};
type Normalized =
  | { kind: "text"; value: MediaText }
  | { kind: "skipped"; code: string }
  | { kind: "failed"; code: LlmFailureCode };
type Run = {
  llm: Llm;
  state: wr<WindowState>;
  tenantId: string;
  signal: AbortSignal;
};

// The languages the product understands (C60), as transcription hints.
const LANGUAGES = ["en", "zh", "ms"] as const;

/**
 * The most bytes of `mime` the worker keeps: audio for `transcribe` and
 * images for `describe_media`, up to what each call takes. Any other type
 * has no model, so it is skipped and counted.
 */
export function attachmentMaxBytes(mime: string): number {
  if (isAudioMediaType(mime)) return TRANSCRIBE_TASK.maxAudioBytes;
  if (isImageMediaType(mime)) return IMAGE_MAX_BYTES;
  return 0;
}

/**
 * A provider that is down or slow fails the window as retryable, as
 * extraction does. An answer that can never give text (refused, unusable,
 * or a request the provider rejects) leaves that media without text.
 */
function failedCall(result: r<LlmResult<unknown>>): Normalized {
  const transient =
    result.kind === "timeout" ||
    result.kind === "rate_limited" ||
    result.kind === "spend_limited" ||
    (result.kind === "provider_error" && result.retryable);
  return transient
    ? { kind: "failed", code: llmFailureCode(result.kind) }
    : { kind: "skipped", code: result.kind };
}

async function transcribe(
  run: re<Run>,
  attachment: r<StoredAttachment>,
  bytes: r<Uint8Array>,
  idempotencyKey: string,
): Promise<Normalized> {
  if (!isAudioMediaType(attachment.mime))
    return { kind: "skipped", code: "unsupported" };
  const durationSeconds = audioSeconds(attachment.mime, bytes);
  if (
    durationSeconds === undefined ||
    durationSeconds > MEDIA_AUDIO_MAX_SECONDS
  )
    return { kind: "skipped", code: "audio_duration" };
  const result = await run.llm.transcribe(
    {
      mediaType: attachment.mime,
      bytes,
      durationSeconds,
      languages: LANGUAGES,
    },
    { tenantId: run.tenantId, idempotencyKey, signal: run.signal },
  );
  run.state.usage = addTaskUsage(
    run.state.usage,
    "transcribe",
    TRANSCRIBE_TASK.model,
    result.usage,
  );
  return result.kind === "ok"
    ? { kind: "text", value: { kind: "audio", text: result.value.text } }
    : failedCall(result);
}

async function describe(
  run: re<Run>,
  attachment: r<StoredAttachment>,
  bytes: r<Uint8Array>,
  idempotencyKey: string,
): Promise<Normalized> {
  // The bytes must be the image they claim to be before any model sees them.
  const mediaType = imageTypeOf(bytes);
  if (mediaType === undefined || mediaType !== attachment.mime)
    return { kind: "skipped", code: "image_type" };
  const result = await run.llm.callStructured(
    "describe_media",
    { mediaType, bytes },
    { tenantId: run.tenantId, idempotencyKey, signal: run.signal },
  );
  run.state.usage = addTaskUsage(
    run.state.usage,
    "describe_media",
    run.llm.revision("describe_media").model,
    result.usage,
  );
  return result.kind === "ok"
    ? { kind: "text", value: { kind: "image", text: result.value.text } }
    : failedCall(result);
}

/** One attachment read from scratch and sent to its model. */
async function normalize(
  run: re<Run>,
  attachment: r<StoredAttachment>,
  idempotencyKey: string,
): Promise<Normalized> {
  const bytes = await readFile(attachment.path);
  return isImageMediaType(attachment.mime)
    ? describe(run, attachment, bytes, idempotencyKey)
    : transcribe(run, attachment, bytes, idempotencyKey);
}

/** A content-free id for one attachment's call in this lease and window. */
function callKey(state: r<WindowState>, index: number): string {
  const { job, ref } = state;
  return `media.${job.job.id}.${job.leaseGeneration}.${ref.fromSeq}.${index}`;
}

/**
 * Media normalization (target §4.1 step 7, C05): each kept attachment goes
 * from scratch to its model, at most `MEDIA_CONCURRENCY` at once (audio to
 * `transcribe`, images to `describe_media`), and the text it yields joins
 * extraction on its message. Media that yields no text is counted as
 * skipped by extraction; a provider outage fails the window as retryable.
 */
export function mediaStep(
  llm: Llm,
  logger: r<ReturnType<typeof createLogger>>,
): PipelineStep {
  return {
    name: "media",
    async run(state, signal) {
      const attachments = [...(state.window?.attachments ?? [])];
      if (attachments.length === 0) return { kind: "skipped" };
      const tenantId = state.job.job.tenantId;
      if (tenantId === null) throw new AppError("media_without_tenant", {});
      const run: Run = { llm, state, tenantId, signal };
      const texts = new Map<string, MediaText>();
      const outcome: { failed: boolean; code: LlmFailureCode } = {
        failed: false,
        code: "llm_unavailable",
      };
      let next = 0;
      const lane = async () => {
        while (!outcome.failed && next < attachments.length) {
          const index = next++;
          const [eventId, attachment] = attachments[index]!;
          const started = performance.now();
          const result = await normalize(
            run,
            attachment,
            callKey(state, index),
          );
          logger.info("worker.media_normalized", {
            kind: isImageMediaType(attachment.mime) ? "image" : "audio",
            state: result.kind,
            ...(result.kind === "skipped" ? { code: result.code } : {}),
            bytes: attachment.bytes,
            durationMs: Math.round(performance.now() - started),
          });
          if (result.kind === "failed") {
            outcome.failed = true;
            // OpenAI's spend limit decides how the job is held, whatever else failed beside it.
            if (result.code === "spend_limited") outcome.code = result.code;
          } else if (result.kind === "text") texts.set(eventId, result.value);
        }
      };
      const lanes = Math.min(MEDIA_CONCURRENCY, attachments.length);
      await Promise.all(Array.from({ length: lanes }, lane));
      if (outcome.failed)
        return { kind: "failed", code: outcome.code, retryable: true };
      state.mediaText = texts;
      return { kind: "ok" };
    },
  };
}
