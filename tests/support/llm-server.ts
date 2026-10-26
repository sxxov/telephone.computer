import type { TaskInputs } from "@server/common/llm/tasks";
import type { ExtractWindowInput } from "@server/common/memory/extract";
import type { ClassifyReplyabilityInput } from "@server/common/suggest/replyability";
import { type } from "arktype";
import { syntheticVector } from "./embedder-fake";
import {
  reasoningItem,
  responsesJson,
  textOutput,
  toolCallItem,
} from "./llm-fake";

// A fake OpenAI endpoint on loopback for worker processes: embeddings get
// synthetic vectors, extraction and replyability get whatever the test's
// answers return for the window's input, and transcription and image text get
// the test's media answer. Workers reach it through LLM_BASE_URL, as they would reach the
// provider; nothing here is a real model.

const EmbeddingsRequest = type({
  model: "string",
  input: "string[]",
  dimensions: "number.integer > 0",
});
const ResponsesRequest = type({
  model: "string",
  // The developer and user messages, then any earlier turns' items.
  input: type("unknown[]").atLeastLength(2),
  text: { format: { name: "string" } },
  "tools?": type({ name: "string" }).array(),
  "tool_choice?": "string",
});
const UserMessage = type({ role: "'user'", content: "unknown" });
const ToolOutput = type({ type: "'function_call_output'", output: "string" });
const ImageContent = type([{ image_url: /^data:image\/[a-z]+;base64,/ }]);

/**
 * What the fake answers one extraction call with: the model's `{ memories }`
 * object, or a promise of it (a test can act while the call is open).
 */
export type ExtractAnswer = (input: r<ExtractWindowInput>) => unknown;
/** What the fake answers one replyability call with: the model's `{ targets }` object. */
export type ReplyabilityAnswer = (
  input: r<ClassifyReplyabilityInput>,
) => unknown;
/** One generate_suggestion request of a call: what it offers and the tool results so far. */
export type SuggestionTurn = {
  /** The tools the request offers; none for a window job's call. */
  tools: readonly string[];
  /** "auto" while the call may still use tools, "none" once its budget is spent. */
  toolChoice: string | undefined;
  /** The decoded output of every tool call so far, in order. */
  outputs: readonly unknown[];
};
/** A turn that calls tools instead of answering. */
export type ToolCalls = {
  kind: "tool_calls";
  calls: readonly { name: string; arguments: unknown }[];
};
/** What the fake answers one generate_suggestion request with: the model's `{ options }` object, or tool calls. */
export type SuggestionAnswer = (
  input: r<TaskInputs["generate_suggestion"]>,
  turn: r<SuggestionTurn>,
) => unknown;
/** What the fake answers one refine_suggestion call with: the model's `{ text }` object. */
export type RefineAnswer = (
  input: r<TaskInputs["refine_suggestion"]>,
) => unknown;
/** The text a transcription or image call returns for the media's bytes. */
type MediaAnswer = (bytes: r<Uint8Array>) => string;
type Recorded =
  | { task: "embed"; texts: string[] }
  | {
      task: "extract_window";
      input: ExtractWindowInput;
    }
  | {
      task: "classify_replyability";
      input: ClassifyReplyabilityInput;
    }
  | {
      task: "generate_suggestion";
      input: TaskInputs["generate_suggestion"];
      turn: SuggestionTurn;
    }
  | { task: "refine_suggestion"; input: TaskInputs["refine_suggestion"] }
  | { task: "transcribe" | "describe_media"; bytes: number };
type State = {
  answer: ExtractAnswer;
  replyability: ReplyabilityAnswer;
  suggestion: SuggestionAnswer;
  refine: RefineAnswer;
  transcribe: MediaAnswer;
  describe: MediaAnswer;
};

/** No memories for any window. */
export const NO_MEMORIES: ExtractAnswer = () => ({ memories: [] });
/** Every target answered, none replyable. */
export const NONE_REPLYABLE: ReplyabilityAnswer = (input) => ({
  targets: input.targets.map((id) => ({ id, replyable: false })),
});

/** Three distinct options naming the target, as a well-behaved model would answer. */
export const THREE_OPTIONS = (input: r<TaskInputs["generate_suggestion"]>) => ({
  options: [
    { text: `Yes: ${input.target}` },
    { text: "Let me check and get back to you" },
    { text: "Which one do you mean?" },
  ],
});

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

