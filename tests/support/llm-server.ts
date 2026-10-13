import type { ExtractWindowInput } from "@server/common/memory/extract";
import { type } from "arktype";
import { syntheticVector } from "./embedder-fake";
import { textOutput } from "./llm-fake";

// A fake OpenAI endpoint on loopback for worker processes: embeddings get
// synthetic vectors, extraction gets whatever the test's answer returns for
// the window's input. Workers reach it through LLM_BASE_URL, as they would
// reach the provider; nothing here is a real model.

const EmbeddingsRequest = type({
  model: "string",
  input: "string[]",
  dimensions: "number.integer > 0",
});
const ResponsesRequest = type({
  model: "string",
  input: type({ role: "string", content: "string" }).array().atLeastLength(2),
  text: { format: { name: "string" } },
});

/** What the fake answers one extraction call with: the model's `{ memories }` object. */
export type ExtractAnswer = (input: r<ExtractWindowInput>) => unknown;
type Recorded =
  | { task: "embed"; texts: string[] }
  | {
      task: "extract_window";
      input: ExtractWindowInput;
    };

/** No memories for any window. */
export const NO_MEMORIES: ExtractAnswer = () => ({ memories: [] });

function embeddings(body: r<typeof EmbeddingsRequest.infer>): Response {
  return Response.json({
    object: "list",
    model: body.model,
    data: body.input.map((text, index) => ({
      object: "embedding",
      index,
      embedding: syntheticVector(text, body.dimensions),
    })),
    usage: {
      prompt_tokens: body.input.length * 8,
      total_tokens: body.input.length * 8,
    },
  });
}

/** Starts the fake on 127.0.0.1; `answer` decides each extraction call's output. */
export function startFakeLlm(answer: ExtractAnswer = NO_MEMORIES) {
  const calls: Recorded[] = [];
  const state = { answer };
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request: Request) => {
      const path = new URL(request.url).pathname;
      if (path === "/v1/embeddings") {
        const body = EmbeddingsRequest.assert(await request.json());
        calls.push({ task: "embed", texts: [...body.input] });
        return embeddings(body);
      }
      if (path !== "/v1/responses") return new Response(null, { status: 404 });
      const body = ResponsesRequest.assert(await request.json());
      if (body.text.format.name !== "window_memories_v1")
        return new Response(null, { status: 400 });
      const input = JSON.parse(body.input[1]!.content) as ExtractWindowInput;
      calls.push({ task: "extract_window", input });
      return Response.json(textOutput(state.answer(input)));
    },
  });
  return {
    baseUrl: `http://127.0.0.1:${server.port}/v1/`,
    apiKey: "synthetic-openai-key",
    calls,
    /** Changes how later extraction calls are answered. */
    answer(next: ExtractAnswer): void {
      state.answer = next;
    },
    stop: () => server.stop(true),
  };
}
export type FakeLlm = ReturnType<typeof startFakeLlm>;
