import type { LlmBudgetReached } from "@common/contracts/http/errors";
import type { Context } from "hono";
import type { ApiEnvironment } from "../app";

/**
 * The 503 a request answers while OpenAI refuses calls for the project's spend limit (C141, C143): the contract's
 * body and a Retry-After, both naming `resetsAt`, when to ask again. The API keeps no record of the limit; the
 * refusal is OpenAI's, seen by this one request, or a job row's own wait.
 */
export function spendLimitRefusal(
  context: Context<ApiEnvironment>,
  now: number,
  resetsAt: number,
): Response {
  const body: LlmBudgetReached = {
    kind: "llm_budget_reached",
    resetsAt: new Date(resetsAt).toISOString(),
  };
  context.header(
    "retry-after",
    String(Math.max(1, Math.ceil((resetsAt - now) / 1000))),
  );
  return context.json(body, 503);
}