/** A revision that shows what it revised, as a well-behaved model's would. */
export const REVISED: RefineAnswer = (input) => ({
  text: `Revised (${input.instruction}): ${input.draft}`,
});

/** The request's tools, tool choice and tool results so far. */
function turnOf(body: r<typeof ResponsesRequest.infer>): SuggestionTurn {
  return {
    tools: (body.tools ?? []).map((tool) => tool.name),
    toolChoice: body.tool_choice,
    outputs: body.input.flatMap((item) => {
      const output = ToolOutput(item);
      return output instanceof type.errors
        ? []
        : [JSON.parse(output.output) as unknown];
    }),
  };
}

function suggestionResponse(answer: unknown): Response {
  const calls = (answer as Partial<ToolCalls>).kind === "tool_calls";
  if (!calls) return Response.json(textOutput(answer));
  return Response.json(
    responsesJson([
      reasoningItem,
      ...(answer as ToolCalls).calls.map((call, index) =>
        toolCallItem(
          `call_${index}`,
          call.name,
          JSON.stringify(call.arguments),
        ),
      ),
    ]),
  );
}

/**
 * One structured call: extraction answers memories, replyability its
 * targets, suggestions their options or tool calls, refinement its text,
 * describe_media the image's text.
 */
async function structured(
  body: r<typeof ResponsesRequest.infer>,
  state: r<State>,
  calls: wr<Recorded[]>,
): Promise<Response> {
  const content = UserMessage.assert(body.input[1]).content;
  if (body.text.format.name === "media_text_v1") {
    const [image] = ImageContent.assert(content);
    const bytes = Buffer.from(image.image_url.split(",")[1]!, "base64");
    calls.push({ task: "describe_media", bytes: bytes.byteLength });
    return Response.json(textOutput({ text: state.describe(bytes) }));
  }
  if (
    body.text.format.name === "window_replyability_v1" &&
    typeof content === "string"
  ) {
    const input = JSON.parse(content) as ClassifyReplyabilityInput;
    calls.push({ task: "classify_replyability", input });
    return Response.json(textOutput(state.replyability(input)));
  }
  if (
    body.text.format.name === "reply_suggestion_options_v1" &&
    typeof content === "string"
  ) {
    const input = JSON.parse(content) as TaskInputs["generate_suggestion"];
    const turn = turnOf(body);
    calls.push({ task: "generate_suggestion", input, turn });
    return suggestionResponse(state.suggestion(input, turn));
  }
  if (
    body.text.format.name === "refined_draft_v1" &&
    typeof content === "string"
  ) {
    const input = JSON.parse(content) as TaskInputs["refine_suggestion"];
    calls.push({ task: "refine_suggestion", input });
    return Response.json(textOutput(state.refine(input)));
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
export function startFakeLlm(
  answer: ExtractAnswer = NO_MEMORIES,
  replyability: ReplyabilityAnswer = NONE_REPLYABLE,
) {
  const calls: Recorded[] = [];
  // While `limited`, every request is refused the way OpenAI refuses a project over its spend limit (C141).
  const refusal = { limited: false, count: 0 };
  const state: State = {
    answer,
    replyability,
    suggestion: THREE_OPTIONS,
    refine: REVISED,
    transcribe: () => "Synthetic transcript.",
    describe: () => "SYNTHETIC TEXT",
  };
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request: Request) => {
      if (refusal.limited) {
        refusal.count += 1;
        return new Response(
          JSON.stringify({
            error: {
              message: "You exceeded your current quota.",
              type: "invalid_request_error",
              code: "project_spend_limit_exceeded",
            },
          }),
          { status: 429, headers: { "content-type": "application/json" } },
        );
      }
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
    /** Refuses every later request for the project's spend limit (429), or accepts them again. */
    limit(limited: boolean): void {
      refusal.limited = limited;
    },
    /** How many requests were refused for the spend limit. */
    get refusals(): number {
      return refusal.count;
    },
    /** Changes how later extraction calls are answered. */
    answer(next: ExtractAnswer): void {
      state.answer = next;
    },
    /** Changes how later replyability calls are answered. */
    answerReplyability(next: ReplyabilityAnswer): void {
      state.replyability = next;
    },
    /** Changes how later generate_suggestion calls are answered. */
    answerSuggestion(next: SuggestionAnswer): void {
      state.suggestion = next;
    },
    /** Changes how later refine_suggestion calls are answered. */
    answerRefine(next: RefineAnswer): void {
      state.refine = next;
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
