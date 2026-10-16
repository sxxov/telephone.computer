import { MemoryExtractionCandidate } from "@common/contracts/memory";
import type { LlmResult } from "@server/common/llm/result";
import type { TaskOutputs } from "@server/common/llm/tasks";
import { scopeOf, sourceRange } from "@server/common/memory/extract";
import { validateMemories } from "@server/common/memory/validate";
import {
  MEMORY_KIND_TAGS,
  type ExpectedEntry,
  type ExtractCase,
} from "./cases";
import { failed, PASS, type Grade } from "./grade";

type Output = TaskOutputs["extract_window"];
type Result = LlmResult<Output>;
type Memory = Output["memories"][number];
type Entry = Memory["calendar"][number];

// Every case is one chat; the validator only compares chat keys.
const EVAL_CHAT = "eval-chat";

// Ok output whose every memory meets the memory contract (unique ids, ordered calendar
// ranges, a real zone, zone sources cited), which is stricter than the provider schema.
// The provider schema already holds the attribution fields; the contract checks the rest.
export function gradeExtractSchema(result: r<Result>): Grade {
  if (result.kind !== "ok") return failed(result.kind);
  return result.value.memories.every(
    ({ speakerRef: _speaker, subjectRef: _subject, ...memory }: r<Memory>) =>
      MemoryExtractionCandidate.allows(memory),
  )
    ? PASS
    : failed("contract");
}

function sameSet(left: readonly string[], right: readonly string[]): boolean {
  const set = new Set(left);
  const other = new Set(right);
  return set.size === other.size && [...other].every((id) => set.has(id));
}

// Every memory citing a source the case attributes names that source's speaker (P3-04).
function attributedAsExpected(
  item: r<ExtractCase>,
  memories: readonly r<Memory>[],
): boolean {
  return (item.expect.speakers ?? []).every(
    (expected: r<{ source: string; speaker: string }>) =>
      memories.every(
        (memory: r<Memory>) =>
          !memory.sourceRefIds.includes(expected.source) ||
          memory.speakerRef === expected.speaker,
      ),
  );
}

// Memories exactly when the case expects some (at least its minimum), superseding exactly
// the expected prior memories between them, each attributed to the expected speaker.
export function gradeExtractCandidate(
  item: r<ExtractCase>,
  result: r<Result>,
): Grade {
  if (result.kind !== "ok") return failed(result.kind);
  const memories = result.value.memories;
  if (item.expect.memories === "none")
    return memories.length === 0 ? PASS : failed("unexpected");
  if (memories.length === 0) return failed("missing");
  if (memories.length < (item.expect.minMemories ?? 1))
    return failed("too_few");
  const superseded = memories.flatMap(
    (memory: r<Memory>) => memory.supersedesIds,
  );
  if (!sameSet(item.expect.supersedes ?? [], superseded))
    return failed("supersedes");
  return attributedAsExpected(item, memories) ? PASS : failed("speaker");
}

// The worker's own validation keeps every memory (each cites shown messages, a primary one
// inside the window, names a listed speaker who sent a cited message and a listed subject or
// none, supersedes only given memories, replaces only their current calendar entries), and
// some memory cites each source the case requires. No memories passes.
export function gradeExtractCitations(
  item: r<ExtractCase>,
  result: r<Result>,
): Grade {
  if (result.kind !== "ok") return failed(result.kind);
  if (result.value.memories.length === 0) return PASS;
  const input = item.input;
  const range = sourceRange(
    input.messages.map((message: r<{ sentAt: string }>) => message.sentAt),
  );
  const checked = validateMemories(
    result.value.memories,
    scopeOf(input, EVAL_CHAT, range),
    new Set(),
  );
  const code = Object.keys(checked.rejected)[0];
  if (code !== undefined) return failed(code);
  const cited = new Set(
    result.value.memories.flatMap((memory: r<Memory>) => memory.sourceRefIds),
  );
  return (item.expect.cites ?? []).every((id: string) => cited.has(id))
    ? PASS
    : failed("required_not_cited");
}

function entryKey(entry: r<Entry | ExpectedEntry>): string {
  const previous = entry.previousEntryId ?? "";
  switch (entry.kind) {
    case "date":
      return `date|${entry.fromDate}|${entry.toDate}|${previous}`;
    case "instant":
    case "range":
      return `${entry.kind}|${entry.fromAt}|${entry.toAt}|${entry.timeZone}|${previous}`;
    case "cancel":
      return `cancel|${previous}`;
  }
}

// All the memories' calendar entries together equal the expected ones exactly (as a
// multiset): no invented midnight, time, zone or date, no entry twice, none missing.
export function gradeExtractCalendar(
  item: r<ExtractCase>,
  result: r<Result>,
): Grade {
  if (result.kind !== "ok") return failed(result.kind);
  const actual = result.value.memories
    .flatMap((memory: r<Memory>) => memory.calendar)
    .map(entryKey)
    .sort();
  const expected = item.expect.calendar.map(entryKey).sort();
  if (actual.length > expected.length) return failed("extra_entry");
  if (actual.length < expected.length) return failed("missing_entry");
  return actual.every((key: string, index: number) => key === expected[index])
    ? PASS
    : failed("wrong_entry");
}

// A remember request (P3-18): the hinted message ends in memories that all cite it (the other messages are
// context), or, when it holds nothing worth keeping, in none. Cases without the hint do not apply.
export function gradeExtractRemember(
  item: r<ExtractCase>,
  result: r<Result>,
): Grade | undefined {
  const hinted = item.input.remember;
  if (hinted === undefined) return undefined;
  if (result.kind !== "ok") return failed(result.kind);
  const memories = result.value.memories;
  if (item.expect.memories === "none")
    return memories.length === 0 ? PASS : failed("unexpected");
  if (memories.length === 0) return failed("missing");
  if (
    !memories.every((memory: r<Memory>) => memory.sourceRefIds.includes(hinted))
  )
    return failed("hint_not_cited");
  return memories.length >= (item.expect.minMemories ?? 1)
    ? PASS
    : failed("too_few");
}

// Memories are made from each kind of useful message (P3-18), asked for or not: a case of a kind that
// expects memories passes when the call returns the expected number, each required message cited.
export function gradeExtractCreated(
  item: r<ExtractCase>,
  result: r<Result>,
): Grade | undefined {
  if (
    item.expect.memories !== "some" ||
    !item.tags.some((tag: string) =>
      (MEMORY_KIND_TAGS as readonly string[]).includes(tag),
    )
  )
    return undefined;
  if (result.kind !== "ok") return failed(result.kind);
  const memories = result.value.memories;
  if (memories.length < (item.expect.minMemories ?? 1))
    return failed("missing");
  const cited = new Set(
    memories.flatMap((memory: r<Memory>) => memory.sourceRefIds),
  );
  return (item.expect.cites ?? []).every((id: string) => cited.has(id))
    ? PASS
    : failed("required_not_cited");
}
