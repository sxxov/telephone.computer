import type { ExtractWindowInput } from "@server/common/memory/extract";
import { type } from "arktype";
import { syntheticVector } from "./embedder-fake";
import { textOutput } from "./llm-fake";

// A fake OpenAI endpoint on loopback for worker processes: embeddings get
// synthetic vectors, extraction gets whatever the test's answer returns for
// the window's input, and transcription and image text get the test's media
// answer. Workers reach it through LLM_BASE_URL, as they would reach the
// provider; nothing here is a real model.

const EmbeddingsRequest = type({
  model: "string",
  input: "string[]",
  dimensions: "number.integer > 0",
});
const ResponsesRequest = type({
  model: "string",
  input: type({ role: "string", content: "unknown" }).array().atLeastLength(2),
  text: { format: { name: "string" } },
});
const ImageContent = type([{ image_url: /^data:image\/[a-z]+;base64,/ }]);

/**
 * What the fake answers one extraction call with: the model's `{ memories }`
 * object, or a promise of it (a test can act while the call is open).
 */
export type ExtractAnswer = (input: r<ExtractWindowInput>) => unknown;
/** The text a transcription or image call returns for the media's bytes. */
type MediaAnswer = (bytes: r<Uint8Array>) => string;
type Recorded =
  | { task: "embed"; texts: string[] }
  | {
      task: "extract_window";
      input: ExtractWindowInput;
    }
  | { task: "transcribe" | "describe_media"; bytes: number };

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

/** The audio a transcription request uploads; usage is in tokens, so the worker's measured duration prices it. */
async function transcription(request: Request, answer: MediaAnswer) {
  const [file] = (await request.formData()).getAll("file");
  if (!(file instanceof Blob)) return new Response(null, { status: 400 });
  const bytes = new Uint8Array(await file.arrayBuffer());
  return {
    bytes: bytes.byteLength,
    response: Response.json({
      text: answer(bytes),
      usage: {
        type: "tokens",
        input_tokens: 10,
        output_tokens: 5,
        total_tokens: 15,
      },
    }),
  };
}

/** One structured call: extraction answers memories, describe_media the image's text. */
async function structured(
  body: r<typeof ResponsesRequest.infer>,
  state: r<{ answer: ExtractAnswer; describe: MediaAnswer }>,
  calls: wr<Recorded[]>,
): Promise<Response> {
  const content = body.input[1]!.content;
  if (body.text.format.name === "media_text_v1") {
    const [image] = ImageContent.assert(content);
    const bytes = Buffer.from(image.image_url.split(",")[1]!, "base64");
    calls.push({ task: "describe_media", bytes: bytes.byteLength });
    return Response.json(textOutput({ text: state.describe(bytes) }));
  }
  if (
    body.text.format.name !== "window_memories_v1" ||
    typeof content !== "string"
  )
    return new Response(null, { status: 400 });
  const input = JSON.parse(content) as ExtractWindowInput;
  calls.push({ task: "extract_window", input });
  return Response.json(textOutput(await state.answer(input)));
}

/** Starts the fake on 127.0.0.1; `answer` decides each extraction call's output. */
export function startFakeLlm(answer: ExtractAnswer = NO_MEMORIES) {
  const calls: Recorded[] = [];
  const state: {
    answer: ExtractAnswer;
    transcribe: MediaAnswer;
    describe: MediaAnswer;
  } = {
    answer,
    transcribe: () => "Synthetic transcript.",
    describe: () => "SYNTHETIC TEXT",
  };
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
      if (path === "/v1/audio/transcriptions") {
        const answered = await transcription(request, state.transcribe);
        if (answered instanceof Response) return answered;
        calls.push({ task: "transcribe", bytes: answered.bytes });
        return answered.response;
      }
      if (path !== "/v1/responses") return new Response(null, { status: 404 });
      const body = ResponsesRequest.assert(await request.json());
      return structured(body, state, calls);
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
    /** Changes the text later transcription and image calls return. */
    media(next: r<{ transcribe?: MediaAnswer; describe?: MediaAnswer }>): void {
      if (next.transcribe !== undefined) state.transcribe = next.transcribe;
      if (next.describe !== undefined) state.describe = next.describe;
    },
    stop: () => server.stop(true),
  };
}
export type FakeLlm = ReturnType<typeof startFakeLlm>;
