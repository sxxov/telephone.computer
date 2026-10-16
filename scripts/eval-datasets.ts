import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  EVAL_LANGUAGES,
  parseCases,
  REQUIRED_EXTRACT_TAGS,
  REQUIRED_TAGS,
  type EvalCase,
  type EvalLanguage,
  type EvalTask,
} from "../evals/graders/cases.js";

// Each language keeps at least 30 cases per task, so one case moves a rate by about 3%.
const MIN_CASES_PER_LANGUAGE = 30;

function coverageProblem(
  cases: r<readonly EvalCase[]>,
  lang: EvalLanguage,
  task: EvalTask,
): string | undefined {
  const own = cases.filter((item: r<EvalCase>) => item.lang === lang);
  if (own.length < MIN_CASES_PER_LANGUAGE)
    return `${lang} has ${own.length} cases, fewer than ${MIN_CASES_PER_LANGUAGE}`;
  const tags = new Set(own.flatMap((item: r<EvalCase>) => item.case.tags));
  // Extraction also covers every kind of useful message and the remember request (P3-18).
  const required: readonly string[] =
    task === "extract_window"
      ? [...REQUIRED_TAGS, ...REQUIRED_EXTRACT_TAGS]
      : REQUIRED_TAGS;
  const missing = required.filter((tag: string) => !tags.has(tag));
  return missing.length === 0
    ? undefined
    : `${lang} lacks ${missing.join(", ")} cases`;
}

// Reads evals/datasets/<task>/<lang>.jsonl for every language. The digest names the exact
// dataset a run or baseline measured.
export async function loadDataset(
  evalsDir: string,
  task: EvalTask,
): Promise<{ cases: EvalCase[]; digest: string }> {
  const hash = createHash("sha256");
  const cases: EvalCase[] = [];
  for (const lang of EVAL_LANGUAGES) {
    const path = join(evalsDir, "datasets", task, `${lang}.jsonl`);
    const text = await readFile(path, "utf8");
    hash.update(`${task}/${lang}\n`).update(text);
    const parsed = parseCases(task, lang, text);
    if (parsed.kind === "invalid")
      throw new Error(`${path}:${parsed.line}: ${parsed.summary}`);
    cases.push(...parsed.cases);
  }
  const ids = new Set(cases.map((item: r<EvalCase>) => item.case.id));
  if (ids.size !== cases.length) throw new Error(`${task}: duplicate case id`);
  for (const lang of EVAL_LANGUAGES) {
    const problem = coverageProblem(cases, lang, task);
    if (problem !== undefined) throw new Error(`${task}: ${problem}`);
  }
  return { cases, digest: hash.digest("hex") };
}
