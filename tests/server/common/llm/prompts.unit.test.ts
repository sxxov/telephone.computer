import { createLlmGateway } from "@server/common/llm/gateway";
import { loadPrompts } from "@server/common/llm/prompts";
import { STRUCTURED_TASKS } from "@server/common/llm/tasks";
import { createLogger } from "@server/common/platform/logger";
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createManualClock } from "../../../support/clock";

const promptFile = (id: string) =>
  new URL(
    `../../../../packages/server/common/llm/prompts/${id}.md`,
    import.meta.url,
  );

test("each task has a prompt whose revision is the first 12 hex of its file's SHA-256", () => {
  const prompts = loadPrompts();
  expect([...prompts.keys()].sort()).toEqual([
    "classify_replyability",
    "describe_media",
    "extract_window",
    "generate_suggestion",
    "judge_refinement",
    "judge_suggestions",
    "refine_suggestion",
  ]);
  for (const [id, prompt] of prompts) {
    const bytes = readFileSync(promptFile(id));
    expect(prompt.revision).toBe(
      createHash("sha256").update(bytes).digest("hex").slice(0, 12),
    );
    expect(prompt.revision).toMatch(/^[0-9a-f]{12}$/);
    expect(prompt.text).toBe(bytes.toString("utf8").trim());
  }
  const revisions = [...prompts.values()].map((prompt) => prompt.revision);
  expect(new Set(revisions).size).toBe(revisions.length);
});

test("prompt revisions are stable across loads", () => {
  const first = loadPrompts();
  const second = loadPrompts();
  for (const [id, prompt] of first)
    expect(second.get(id)?.revision).toBe(prompt.revision);
});

test("the gateway names the model and prompt revision a task's calls use", () => {
  const gateway = createLlmGateway(
    "test-key",
    async () => new Response(null, { status: 500 }),
    createManualClock(0),
    createLogger({ service: "test", strict: true, sink: () => undefined }),
  );
  expect(gateway.revision("extract_window")).toEqual({
    model: STRUCTURED_TASKS.extract_window.model,
    promptRev: loadPrompts().get("extract_window")!.revision,
  });
});
