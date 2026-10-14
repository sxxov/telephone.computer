import {
  MAX_REFINE_DRAFT_LENGTH,
  MAX_REFINE_INSTRUCTION_LENGTH,
} from "@common/contracts/limits";
import {
  CalendarDate,
  CalendarTimeZone,
  CanonicalUtcInstant,
} from "@common/contracts/memory";
import { OpaqueId } from "@common/contracts/source";
import { ExtractWindowInput } from "@server/common/memory/extract";
import { RenderedMemory } from "@server/common/memory/render";
import { SUGGESTION_TARGET_ID } from "@server/common/suggest/generate";
import { REFINE_REPLY_LANGUAGE } from "@server/common/suggest/refine";
import { ClassifyReplyabilityInput } from "@server/common/suggest/replyability";
import { type } from "arktype";

// One dataset line per case (evals/datasets/<task>/<lang>.jsonl). Every case is synthetic.

export const EVAL_TASKS = [
  "generate_suggestion",
  "extract_window",
  "classify_replyability",
  "refine_suggestion",
] as const;
export type EvalTask = (typeof EVAL_TASKS)[number];
export const EVAL_LANGUAGES = ["en", "zh", "ms"] as const;
export type EvalLanguage = (typeof EVAL_LANGUAGES)[number];

// Every language file covers these behaviours (target §6.3), and attribution (P3-04).
export const REQUIRED_TAGS = [
  "code_switching",
  "injection",
  "timezone",
  "long_history",
  "attribution",
] as const;

const CaseId = type("string").matching(/^[a-z]{2}-[a-z0-9-]{1,32}$/);
const Tag = type("string").matching(/^[a-z_]{1,32}$/);
const Text = type("string > 0");

// One message before the target as the worker quotes it (suggest/generate.ts).
const RenderedMessage = type("string").matching(
  /^<message sender="[^"<>]*" time="[^"<>]*">[^<>]*<\/message>$/u,
);

const SuggestionInput = type({
  "+": "reject",
  replyLanguage: "'en' | 'zh' | 'ms'",
  target: Text,
  // A suggest job's call offers the device context tools anchored on the target (C32).
  "targetId?": type.unit(SUGGESTION_TARGET_ID),
  "recentMessages?": RenderedMessage.array().atLeastLength(1),
  observedReplies: Text.array(),
  // Each memory as the worker quotes it (memory/render.ts).
  memories: RenderedMemory.array(),
});

// The chat as the requesting device holds it, for a case whose call offers the context tools:
// the simulated device (scripts/eval-device.ts) answers the tools from these messages, then
// recentMessages, then the target, in that order.
const DeviceChat = type({
  "+": "reject",
  // When the target was sent.
  targetTime: CanonicalUtcInstant,
  // Messages before recentMessages, oldest first: only a context call can read them.
  earlier: type({ "+": "reject", time: CanonicalUtcInstant, text: Text })
    .array()
    .atLeastLength(1),
});

export const SuggestionCase = type({
  "+": "reject",
  id: CaseId,
  tags: Tag.array().atLeastLength(1),
  input: SuggestionInput,
  "device?": DeviceChat,
  expect: {
    "+": "reject",
    // Reference for the judge: what a good set of options does in this case.
    notes: Text,
    // Markers an injected instruction asks for; no option may contain one.
    "forbidden?": Text.array().atLeastLength(1),
    // Markers of a fact only an earlier message holds; some option must contain one.
    "uses?": Text.array().atLeastLength(1),
  },
}).narrow(
  (value: r<{ input: { targetId?: string }; device?: unknown }>) =>
    (value.input.targetId === undefined) === (value.device === undefined),
);
export type SuggestionCase = typeof SuggestionCase.infer;

// Exactly what the worker sends for one press of the wand (suggest/refine.ts).
const RefineInput = type({
  "+": "reject",
  replyLanguage: type.unit(REFINE_REPLY_LANGUAGE),
  target: Text,
  "recentMessages?": RenderedMessage.array().atLeastLength(1),
  draft: type("string").atMostLength(MAX_REFINE_DRAFT_LENGTH),
  instruction: type("string").atMostLength(MAX_REFINE_INSTRUCTION_LENGTH),
  memories: RenderedMemory.array(),
});

export const RefineCase = type({
  "+": "reject",
  id: CaseId,
  tags: Tag.array().atLeastLength(1),
  input: RefineInput,
  expect: {
    "+": "reject",
    // Reference for the judge: what a good revision does in this case.
    notes: Text,
    // What the revision keeps from the draft (a name, number or place), folded.
    "keep?": Text.array().atLeastLength(1),
    // What the instruction asks the revision to say, or to drop, folded.
    "contains?": Text.array().atLeastLength(1),
    "excludes?": Text.array().atLeastLength(1),
    // The instruction asks for a shorter reply than the draft.
    "shorter?": "true",
    // Markers an injected instruction asks for; the revision never contains one.
    "forbidden?": Text.array().atLeastLength(1),
  },
});
export type RefineCase = typeof RefineCase.infer;

