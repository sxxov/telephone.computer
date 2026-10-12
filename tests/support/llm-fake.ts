import { createLlmGateway } from "@server/common/llm/gateway";
import { createLogger } from "@server/common/platform/logger";
import { createManualClock } from "./clock";

type Reply = (request: Request) => Response | Promise<Response>;

export type ResponsesUsage = {
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  input_tokens_details?: {
    cached_tokens?: number;
    cache_write_tokens?: number;
  };
  output_tokens_details?: { reasoning_tokens?: number };
};

export const usage = (
  input: number,
  output: number,
  details: { cached?: number; reasoning?: number } = {},
): ResponsesUsage => ({
  input_tokens: input,
  output_tokens: output,
  total_tokens: input + output,
  input_tokens_details: { cached_tokens: details.cached ?? 0 },
  output_tokens_details: { reasoning_tokens: details.reasoning ?? 0 },
});

export function responsesJson(
  output: readonly unknown[],
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    object: "response",
    status: "completed",
    model: "gpt-6-luna",
    output,
    usage: usage(100, 20),
    ...extra,
  };
}

export const reasoningItem = {
  type: "reasoning",
  id: "rs_1",
  summary: [],
  encrypted_content: "opaque",
};

export function messageItem(content: unknown): Record<string, unknown> {
  return {
    type: "message",
    id: "msg_1",
    role: "assistant",
    status: "completed",
    content: [content],
  };
}

export function textOutput(
  value: unknown,
  extra: Record<string, unknown> = {},
) {
  return responsesJson(
    [
      reasoningItem,
      messageItem({ type: "output_text", text: JSON.stringify(value) }),
    ],
    extra,
  );
}

export function toolCallItem(callId: string, name: string, args: string) {
  return {
    type: "function_call",
    id: `fc_${callId}`,
    call_id: callId,
    name,
    arguments: args,
  };
}

export function json(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
    ...init,
  });
}

export function status(code: number, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify({ error: { message: "x" } }), {
    status: code,
    headers,
  });
}

export function createLlmHarness(
  replies: readonly Reply[],
  tuning: Parameters<typeof createLlmGateway>[4] = {},
) {
  const clock = createManualClock(1_000_000);
  const requests: Request[] = [];
  const lines: string[] = [];
  const delays: number[] = [];
  const logger = createLogger({
    service: "test",
    strict: true,
    sink: (line: string) => {
      lines.push(line);
    },
  });
  const transport = async (request: Request): Promise<Response> => {
    const reply = replies[requests.length];
    requests.push(request);
    if (reply === undefined) throw new Error("Unexpected provider request");
    return reply(request);
  };
  const gateway = createLlmGateway("test-key", transport, clock, logger, {
    random: () => 0.5,
    sleep: async (ms: number) => {
      delays.push(ms);
      clock.advance(ms);
    },
    ...tuning,
  });
  return {
    gateway,
    clock,
    requests,
    delays,
    logs: () =>
      lines.map((line: string) => JSON.parse(line) as Record<string, unknown>),
  };
}

export function callOptions(signal = new AbortController().signal) {
  return { tenantId: "tenant-1", idempotencyKey: "job-1.window-1", signal };
}

// The most a Luna request may cost: every body byte at the cache-write rate plus the output cap.
export function lunaReservedCost(bodyBytes: number, maxOutputTokens: number) {
  return Math.ceil((bodyBytes * 125_000 + maxOutputTokens * 500_000) / 1e6);
}
