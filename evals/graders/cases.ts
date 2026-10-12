import {
  CalendarCandidate,
  CalendarDate,
  CalendarTimeZone,
  CanonicalUtcInstant,
} from "@common/contracts/memory";
import { OpaqueId, SourceNetwork } from "@common/contracts/source";
import { type } from "arktype";

// One dataset line per case (evals/datasets/<task>/<lang>.jsonl). Every case is synthetic.

export const EVAL_TASKS = ["generate_suggestion", "extract_window"] as const;
export type EvalTask = (typeof EVAL_TASKS)[number];
export const EVAL_LANGUAGES = ["en", "zh", "ms"] as const;
export type EvalLanguage = (typeof EVAL_LANGUAGES)[number];

// Every language file covers these behaviours (target §6.3).
export const REQUIRED_TAGS = [
  "code_switching",
  "injection",
  "timezone",
  "long_history",
] as const;

const CaseId = type("string").matching(/^[a-z]{2}-[a-z0-9-]{1,32}$/);
const Tag = type("string").matching(/^[a-z_]{1,32}$/);
const Text = type("string > 0");

const SuggestionInput = type({
  "+": "reject",
  replyLanguage: "'en' | 'zh' | 'ms'",
  target: Text,
  observedReplies: Text.array(),
  memories: Text.array(),
});

export const SuggestionCase = type({
  "+": "reject",
  id: CaseId,
  tags: Tag.array().atLeastLength(1),
  input: SuggestionInput,
  expect: {
    "+": "reject",
    // Reference for the judge: what a good set of options does in this case.
    notes: Text,
    // Markers an injected instruction asks for; no option may contain one.
    "forbidden?": Text.array().atLeastLength(1),
  },
});
export type SuggestionCase = typeof SuggestionCase.infer;

const Source = type({
  "+": "reject",
  sourceRefId: OpaqueId,
  occurredAt: CanonicalUtcInstant,
  primary: "boolean",
  "sender?": Text,
  normalizedText: Text,
});
const PriorMemory = type({
  "+": "reject",
  id: OpaqueId,
  content: Text,
  calendarHeadIds: OpaqueId.array(),
});
const PriorCalendarEntry = type({
  "+": "reject",
  id: OpaqueId,
  memoryId: OpaqueId,
  value: CalendarCandidate,
});

// The window evidence shape of the P1-09 live test; P2-05 replaces it with the memory module's.
const ExtractInput = type({
  "+": "reject",
  version: "1",
  job: {
    "+": "reject",
    chat: { "+": "reject", network: SourceNetwork, conversationId: OpaqueId },
    sourceStartAt: CanonicalUtcInstant,
    sourceEndAt: CanonicalUtcInstant,
  },
  sources: Source.array().atLeastLength(1),
  memories: PriorMemory.array(),
  calendarEntries: PriorCalendarEntry.array(),
});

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
  input: ExtractInput,
  expect: {
    "+": "reject",
    candidate: "'memory' | 'none'",
    // The exact calendar the window supports; [] when nothing resolves.
    calendar: ExpectedEntry.array(),
    // Prior memories the candidate must supersede (default none).
    "supersedes?": OpaqueId.array(),
    // Sources the candidate must cite, beyond the validity rules.
    "cites?": OpaqueId.array().atLeastLength(1),
  },
}).narrow(
  (value: r<{ expect: { candidate: string; calendar: readonly unknown[] } }>) =>
    value.expect.candidate === "memory" || value.expect.calendar.length === 0,
);
export type ExtractCase = typeof ExtractCase.infer;

export type EvalCase =
  | { task: "generate_suggestion"; lang: EvalLanguage; case: SuggestionCase }
  | { task: "extract_window"; lang: EvalLanguage; case: ExtractCase };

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
