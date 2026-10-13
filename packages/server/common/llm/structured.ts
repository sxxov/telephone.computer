import { AppError } from "@server/common/platform/errors";
import { reservedTokenCostMicros } from "./costs";
import { dispatch, type DispatchContext, type DispatchState } from "./dispatch";
import { LLM_MAX_RESPONSE_BYTES, LLM_MAX_TOOL_OUTPUT_BYTES } from "./limits";
import {
  decodeJson,
  openAiRequest,
  parseResponsesTurn,
  readJson,
  type FunctionCall,
  type ResponsesTurn,
} from "./openai";
import type { Prompt, PromptId } from "./prompts";
import {
  addUsage,
  NO_USAGE,
  tokenUsage,
  unknownUsage,
  type Outcome,
  type Usage,
} from "./result";
import {
  STRUCTURED_TASKS,
  type JsonObject,
  type JsonValue,
  type StructuredTask,
  type StructuredTaskId,
  type TaskInputs,
  type TaskOutputs,
} from "./tasks";
import { imageMessage, type ImageInput } from "./vision";

export type CallOptions = {
  tenantId: string;
  idempotencyKey: string;
  signal: AbortSignal;
};
export type ToolDefinition = {
  name: string;
  description: string;
  parameters: JsonObject;
};
type ToolCall = { name: string; arguments: unknown };
type ToolLoop = {
  definitions: readonly ToolDefinition[];
  // The caller's remaining call budget (CONTEXT_CALLS_PER_JOB for a worker job).
  maxCalls: number;
  onToolCall: (call: r<ToolCall>, signal: AbortSignal) => Promise<JsonValue>;
};
export type StructuredOptions = CallOptions & { tools?: ToolLoop };

export type GatewayContext = {
  apiKey: string;
  baseUrl: string;
  /** Vector width the embedding requests ask for and the responses must have. */
  embeddingDims: number;
  prompts: ReadonlyMap<PromptId, r<Prompt>>;
  dispatch: DispatchContext;
};

type Turn = Extract<ResponsesTurn, { kind: "message" | "tool_calls" }>;

function requestBody(
  config: r<StructuredTask<StructuredTaskId>>,
  input: r<readonly unknown[]>,
  tools: r<ToolLoop> | undefined,
  callsLeft: number,
): string {
  return JSON.stringify({
    model: config.model,
    store: false,
    background: false,
    reasoning: { effort: config.effort },
    max_output_tokens: config.maxOutputTokens,
    input,
    text: {
      format: {
        type: "json_schema",
        name: config.schemaName,
        strict: true,
        schema: config.schema,
      },
    },
    ...(tools === undefined
      ? {}
      : {
          tools: tools.definitions.map((tool: r<ToolDefinition>) => ({
            type: "function",
            name: tool.name,
            description: tool.description,
            parameters: tool.parameters,
            strict: true,
          })),
          // With the budget spent the model must answer instead of calling again.
          tool_choice: callsLeft > 0 ? "auto" : "none",
        }),
  });
}

async function readTurn(
  response: Response,
  config: r<StructuredTask<StructuredTaskId>>,
  reservedCostMicros: number,
): Promise<Outcome<Turn>> {
  const body = await readJson(response, LLM_MAX_RESPONSE_BYTES);
  if (body.kind !== "json")
    return {
      kind: "invalid_output",
      retryable: true,
      usage: unknownUsage(reservedCostMicros),
      code: body.kind,
    };
  const turn = parseResponsesTurn(body.value, config.model);
  const usage = tokenUsage(config.model, turn.usage, reservedCostMicros);
  if (turn.kind === "refused")
    return { kind: "refused", retryable: false, usage, code: "refusal" };
  if (turn.kind === "invalid")
    return {
      kind: "invalid_output",
      retryable: turn.code !== "incomplete",
      usage,
      code: turn.code,
    };
  return { kind: "ok", value: turn, usage };
}

async function toolOutput(
  tools: r<ToolLoop>,
  call: r<FunctionCall>,
  signal: AbortSignal,
): Promise<JsonValue> {
  if (
    !tools.definitions.some(
      (tool: r<ToolDefinition>) => tool.name === call.name,
    )
  )
    return { error: "unknown_tool" };
  const decoded = decodeJson(call.arguments);
  if (!decoded.ok) return { error: "invalid_arguments" };
  return tools.onToolCall(
    { name: call.name, arguments: decoded.value },
    signal,
  );
}

