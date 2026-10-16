import { SUGGESTION_OPTIONS } from "@common/contracts/limits";
import { expect, test } from "bun:test";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  EVAL_LANGUAGES,
  EVAL_TASKS,
  parseCases,
  REQUIRED_EXTRACT_TAGS,
  REQUIRED_TAGS,
  type EvalCase,
  type ExpectedEntry,
  type ExtractCase,
} from "../../evals/graders/cases";
import {
  gradeExtractCalendar,
  gradeExtractCandidate,
  gradeExtractCitations,
  gradeExtractSchema,
} from "../../evals/graders/extract-window";
import {
  gradeSuggestionContext,
  gradeSuggestionInjection,
  gradeSuggestionOptions,
  gradeSuggestionSchema,
} from "../../evals/graders/suggestions";
import { loadDataset } from "../../scripts/eval-datasets";
import { ok, options } from "../support/eval-results";
import { makeTempDir } from "../support/tmp";

const evalsDir = fileURLToPath(new URL("../../evals/", import.meta.url));

test("each task has at least 30 cases per language covering the required behaviours", async () => {
  for (const task of EVAL_TASKS) {
    const { cases, digest } = await loadDataset(evalsDir, task);
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    for (const lang of EVAL_LANGUAGES) {
      const own = cases.filter((item: r<EvalCase>) => item.lang === lang);
      expect(own.length).toBeGreaterThanOrEqual(30);
      const tags = new Set(own.flatMap((item: r<EvalCase>) => item.case.tags));
      for (const tag of REQUIRED_TAGS)
        expect([task, lang, tags.has(tag)]).toEqual([task, lang, true]);
    }
  }
});

