import type { SourceMessageEvent } from "@common/contracts/ws/job-stream";
import type { Usage } from "@server/common/llm/result";
import { EMBED_TASK } from "@server/common/llm/tasks";
import type {
  ExtractionWindow,
  WindowMessage,
} from "@server/common/memory/extract";
import type { Llm } from "../pipeline";
import type { AdmittedWindow } from "../validate-window";
import type { MediaText } from "./media";
import { currentMessages } from "./source-edit";
import { llmFailureCode, type LlmFailureCode } from "./llm-failure";

type MessageEvent = Extract<SourceMessageEvent, { kind: "message" }>;
type Folding = WindowMessage & { texts: string[] };

// How derived media text reads inside its message: labelled by origin and quoted as a JSON string, so it
// stays data the model reads about the message, never text the sender typed or an instruction.
const MEDIA_LABELS = { audio: "audio transcript", image: "text in image" };

/** A part's text, then its media's derived text quoted; media without text counts as one media part. */
function partTexts(
  part: r<MessageEvent>,
  mediaText: ReadonlyMap<string, r<MediaText>> | undefined,
) {
  if (part.mediaHandle === undefined) return { texts: [part.text], media: 0 };
  const derived = mediaText?.get(part.eventId);
  if (derived === undefined) return { texts: [part.text], media: 1 };
  const quoted = `[${MEDIA_LABELS[derived.kind]}] ${JSON.stringify(derived.text)}`;
  return { texts: [part.text, quoted], media: 0 };
}

/**
 * The window's messages as extraction reads them: one per source message,
 * its parts' text joined in stream order with each part's media text after
 * it, sent at its first part's time (as the commit lists its sources), with
 * media parts that have no text counted. The window's edits and deletes
 * apply first (`currentMessages`): an edited message reads as its latest
 * revision with its media text, a deleted one is left out.
 */
export function extractionWindow(
  window: r<AdmittedWindow>,
  mediaText?: ReadonlyMap<string, r<MediaText>>,
): ExtractionWindow {
  const current = currentMessages(window);
  const messages = new Map<string, Folding>();
  for (const part of current.parts) {
    const { texts, media } = partTexts(part, mediaText);
    const known = messages.get(part.source.messageId);
    if (known !== undefined) {
      known.texts.push(...texts);
      known.mediaParts += media;
      continue;
    }
    messages.set(part.source.messageId, {
      sourceMessageId: part.source.messageId,
      revision: current.revision(part.source.messageId),
      sentAt: new Date(part.sourceTimestamp).toISOString(),
      senderId: part.senderId,
      text: "",
      texts,
      mediaParts: media,
      ...(part.replyTo === undefined
        ? {}
        : { replyToMessageId: part.replyTo.messageId }),
    });
  }
  return {
    chatKey: window.begin.chatKey,
    messages: [...messages.values()].map(({ texts, ...message }) => ({
      ...message,
      text: texts.filter((text) => text.trim().length > 0).join("\n"),
    })),
    names: new Map(
      window.begin.participants.map((item) => [
        item.senderId,
        item.displayName,
      ]),
    ),
    self: new Set(window.begin.selfSenderIds),
  };
}

/** `text` cut to at most `maxBytes` of UTF-8, at a code point. */
export function cutBytes(text: string, maxBytes: number): string {
  if (Buffer.byteLength(text, "utf8") <= maxBytes) return text;
  let bytes = 0;
  let end = 0;
  for (const char of text) {
    bytes += Buffer.byteLength(char, "utf8");
    if (bytes > maxBytes) break;
    end += char.length;
  }
  return text.slice(0, end);
}

/** The window's text in embedding inputs of at most the task's byte bound, messages kept whole where they fit. */
function queryChunks(messages: readonly r<WindowMessage>[]): string[] {
  const chunks: string[] = [];
  let current = "";
  for (const message of messages) {
    const text = cutBytes(message.text.trim(), EMBED_TASK.maxInputBytes);
    if (text.length === 0) continue;
    const joined = current.length === 0 ? text : `${current}\n${text}`;
    if (Buffer.byteLength(joined, "utf8") <= EMBED_TASK.maxInputBytes)
      current = joined;
    else {
      chunks.push(current);
      current = text;
    }
  }
  if (current.length > 0) chunks.push(current);
  if (chunks.length <= EMBED_TASK.maxInputs) return chunks;
  // A window past the call's input count is sampled evenly across its length.
  const stride = chunks.length / EMBED_TASK.maxInputs;
  return Array.from(
    { length: EMBED_TASK.maxInputs },
    (_, index) => chunks[Math.floor(index * stride)]!,
  );
}

/**
 * The window's query embedding for memory context (target §4.1 step 6): the
 * mean of its chunks' embeddings, from one gateway call. The vector, never
 * the text, goes to the API.
 */
export async function windowQuery(
  llm: Llm,
  window: r<ExtractionWindow>,
  options: r<{ tenantId: string; idempotencyKey: string; signal: AbortSignal }>,
): Promise<
  | { kind: "ok"; vector: Float32Array; usage: Usage }
  | { kind: "failed"; code: LlmFailureCode; retryable: boolean; usage: Usage }
> {
  const result = await llm.embed(queryChunks(window.messages), options);
  if (result.kind !== "ok")
    return {
      kind: "failed",
      code: llmFailureCode(result.kind),
      retryable: result.retryable,
      usage: result.usage,
    };
  const vector = new Float32Array(llm.embedding.dims);
  for (const item of result.value)
    for (const [index, value] of item.entries())
      vector[index] = vector[index]! + value / result.value.length;
  return { kind: "ok", vector, usage: result.usage };
}

/**
 * The device's context tools take message ids; the model knows window
 * messages (or a suggestion's target) by ref, so an anchor or id it names by
 * ref resolves to its source message id. Other ids (from earlier results)
 * pass through.
 */
export function resolveToolRefs(
  args: unknown,
  messages: ReadonlyMap<string, r<{ sourceMessageId: string }>>,
): unknown {
  if (typeof args !== "object" || args === null || Array.isArray(args))
    return args;
  const source = (value: unknown) => {
    if (typeof value !== "object" || value === null) return value;
    const ref: unknown = (value as { messageId?: unknown }).messageId;
    const message = typeof ref === "string" ? messages.get(ref) : undefined;
    return message === undefined
      ? value
      : { ...value, messageId: message.sourceMessageId };
  };
  const fields = args as Record<string, unknown>;
  return {
    ...fields,
    ...("anchor" in fields ? { anchor: source(fields.anchor) } : {}),
    ...(Array.isArray(fields.sources)
      ? { sources: fields.sources.map(source) }
      : {}),
  };
}
