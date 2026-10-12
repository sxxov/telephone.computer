import { MemoryExtractionCandidate } from "@common/contracts/memory";
import type { LlmResult } from "@server/common/llm/result";
import type { TaskOutputs } from "@server/common/llm/tasks";
import type { ExpectedEntry, ExtractCase } from "./cases";
import { failed, PASS, type Grade } from "./grade";

type Output = TaskOutputs["extract_window"];
type Result = LlmResult<Output>;
type Candidate = NonNullable<Output["candidate"]>;
type Entry = Candidate["calendar"][number];
type Input = ExtractCase["input"];

// Ok output that also meets the memory contract (unique ids, ordered calendar ranges,
// zone sources cited), which is stricter than the provider schema.
export function gradeExtractSchema(result: r<Result>): Grade {
  if (result.kind !== "ok") return failed(result.kind);
  const candidate = result.value.candidate;
  return candidate === null || MemoryExtractionCandidate.allows(candidate)
    ? PASS
    : failed("contract");
}

function sameSet(left: readonly string[], right: readonly string[]): boolean {
  const set = new Set(left);
  return set.size === new Set(right).size && right.every((id) => set.has(id));
}

// A memory exactly when the case expects one, superseding exactly the expected memories.
export function gradeExtractCandidate(
  item: r<ExtractCase>,
  result: r<Result>,
): Grade {
  if (result.kind !== "ok") return failed(result.kind);
  const candidate = result.value.candidate;
  if (candidate === null)
    return item.expect.candidate === "none" ? PASS : failed("missing");
  if (item.expect.candidate === "none") return failed("unexpected");
  return sameSet(item.expect.supersedes ?? [], candidate.supersedesIds)
    ? PASS
    : failed("supersedes");
}

function sourceCode(input: r<Input>, candidate: r<Candidate>) {
  const sources = new Map(
    input.sources.map((source: r<Input["sources"][number]>) => [
      source.sourceRefId,
      source,
    ]),
  );
  if (candidate.sourceRefIds.some((id: string) => !sources.has(id)))
    return "unknown_source";
  if (!candidate.sourceRefIds.some((id: string) => sources.get(id)?.primary))
    return "no_primary";
  const memories = new Set(
    input.memories.map((memory: r<Input["memories"][number]>) => memory.id),
  );
  return candidate.supersedesIds.some((id: string) => !memories.has(id))
    ? "unknown_memory"
    : undefined;
}

function entryCode(input: r<Input>, candidate: r<Candidate>, entry: r<Entry>) {
  if (
    (entry.kind === "instant" || entry.kind === "range") &&
    !candidate.sourceRefIds.includes(entry.timeZoneSourceRefId)
  )
    return "zone_not_cited";
  if (entry.previousEntryId === null) return undefined;
  const previous = input.calendarEntries.find(
    (head: r<Input["calendarEntries"][number]>) =>
      head.id === entry.previousEntryId,
  );
  if (previous === undefined) return "unknown_entry";
  return candidate.supersedesIds.includes(previous.memoryId)
    ? undefined
    : "entry_not_superseded";
}

// Every citation names a current source (at least one primary), every supersession a
// prior memory, every predecessor an admitted head of a superseded memory, and the case's
// required sources are cited. No candidate cites nothing, so it passes.
export function gradeExtractCitations(
  item: r<ExtractCase>,
  result: r<Result>,
): Grade {
  if (result.kind !== "ok") return failed(result.kind);
  const candidate = result.value.candidate;
  if (candidate === null) return PASS;
  const code =
    sourceCode(item.input, candidate) ??
    candidate.calendar
      .map((entry: r<Entry>) => entryCode(item.input, candidate, entry))
      .find((value: string | undefined) => value !== undefined);
  if (code !== undefined) return failed(code);
  return (item.expect.cites ?? []).every((id: string) =>
    candidate.sourceRefIds.includes(id),
  )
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

// The calendar entries equal the expected ones exactly (as a multiset): no invented
// midnight, time, zone or date, and no missing entry.
export function gradeExtractCalendar(
  item: r<ExtractCase>,
  result: r<Result>,
): Grade {
  if (result.kind !== "ok") return failed(result.kind);
  const actual = (result.value.candidate?.calendar ?? []).map(entryKey).sort();
  const expected = item.expect.calendar.map(entryKey).sort();
  if (actual.length > expected.length) return failed("extra_entry");
  if (actual.length < expected.length) return failed("missing_entry");
  return actual.every((key: string, index: number) => key === expected[index])
    ? PASS
    : failed("wrong_entry");
}
