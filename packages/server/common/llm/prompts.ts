import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const PROMPT_IDS = [
  "extract_window",
  "classify_replyability",
  "generate_suggestion",
  "refine_suggestion",
  "describe_media",
  "judge_suggestions",
  "judge_refinement",
] as const;

export type PromptId = (typeof PROMPT_IDS)[number];
export type Prompt = { id: PromptId; text: string; revision: string };

// A revision names the exact prompt file, so evals and extraction keys can cite it.
const REVISION_HEX_LENGTH = 12;

function loadPrompt(id: PromptId): Prompt {
  const bytes = readFileSync(new URL(`./prompts/${id}.md`, import.meta.url));
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes).trim();
  if (text.length === 0) throw new Error(`Prompt ${id} is empty`);
  return {
    id,
    text,
    revision: createHash("sha256")
      .update(bytes)
      .digest("hex")
      .slice(0, REVISION_HEX_LENGTH),
  };
}

// The gateway loads the registry; evals (P1-10) and extraction keys (P2-05) read revisions.
export function loadPrompts(): ReadonlyMap<PromptId, r<Prompt>> {
  return new Map(PROMPT_IDS.map((id: PromptId) => [id, loadPrompt(id)]));
}