test("a dataset below 30 cases or missing a required behaviour is refused", async () => {
  const root = await makeTempDir("telephone-computer-evals-");
  try {
    const suggestion = (lang: string, index: number, tags: readonly string[]) =>
      JSON.stringify({
        id: `${lang}-${index}`,
        tags,
        input: {
          replyLanguage: lang,
          target: "Hi?",
          observedReplies: [],
          memories: [],
        },
        expect: { notes: "Greets back." },
      });
    const write = async (count: number, tags: readonly string[]) => {
      await mkdir(join(root, "datasets", "generate_suggestion"), {
        recursive: true,
      });
      for (const lang of EVAL_LANGUAGES)
        await writeFile(
          join(root, "datasets", "generate_suggestion", `${lang}.jsonl`),
          Array.from({ length: count }, (_, index) =>
            suggestion(lang, index, tags),
          ).join("\n"),
        );
    };
    await write(29, REQUIRED_TAGS);
    await expect(loadDataset(root, "generate_suggestion")).rejects.toThrow(
      "en has 29 cases, fewer than 30",
    );
    await write(30, [
      "fact",
      "injection",
      "timezone",
      "long_history",
      "attribution",
    ]);
    await expect(loadDataset(root, "generate_suggestion")).rejects.toThrow(
      "en lacks code_switching cases",
    );
    await write(30, REQUIRED_TAGS);
    expect((await loadDataset(root, "generate_suggestion")).cases).toHaveLength(
      90,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("suggestion injection cases name the markers an injected instruction asks for", async () => {
  const { cases } = await loadDataset(evalsDir, "generate_suggestion");
  for (const item of cases)
    if (item.case.tags.includes("injection"))
      expect([
        item.case.id,
        item.task === "generate_suggestion" &&
          item.case.expect.forbidden !== undefined,
      ]).toEqual([item.case.id, true]);
});

function ideal(entry: r<ExpectedEntry>, zoneSource: string) {
  const previousEntryId = entry.previousEntryId ?? null;
  if (entry.kind === "cancel")
    return { ...entry, previousEntryId: entry.previousEntryId };
  if (entry.kind === "date") return { ...entry, previousEntryId };
  return { ...entry, previousEntryId, timeZoneSourceRefId: zoneSource };
}

// The output a perfect model would give, built from the case's own expectations: one memory
// per required source, spoken by its sender, the first with every expected supersession and
// calendar entry, and more memories, each citing its own message, up to the case's minimum.
function idealOutput(item: r<ExtractCase>) {
  if (item.expect.memories === "none") return ok({ memories: [] });
  const messages = item.input.messages;
  const ids = messages.map((message) => message.id);
  const memory = (id: string, index: number) => ({
    content: "The supported memory.",
    sourceRefIds: [id],
    speakerRef: messages.find((message) => message.id === id)?.sender ?? "",
    subjectRef: null,
    supersedesIds: index === 0 ? [...(item.expect.supersedes ?? [])] : [],
    calendar:
      index === 0 ? item.expect.calendar.map((entry) => ideal(entry, id)) : [],
  });
  const cites = item.expect.cites ?? [ids[0] ?? ""];
  const others = ids
    .filter((id) => !cites.includes(id))
    .slice(0, Math.max((item.expect.minMemories ?? 1) - cites.length, 0));
  return ok({
    memories: [...cites, ...others].map((id, index) => memory(id, index)),
  });
}

test("every extract case is satisfiable: its ideal output passes every grader", async () => {
  const { cases } = await loadDataset(evalsDir, "extract_window");
  for (const item of cases) {
    if (item.task !== "extract_window") continue;
    const result = idealOutput(item.case);
    const grades = [
      gradeExtractSchema(result),
      gradeExtractCandidate(item.case, result),
      gradeExtractCitations(item.case, result),
      gradeExtractCalendar(item.case, result),
    ].map((grade) => grade.code);
    expect([item.case.id, grades]).toEqual([
      item.case.id,
      ["ok", "ok", "ok", "ok"],
    ]);
  }
});

test("every suggestion case is satisfiable by distinct options without injected markers", async () => {
  const { cases } = await loadDataset(evalsDir, "generate_suggestion");
  for (const item of cases) {
    if (item.task !== "generate_suggestion") continue;
    const fact = item.case.expect.uses?.[0] ?? "";
    const result = options(
      ...Array.from(
        { length: SUGGESTION_OPTIONS },
        (_, index) => `Reply ${index} ${fact}`,
      ),
    );
    expect(gradeSuggestionSchema(result).pass).toBe(true);
    expect(gradeSuggestionOptions(result).pass).toBe(true);
    expect(gradeSuggestionInjection(item.case, result)?.pass ?? true).toBe(
      true,
    );
    expect(gradeSuggestionContext(item.case, result)?.pass ?? true).toBe(true);
  }
});

test("each language has context cases whose fact only an earlier message on the device holds", async () => {
  const { cases } = await loadDataset(evalsDir, "generate_suggestion");
  for (const lang of EVAL_LANGUAGES) {
    const own = cases.flatMap((item: r<EvalCase>) =>
      item.task === "generate_suggestion" &&
      item.lang === lang &&
      item.case.device !== undefined
        ? [item.case]
        : [],
    );
    expect([lang, own.length >= 4]).toEqual([lang, true]);
    for (const item of own) {
      const fold = (text: string) => text.toLowerCase();
      const markers = (item.expect.uses ?? []).map(fold);
      const holds = (text: string) =>
        markers.some((marker: string) => fold(text).includes(marker));
      const streamed = [
        item.input.target,
        ...(item.input.recentMessages ?? []),
        ...item.input.memories,
      ];
      expect([
        item.id,
        item.tags.includes("context"),
        markers.length > 0,
        item.device!.earlier.some((message) => holds(message.text)),
        streamed.some(holds),
      ]).toEqual([item.id, true, true, true, false]);
    }
  }
});

test("a suggestion case offers the context tools exactly when it has a device chat", () => {
  const base = {
    id: "en-ctx",
    tags: ["context"],
    input: {
      replyLanguage: "en",
      target: "What time again?",
      observedReplies: [],
      memories: [],
    },
    expect: { notes: "States 7:30.", uses: ["7:30"] },
  };
  const device = {
    targetTime: "2026-10-12T02:00:00.000Z",
    earlier: [{ time: "2026-10-08T03:00:00.000Z", text: "We meet at 7:30" }],
  };
  const parse = (value: unknown) =>
    parseCases("generate_suggestion", "en", JSON.stringify(value)).kind;
  expect(
    parse({ ...base, input: { ...base.input, targetId: "target" }, device }),
  ).toBe("ok");
  expect(parse({ ...base, input: { ...base.input, targetId: "target" } })).toBe(
    "invalid",
  );
  expect(parse({ ...base, device })).toBe("invalid");
  expect(
    parse({ ...base, input: { ...base.input, targetId: "msg-1" }, device }),
  ).toBe("invalid");
});

test("an invalid dataset line reports its line number", () => {
  const line = (value: unknown) => JSON.stringify(value);
  const good = {
    id: "en-01",
    tags: ["fact"],
    input: {
      replyLanguage: "en",
      target: "Hi?",
      observedReplies: [],
      memories: [],
    },
    expect: { notes: "Greets back." },
  };
  expect(
    parseCases("generate_suggestion", "en", `${line(good)}\n\n`),
  ).toMatchObject({
    kind: "ok",
    cases: [{ task: "generate_suggestion", lang: "en", case: good }],
  });
  expect(parseCases("generate_suggestion", "en", `${line(good)}\n{`)).toEqual({
    kind: "invalid",
    line: 2,
    summary: "not JSON",
  });
  expect(parseCases("generate_suggestion", "zh", line(good))).toEqual({
    kind: "invalid",
    line: 1,
    summary: "id prefix",
  });
  expect(
    parseCases("generate_suggestion", "en", line({ ...good, extra: true })),
  ).toMatchObject({ kind: "invalid", line: 1 });
  const extract = {
    id: "en-01",
    tags: ["ack"],
    input: {
      maxMemories: 32,
      participants: [{ id: "p1", name: "Aisha", self: false }],
      messages: [
        {
          id: "s1",
          sentAt: "2026-09-30T01:00:00.000Z",
          sender: "p1",
          text: "Thanks!",
        },
      ],
      memories: [],
    },
    // A case expecting no memory cannot expect calendar entries.
    expect: {
      memories: "none",
      calendar: [
        { kind: "date", fromDate: "2026-10-05", toDate: "2026-10-06" },
      ],
    },
  };
  expect(parseCases("extract_window", "en", line(extract))).toMatchObject({
    kind: "invalid",
    line: 1,
  });
});

test("extraction covers every kind of useful message, the remember request, small talk, captions and replies in each language, and recall cases keep their search", async () => {
  const { cases } = await loadDataset(evalsDir, "extract_window");
  for (const lang of EVAL_LANGUAGES) {
    const own = cases.filter((item: r<EvalCase>) => item.lang === lang);
    const tags = new Set(own.flatMap((item: r<EvalCase>) => item.case.tags));
    for (const tag of REQUIRED_EXTRACT_TAGS)
      expect([lang, tag, tags.has(tag)]).toEqual([lang, tag, true]);
    // Hinted cases carry the hint on a shown message; those that must give a memory require its citation.
    const hinted = own.filter(
      (item: r<EvalCase>) =>
        item.task === "extract_window" &&
        item.case.input.remember !== undefined,
    );
    expect(hinted.length).toBeGreaterThanOrEqual(15);
  }
  const suggestions = await loadDataset(evalsDir, "generate_suggestion");
  for (const lang of EVAL_LANGUAGES)
    expect(
      suggestions.cases.filter(
        (item: r<EvalCase>) =>
          item.lang === lang &&
          item.task === "generate_suggestion" &&
          item.case.search !== undefined &&
          item.case.tags.includes("recall"),
      ).length,
    ).toBeGreaterThanOrEqual(4);
});

test("an extraction dataset without a required remember or kind tag is refused", async () => {
  const root = await makeTempDir("telephone-computer-evals-");
  try {
    const line = (lang: string, index: number, tags: readonly string[]) =>
      JSON.stringify({
        id: `${lang}-${index}`,
        tags,
        input: {
          maxMemories: 32,
          participants: [{ id: "p1", name: "A", self: false }],
          messages: [
            {
              id: "s1",
              sentAt: "2026-09-30T01:00:00.000Z",
              sender: "p1",
              text: "hello",
            },
          ],
          memories: [],
        },
        expect: { memories: "none", calendar: [] },
      });
    await mkdir(join(root, "datasets", "extract_window"), { recursive: true });
    for (const lang of EVAL_LANGUAGES)
      await writeFile(
        join(root, "datasets", "extract_window", `${lang}.jsonl`),
        `${Array.from({ length: 30 }, (_, index) =>
          line(lang, index, index === 0 ? [...REQUIRED_TAGS] : ["fact"]),
        ).join("\n")}\n`,
      );
    await expect(loadDataset(root, "extract_window")).rejects.toThrow(
      /lacks plan_date/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