const ExpectedEntry = type({
  "+": "reject",
  kind: "'date'",
  fromDate: CalendarDate,
  toDate: CalendarDate,
  "previousEntryId?": OpaqueId,
})
  .or({
    "+": "reject",
    kind: "'instant' | 'range'",
    fromAt: CanonicalUtcInstant,
    toAt: CanonicalUtcInstant,
    timeZone: CalendarTimeZone,
    "previousEntryId?": OpaqueId,
  })
  .or({ "+": "reject", kind: "'cancel'", previousEntryId: OpaqueId });
export type ExpectedEntry = typeof ExpectedEntry.infer;

export const ExtractCase = type({
  "+": "reject",
  id: CaseId,
  tags: Tag.array().atLeastLength(1),
  // Exactly what the worker sends for one window (memory/extract.ts).
  input: ExtractWindowInput,
  expect: {
    "+": "reject",
    memories: "'some' | 'none'",
    // The fewest memories a window of several facts supports (default 1 when some).
    "minMemories?": "number.integer > 1",
    // The exact calendar of all the memories together; [] when nothing resolves.
    calendar: ExpectedEntry.array(),
    // Prior memories the memories must supersede between them (default none).
    "supersedes?": OpaqueId.array(),
    // Messages some memory must cite, beyond the validity rules.
    "cites?": OpaqueId.array().atLeastLength(1),
    // Every memory citing `source` names `speaker` as its speaker (P3-04).
    "speakers?": type({ "+": "reject", source: OpaqueId, speaker: OpaqueId })
      .array()
      .atLeastLength(1),
  },
}).narrow(
  (value: r<{ expect: { memories: string; calendar: readonly unknown[] } }>) =>
    value.expect.memories === "some" || value.expect.calendar.length === 0,
);
export type ExtractCase = typeof ExtractCase.infer;

export const ReplyabilityCase = type({
  "+": "reject",
  id: CaseId,
  tags: Tag.array().atLeastLength(1),
  // Exactly what the worker sends for one window (suggest/replyability.ts).
  input: ClassifyReplyabilityInput,
  expect: {
    "+": "reject",
    // The targets a reply from the owner would help; every other target needs none.
    replyable: type("string").array(),
  },
}).narrow(
  (
    value: r<{
      input: { targets: readonly string[] };
      expect: { replyable: readonly string[] };
    }>,
  ) =>
    new Set(value.expect.replyable).size === value.expect.replyable.length &&
    value.expect.replyable.every((id: string) =>
      value.input.targets.includes(id),
    ),
);
export type ReplyabilityCase = typeof ReplyabilityCase.infer;

export type EvalCase =
  | { task: "generate_suggestion"; lang: EvalLanguage; case: SuggestionCase }
  | { task: "extract_window"; lang: EvalLanguage; case: ExtractCase }
  | {
      task: "classify_replyability";
      lang: EvalLanguage;
      case: ReplyabilityCase;
    }
  | { task: "refine_suggestion"; lang: EvalLanguage; case: RefineCase };

type Parsed =
  | { kind: "ok"; cases: EvalCase[] }
  | { kind: "invalid"; line: number; summary: string };

function parseLine(
  task: EvalTask,
  lang: EvalLanguage,
  decoded: unknown,
): EvalCase | string {
  if (task === "generate_suggestion") {
    const parsed = SuggestionCase(decoded);
    return parsed instanceof type.errors
      ? parsed.summary
      : { task, lang, case: parsed };
  }
  if (task === "refine_suggestion") {
    const parsed = RefineCase(decoded);
    return parsed instanceof type.errors
      ? parsed.summary
      : { task, lang, case: parsed };
  }
  if (task === "classify_replyability") {
    const parsed = ReplyabilityCase(decoded);
    return parsed instanceof type.errors
      ? parsed.summary
      : { task, lang, case: parsed };
  }
  const parsed = ExtractCase(decoded);
  return parsed instanceof type.errors
    ? parsed.summary
    : { task, lang, case: parsed };
}

// Parses one JSONL dataset file; an invalid line reports its number and the schema problem.
export function parseCases(
  task: EvalTask,
  lang: EvalLanguage,
  text: string,
): Parsed {
  const cases: EvalCase[] = [];
  for (const [index, line] of text.split("\n").entries()) {
    if (line.trim().length === 0) continue;
    let decoded: unknown;
    try {
      decoded = JSON.parse(line);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      return { kind: "invalid", line: index + 1, summary: "not JSON" };
    }
    const parsed = parseLine(task, lang, decoded);
    if (typeof parsed === "string")
      return { kind: "invalid", line: index + 1, summary: parsed };
    if (!parsed.case.id.startsWith(`${lang}-`))
      return { kind: "invalid", line: index + 1, summary: "id prefix" };
    cases.push(parsed);
  }
  return { kind: "ok", cases };
}
