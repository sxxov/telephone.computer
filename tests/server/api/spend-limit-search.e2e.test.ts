import { LlmBudgetReached } from "@common/contracts/http/errors";
import { MemorySearchResult } from "@common/contracts/http/memory-search";
import { parseResponse } from "@common/contracts/parse-response";
import { LLM_SPEND_LIMIT_RETRY_MS } from "@server/api/limits";
import { createLlmGateway } from "@server/common/llm/gateway";
import type { LlmTransport } from "@server/common/llm/openai";
import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import { createLogger } from "@server/common/platform/logger";
import { systemClock } from "@server/common/platform/clock";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { embeddingsTransport } from "../../support/embedder-fake";
import {
  MEMBER_CHAT,
  startSearchWorld,
} from "../../support/memory-search-world";

// A request that reaches OpenAI itself meets the project's spend limit (C141, C143) with no record behind it: the
// memory search embeds the typed text, OpenAI refuses, and the request answers 503 `llm_budget_reached` with a
// short Retry-After. Every call asks OpenAI again, so the very next search after OpenAI accepts works.

const SPEND_LIMIT_BODY = JSON.stringify({
  error: {
    message: "You exceeded your current quota",
    type: "invalid_request_error",
    code: "project_spend_limit_exceeded",
  },
});
const openAi = { limited: false, sent: 0 };
const embeddings = embeddingsTransport();
const transport: LlmTransport = (request) => {
  openAi.sent += 1;
  return openAi.limited
    ? Promise.resolve(new Response(SPEND_LIMIT_BODY, { status: 429 }))
    : embeddings(request);
};

let world: Awaited<ReturnType<typeof startSearchWorld>>;
let session: Awaited<ReturnType<typeof world.api.session>>;

beforeAll(async () => {
  world = await startSearchWorld(
    () => [
      { user: 1, chatKey: MEMBER_CHAT, texts: ["Dentist booked for Monday"] },
    ],
    {
      embedder: createLlmGateway(
        "synthetic-openai-key",
        transport,
        systemClock,
        createLogger({ service: "test", strict: true, sink: () => undefined }),
        { embeddingDims: EMBEDDING_DIMS },
      ),
    },
  );
  session = await world.api.session(1);
}, 180_000);

afterAll(async () => {
  await world.api.cleanup();
});

async function search() {
  const response = await session("/v2/memories/search?q=Dentist");
  return {
    status: response.status,
    retryAfter: response.headers.get("retry-after"),
    body: (await response.json()) as unknown,
  };
}

test("a search OpenAI refuses for its spend limit answers 503 llm_budget_reached with a short Retry-After, keeps nothing, and the next search after OpenAI accepts works", async () => {
  openAi.limited = true;
  const before = openAi.sent;
  // OpenAI is asked on every call while it keeps refusing: no hold, no cache, nothing recorded.
  for (let call = 1; call <= 5; call++) {
    const refused = await search();
    expect(refused.status).toBe(503);
    expect(refused.retryAfter).toBe(String(LLM_SPEND_LIMIT_RETRY_MS / 1000));
    const body = parseResponse(LlmBudgetReached, refused.body);
    expect(body).toEqual({
      kind: "llm_budget_reached",
      resetsAt: new Date(
        world.api.clock.now() + LLM_SPEND_LIMIT_RETRY_MS,
      ).toISOString(),
    });
    expect(openAi.sent).toBe(before + call);
  }
  // A refusal spent nothing: no embedding row in the ledger.
  expect(await world.searchUsage(1)).toEqual([]);
  // The contract the app reads is the one the route answers.
  expect(
    parseResponse(MemorySearchResult, (await search()).body),
  ).toMatchObject({ kind: "llm_budget_reached" });

  // The limit is raised: the very next search is answered, with no step in between.
  openAi.limited = false;
  const accepted = await search();
  expect(accepted.status).toBe(200);
  expect(accepted.body).toMatchObject({ kind: "memories" });
  expect(await world.searchUsage(1)).toHaveLength(1);
}, 60_000);
