import { type } from "arktype";
import { SUGGESTION_OPTIONS } from "@common/contracts/limits";
import type { LlmTransport } from "@server/common/llm/openai";

// `bun run eval --dry-run` answers every request with a fixed, schema-valid output, so the
// whole pipeline (datasets, gateway, graders, judge, thresholds, run file) runs offline
// and free. A request that offers tools first reads the messages before its target, so a
// context case's simulated device and the tool loop run too. Its scores say nothing about
// model quality.

const Message = type({ role: "string", content: "string" });
const RequestBody = type({
  model: "string",
  // The developer and user messages, then any earlier turns' items.
  input: type("unknown[]").atLeastLength(2),
  text: { format: { name: "string" } },
  "tool_choice?": "string",
});

// Usage shaped like a low-effort call: about 4 bytes per input token.
const OUTPUT_TOKENS = 300;
const REASONING_TOKENS = 200;

function judgedOptions(userContent: string): number {
  const input = JSON.parse(userContent) as { options?: unknown };
  return Array.isArray(input.options) ? input.options.length : 1;
}

// Every target answered, none replyable: a valid answer with no flags.
function unflagged(userContent: string) {
  const input = JSON.parse(userContent) as { targets?: unknown };
  const targets = Array.isArray(input.targets) ? input.targets : [];
  return {
    targets: targets.map((id: unknown) => ({ id, replyable: false })),
  };
}

function outputFor(schemaName: string, userContent: string): unknown {
  switch (schemaName) {
    case "reply_suggestion_options_v1":
      return {
        options: Array.from(
          { length: SUGGESTION_OPTIONS },
          (_: unknown, index: number) => ({
            text: `Dry run option ${index + 1}.`,
          }),
        ),
      };
    case "window_replyability_v1":
      return unflagged(userContent);
    // The legacy one-message classifier the replyability eval compares against.
    case "replyability_v1":
      return { replyable: false };
    case "refined_draft_v1":
      return { text: "Dry run revision." };
    case "refinement_score_v1":
      return { score: 5 };
    case "suggestion_scores_v1":
      return {
        scores: Array.from({ length: judgedOptions(userContent) }, () => 5),
        distinctness: 5,
      };
    default:
      return { memories: [] };
  }
}

// The first turn of a request that may call tools reads the 16 messages before its target.
function contextCall(userContent: string, input: readonly unknown[]) {
  const answered = input.some(
    (item: unknown) =>
      typeof item === "object" &&
      item !== null &&
      (item as { type?: unknown }).type === "function_call_output",
  );
  const { targetId } = JSON.parse(userContent) as { targetId?: unknown };
  if (answered || typeof targetId !== "string") return undefined;
  return {
    type: "function_call",
    id: "fc_dry_run",
    call_id: "call_dry_run",
    name: "context_neighbors",
    arguments: JSON.stringify({
      anchor: { messageId: targetId, partId: null, revisionId: null },
      direction: "before",
      limit: 16,
      continuation: null,
    }),
  };
}

// The embeddings endpoint: each text gets a fixed vector of the requested width, so recall cases'
// searches run offline too. The vectors say nothing about which memory a message is near.
const EmbeddingsBody = type({
  input: "string[]",
  dimensions: "number.integer > 0",
});

function embeddings(text: string): Response {
  const body = EmbeddingsBody(JSON.parse(text));
  if (body instanceof type.errors) return new Response("{}", { status: 400 });
  return Response.json({
    object: "list",
    model: "text-embedding-3-small",
    data: body.input.map((_: string, index: number) => ({
      object: "embedding",
      index,
      embedding: Array.from(
        { length: body.dimensions },
        (__: unknown, at: number) => ((index + at) % 7) + 1,
      ),
    })),
    usage: {
      prompt_tokens: Math.ceil(Buffer.byteLength(text, "utf8") / 4),
      total_tokens: Math.ceil(Buffer.byteLength(text, "utf8") / 4),
    },
  });
}

export const dryRunTransport: LlmTransport = async (request: Request) => {
  const text = await request.text();
  if (new URL(request.url).pathname.endsWith("/embeddings"))
    return embeddings(text);
  const body = RequestBody(JSON.parse(text));
  const user = Message(body instanceof type.errors ? null : body.input[1]);
  if (body instanceof type.errors || user instanceof type.errors)
    return new Response("{}", { status: 400 });
  const inputTokens = Math.ceil(Buffer.byteLength(text, "utf8") / 4);
  const call =
    body.tool_choice === "auto"
      ? contextCall(user.content, body.input)
      : undefined;
  const output = outputFor(body.text.format.name, user.content);
  return Response.json({
    object: "response",
    status: "completed",
    model: body.model,
    output: [
      call ?? {
        type: "message",
        id: "msg_dry_run",
        role: "assistant",
        status: "completed",
        content: [{ type: "output_text", text: JSON.stringify(output) }],
      },
    ],
    usage: {
      input_tokens: inputTokens,
      output_tokens: OUTPUT_TOKENS,
      total_tokens: inputTokens + OUTPUT_TOKENS,
      output_tokens_details: { reasoning_tokens: REASONING_TOKENS },
    },
  });
};
