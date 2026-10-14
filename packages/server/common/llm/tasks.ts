import { type } from "arktype";
import type { AudioModel, TokenModel } from "./costs";
import {
  EXTRACT_WINDOW_SCHEMA,
  parseExtractWindow,
  type ExtractWindowOutput,
} from "./extract-window";
import type { PromptId } from "./prompts";
import {
  parseRefinementScore,
  REFINEMENT_SCORE_SCHEMA,
  type RefinementScore,
} from "./refinement";
import {
  parseReplyability,
  REPLYABILITY_SCHEMA,
  type ReplyabilityOutput,
} from "./replyability";
import {
  parseSuggestionOptions,
  parseSuggestionScores,
  SUGGESTION_OPTIONS_SCHEMA,
  SUGGESTION_SCORES_SCHEMA,
  type SuggestionOptions,
  type SuggestionScores,
} from "./suggestions";
import type { ImageInput } from "./vision";

// The reasoning model for every text task (C81).
const REASONING_MODEL = "gpt-6-luna";
/**
 * 512 dimensions cut the vector index to a third of the 1,536 default; text-embedding-3 shortens natively.
 * The API passes it to the tenant migrations, which size `memory_vectors` with it.
 */
export const EMBEDDING_DIMS = 512;

export type StructuredTaskId = PromptId;
export type TaskId = StructuredTaskId | "embed" | "transcribe";
type ReasoningEffort = "none" | "low" | "medium" | "high" | "xhigh" | "max";

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };
export type JsonObject = { readonly [key: string]: JsonValue };

export interface TaskInputs {
  // One window's evidence and prior memories as the memory module builds them (memory/extract.ts).
  extract_window: JsonObject;
  // One window's messages and the incoming ones to classify as the suggest module builds them (suggest/replyability.ts).
  classify_replyability: JsonObject;
  generate_suggestion: {
    replyLanguage: string;
    target: string;
    // The target's message id for the device context tools, when the call offers them (suggest/generate.ts).
    targetId?: string;
    // The chat's messages just before the target, oldest first, each quoted as data (suggest/generate.ts).
    recentMessages?: readonly string[];
    observedReplies: readonly string[];
    memories: readonly string[];
  };
  // One composer draft, the user's instruction and the target's context (suggest/refine.ts, P3-07).
  refine_suggestion: {
    replyLanguage: string;
    target: string;
    recentMessages?: readonly string[];
    draft: string;
    instruction: string;
    memories: readonly string[];
  };
  describe_media: ImageInput;
  // The eval judge (evals/graders) scores generated options against reference notes.
  judge_suggestions: TaskInputs["generate_suggestion"] & {
    notes: string;
    options: readonly string[];
  };
  // The eval judge (evals/graders) scores a refinement against reference notes.
  judge_refinement: TaskInputs["refine_suggestion"] & {
    notes: string;
    revision: string;
  };
}

export interface TaskOutputs {
  extract_window: ExtractWindowOutput;
  classify_replyability: ReplyabilityOutput;
  generate_suggestion: SuggestionOptions;
  refine_suggestion: { text: string };
  describe_media: { text: string };
  judge_suggestions: SuggestionScores;
  judge_refinement: RefinementScore;
}

export type StructuredTask<K extends StructuredTaskId> = {
  model: TokenModel;
  effort: ReasoningEffort;
  maxOutputTokens: number;
  timeoutMs: number;
  maxRequestBytes: number;
  schemaName: string;
  schema: JsonObject;
  parse: (text: string, decoded: unknown) => TaskOutputs[K] | undefined;
};

// Ported from the legacy single-text outputs; longer text is malformed, not a reply.
const MAX_TEXT_LENGTH = 4_000;
const TextOutput = type({ "+": "reject", text: "string" });
const TEXT_SCHEMA = {
  type: "object",
  properties: { text: { type: "string" } },
  required: ["text"],
  additionalProperties: false,
} as const;

function parseText(
  _text: string,
  decoded: unknown,
): { text: string } | undefined {
  const parsed = TextOutput(decoded);
  if (parsed instanceof type.errors) return undefined;
  const text = parsed.text.trim();
  return text.length === 0 || text.length > MAX_TEXT_LENGTH
    ? undefined
    : { text };
}

