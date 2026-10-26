import { LLM_ERROR_BODY_BYTES } from "./limits";
import { readJson } from "./openai";

// OpenAI answers a refused request with 429 for a rate limit and for a spend limit alike, and tells them apart
// only in the JSON body's `error.code` and `error.type`. A rate limit passes in seconds; a spend limit lasts until
// someone raises it or the month turns, so retrying it does nothing. These are the codes OpenAI documents for a
// limit on spend ("Troubleshooting API rate limits and 429 errors", help.openai.com/en/articles/5955604).
const SPEND_CODES: ReadonlySet<string> = new Set([
  "insufficient_quota",
  "credit_balance_exhausted",
]);
// `project_spend_limit_exceeded`, `organization_spend_limit_exceeded`, `organization_usage_limit_exceeded`, and the
// same shape for a limit OpenAI adds later.
const SPEND_PATTERN = /^[a-z][a-z0-9_]{0,48}_(?:spend|usage)_limit_exceeded$/;

function isSpendLimit(code: unknown): code is string {
  return (
    typeof code === "string" &&
    (SPEND_CODES.has(code) || SPEND_PATTERN.test(code))
  );
}

/**
 * The code of a spend limit in a 429 answer, or undefined for a plain rate limit. Reads at most
 * `LLM_ERROR_BODY_BYTES` of the body and consumes it. Only a code that is one of the known limit codes is
 * returned, so the result is a fixed identifier that is safe to log and never OpenAI's message text.
 */
export async function spendLimitCode(
  response: Response,
): Promise<string | undefined> {
  let body: Awaited<ReturnType<typeof readJson>>;
  try {
    body = await readJson(response, LLM_ERROR_BODY_BYTES);
  } catch (error) {
    // A connection that drops while the error body is read leaves a plain rate limit, which is retried.
    if (error instanceof TypeError || error instanceof DOMException)
      return undefined;
    throw error;
  }
  if (body.kind !== "json") return undefined;
  const detail = (body.value as { error?: unknown } | null)?.error;
  if (typeof detail !== "object" || detail === null) return undefined;
  const { code, type } = detail as { code?: unknown; type?: unknown };
  return [code, type].find(isSpendLimit);
}