// Runs at most `callsLeft` calls; any further calls in the turn are answered with an error.
async function runTools(
  tools: r<ToolLoop>,
  calls: r<readonly FunctionCall[]>,
  callsLeft: number,
  signal: AbortSignal,
) {
  const outputs = await Promise.all(
    calls.map(async (call: r<FunctionCall>, index: number) => {
      const output =
        index < callsLeft
          ? await toolOutput(tools, call, signal)
          : { error: "call_budget_exhausted" };
      const text = JSON.stringify(output);
      return {
        type: "function_call_output",
        call_id: call.callId,
        output:
          Buffer.byteLength(text, "utf8") > LLM_MAX_TOOL_OUTPUT_BYTES
            ? JSON.stringify({ error: "result_too_large" })
            : text,
      };
    }),
  );
  return { outputs, used: Math.min(calls.length, callsLeft) };
}

function finalOutput<K extends StructuredTaskId>(
  config: r<StructuredTask<K>>,
  text: string,
  usage: r<Usage>,
): Outcome<TaskOutputs[K]> {
  const decoded = decodeJson(text);
  const value = decoded.ok ? config.parse(text, decoded.value) : undefined;
  return value === undefined
    ? { kind: "invalid_output", retryable: true, usage, code: "schema" }
    : { kind: "ok", value: value as TaskOutputs[K], usage };
}

function userMessage<K extends StructuredTaskId>(
  task: K,
  input: r<TaskInputs[K]>,
) {
  return task === "describe_media"
    ? imageMessage(input as r<ImageInput>)
    : { role: "user", content: JSON.stringify(input) };
}

// One structured call: a bounded tool loop of at most maxCalls + 1 turns.
export async function runStructured<K extends StructuredTaskId>(
  context: r<GatewayContext>,
  task: K,
  input: r<TaskInputs[K]>,
  options: r<StructuredOptions>,
  state: wr<DispatchState>,
): Promise<Outcome<TaskOutputs[K]>> {
  const config: r<StructuredTask<K>> = STRUCTURED_TASKS[task];
  const prompt = context.prompts.get(task);
  if (prompt === undefined) throw new AppError("llm_prompt_missing", {});
  const items: unknown[] = [
    { role: "developer", content: prompt.text },
    userMessage(task, input),
  ];
  const tools = options.tools;
  let callsLeft = tools?.maxCalls ?? 0;
  let usage: r<Usage> = NO_USAGE;
  for (let turn = 0; ; turn++) {
    const body = requestBody(config, items, tools, callsLeft);
    const bytes = Buffer.byteLength(body, "utf8");
    // Callers bound their input; tool outputs are bounded per call.
    if (turn === 0 && bytes > config.maxRequestBytes)
      throw new AppError("llm_request_too_large", {});
    // Each text token covers at least one byte, so the body length bounds input tokens;
    // for an image this assumes its tokens stay below its base64 length (unverified).
    const reserved = reservedTokenCostMicros(
      config.model,
      bytes,
      config.maxOutputTokens,
    );
    const outcome = await dispatch(
      context.dispatch,
      {
        tenantId: options.tenantId,
        signal: options.signal,
        timeoutMs: config.timeoutMs,
        reservedCostMicros: reserved,
        requestId: options.idempotencyKey,
        build: (signal: AbortSignal, clientRequestId: string) =>
          openAiRequest(
            new URL("responses", context.baseUrl),
            context.apiKey,
            clientRequestId,
            body,
            signal,
          ),
        read: (response: Response) => readTurn(response, config, reserved),
      },
      state,
    );
    usage = addUsage(usage, outcome.usage);
    if (outcome.kind !== "ok") return { ...outcome, usage };
    const result = outcome.value;
    if (result.kind === "message")
      return finalOutput(config, result.text, usage);
    if (tools === undefined || callsLeft === 0)
      return {
        kind: "invalid_output",
        retryable: true,
        usage,
        code: "tool_call",
      };
    const ran = await runTools(tools, result.calls, callsLeft, options.signal);
    callsLeft -= ran.used;
    items.push(...result.output, ...ran.outputs);
  }
}