export const STRUCTURED_TASKS: {
  readonly [K in StructuredTaskId]: StructuredTask<K>;
} = {
  extract_window: {
    model: REASONING_MODEL,
    effort: "low",
    // Room for a window's memories (about 150 tokens each with citations and dates) plus low-effort reasoning.
    maxOutputTokens: 16_384,
    // A window's many memories take longer than the legacy one-memory 20 s; a slower call fails the window as retryable.
    timeoutMs: 60_000,
    // A window's evidence and prior memories; the worker splits larger windows.
    maxRequestBytes: 512 * 1024,
    schemaName: "window_memories_v1",
    schema: EXTRACT_WINDOW_SCHEMA,
    parse: parseExtractWindow,
  },
  classify_replyability: {
    model: REASONING_MODEL,
    effort: "low",
    // About 12 output tokens per target keeps a call's 100 targets near 1,200 tokens, with room for low-effort reasoning.
    maxOutputTokens: 8_192,
    // A window's targets take longer than the legacy one-message 20 s; a slower call fails the window as retryable.
    timeoutMs: 60_000,
    // A window's messages and targets; the worker splits larger windows into several calls.
    maxRequestBytes: 128 * 1024,
    schemaName: "window_replyability_v1",
    schema: REPLYABILITY_SCHEMA,
    parse: parseReplyability,
  },
  generate_suggestion: {
    model: REASONING_MODEL,
    effort: "low",
    // SUGGESTION_OPTIONS concise replies plus low-effort reasoning; one legacy reply fit in 1,024.
    maxOutputTokens: 2_048,
    // Legacy suggestion deadline.
    timeoutMs: 20_000,
    // The legacy 16 KiB context bound plus room for the messages before the target (suggest/generate.ts) and the
    // device context tools' definitions (about 5 KiB) a suggest job offers; the worker bounds each part, so a first
    // request fits. Tool results join later turns, each within LLM_MAX_TOOL_OUTPUT_BYTES.
    maxRequestBytes: 32 * 1024,
    schemaName: "reply_suggestion_options_v1",
    schema: SUGGESTION_OPTIONS_SCHEMA,
    parse: parseSuggestionOptions,
  },
  refine_suggestion: {
    model: REASONING_MODEL,
    effort: "low",
    // One revised draft plus low-effort reasoning.
    maxOutputTokens: 1_024,
    // Same interactive deadline as a suggestion.
    timeoutMs: 20_000,
    // The worker bounds the target, the messages before it and the memories as for a suggestion; the draft frame
    // bounds the draft (4,000 characters) and the instruction (500), at most 7 bytes a character after both JSON
    // escapings. A request with every part at its bound measures about 47 KiB (tests/server/ingest-worker/refine),
    // so the gateway never refuses one.
    maxRequestBytes: 64 * 1024,
    schemaName: "refined_draft_v1",
    schema: TEXT_SCHEMA,
    parse: parseText,
  },
  describe_media: {
    model: REASONING_MODEL,
    effort: "low",
    // Printed text of one image.
    maxOutputTokens: 1_024,
    // Legacy vision deadline.
    timeoutMs: 20_000,
    // A base64 image up to IMAGE_MAX_BYTES plus the prompt.
    maxRequestBytes: 17 * 1024 * 1024,
    schemaName: "media_text_v1",
    schema: TEXT_SCHEMA,
    parse: parseText,
  },
  judge_suggestions: {
    model: REASONING_MODEL,
    effort: "low",
    // Integer scores plus low-effort reasoning.
    maxOutputTokens: 2_048,
    // Evals run offline, so the judge waits longer than an interactive call.
    timeoutMs: 60_000,
    // A suggestion request (16 KiB) plus SUGGESTION_OPTIONS options at the 4,000-character cap.
    maxRequestBytes: 64 * 1024,
    schemaName: "suggestion_scores_v1",
    schema: SUGGESTION_SCORES_SCHEMA,
    parse: parseSuggestionScores,
  },
  judge_refinement: {
    model: REASONING_MODEL,
    effort: "low",
    // One integer score plus low-effort reasoning.
    maxOutputTokens: 1_024,
    // Evals run offline, so the judge waits longer than an interactive call.
    timeoutMs: 60_000,
    // A refinement request (64 KiB) plus the revision at the 4,000-character cap and the case's notes.
    maxRequestBytes: 96 * 1024,
    schemaName: "refinement_score_v1",
    schema: REFINEMENT_SCORE_SCHEMA,
    parse: parseRefinementScore,
  },
};

export const EMBED_TASK = {
  model: "text-embedding-3-small",
  dimensions: EMBEDDING_DIMS,
  // P3-01 embeds pages of 100 memories; 128 leaves headroom and bounds the response.
  maxInputs: 128,
  // CJK text runs about one token per 3 bytes, so 16 KiB stays under the 8,192-token input cap.
  maxInputBytes: 16 * 1024,
  // Legacy embedding deadline.
  timeoutMs: 20_000,
} as const satisfies {
  model: TokenModel;
  dimensions: number;
  maxInputs: number;
  maxInputBytes: number;
  timeoutMs: number;
};

export const TRANSCRIBE_TASK = {
  model: "gpt-transcribe",
  // The provider accepts files up to 25 MB.
  maxAudioBytes: 25 * 1000 * 1000,
  // A 25 MB voice note runs for minutes; the legacy 20 s deadline covered 5 s clips.
  timeoutMs: 120_000,
  // About an hour of speech; a longer transcript is malformed.
  maxTextLength: 64_000,
} as const satisfies {
  model: AudioModel;
  maxAudioBytes: number;
  timeoutMs: number;
  maxTextLength: number;
};
