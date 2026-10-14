import {
  MAX_CONTEXT_CALL_BYTES,
  MAX_CONTEXT_CALL_MS,
  MAX_CONTEXT_RESULT_BYTES,
} from "@common/contracts/limits";
import type { JsonValue } from "@server/common/llm/tasks";
import { createContextCalls } from "@server/ingest-worker/context-calls";
import { CONTEXT_CALLS_PER_JOB } from "@server/ingest-worker/limits";
import { targetTools } from "@server/ingest-worker/pipeline/suggest";
import type { SuggestionCase } from "../evals/graders/cases.js";
import { createEvalDevice, type DeviceMessage } from "./eval-device.js";

// A context case's tools (C32), wired as a suggest job wires them: the worker's own tool loop
// (`targetTools`: the target's id, the per-target budget, the scoped device queries and the
// result checks of `context-calls.ts`), answered by a simulated device holding the case's chat.

const RENDERED =
  /^<message sender="[^"<>]*" time="([^"<>]*)">([^<>]*)<\/message>$/u;
const ENTITIES: Readonly<Record<string, string>> = {
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&amp;": "&",
};

function unescaped(text: string): string {
  return text.replace(/&(?:lt|gt|quot|amp);/gu, (entity: string) =>
    String(ENTITIES[entity]),
  );
}

/** The device's chat: the earlier messages, then the streamed ones, then the target. */
function deviceChat(item: r<SuggestionCase>): DeviceMessage[] | undefined {
  const device = item.device;
  if (device === undefined) return undefined;
  const recent = (item.input.recentMessages ?? []).map((rendered: string) => {
    const match = RENDERED.exec(rendered);
    if (match === null) throw new Error(`${item.id}: unreadable message`);
    return { time: match[1]!, text: unescaped(match[2]!) };
  });
  return [
    ...device.earlier,
    ...recent,
    { time: device.targetTime, text: item.input.target },
  ].map((message: r<{ time: string; text: string }>, index: number) => ({
    messageId: `msg${index + 1}`,
    time: message.time,
    text: message.text,
  }));
}

/** A tool output's content-free outcome: its error, or its result's status. */
function outcome(output: JsonValue): string {
  if (typeof output !== "object" || output === null) return "unknown";
  const fields = output as { error?: unknown; result?: { status?: unknown } };
  if (typeof fields.error === "string") return fields.error;
  const status = fields.result?.status;
  return typeof status === "string" ? status : "unknown";
}

/** One context call of a case as the run file keeps it (synthetic cases only). */
export type ToolCallRecord = {
  name: string;
  arguments: unknown;
  outcome: string;
};

/**
 * The tools a context case's call offers, or none for a case without a
 * device; `calls` lists each call with its outcome as it returns.
 */
export function caseTools(item: r<SuggestionCase>) {
  const chat = deviceChat(item);
  if (chat === undefined) return undefined;
  const device = createEvalDevice(chat);
  const calls = createContextCalls(
    (frame) => {
      if (frame.kind !== "context_call") return;
      const answer = device.answer(frame.query);
      // The device answers after the call was sent, as over the job's socket.
      queueMicrotask(() => calls.resolve(frame.callId, answer));
    },
    {
      callsPerJob: CONTEXT_CALLS_PER_JOB,
      callBytes: MAX_CONTEXT_CALL_BYTES,
      resultBytes: MAX_CONTEXT_RESULT_BYTES,
      callMs: MAX_CONTEXT_CALL_MS,
    },
  );
  const scope = {
    connectionId: "e".repeat(48),
    generation: "f".repeat(48),
    chat: {
      network: "whatsapp",
      accountId: "eval-account",
      conversationId: `eval-${item.id}`,
    },
  } as const;
  const loop = targetTools({ calls, scope }, chat.at(-1)!.messageId);
  const records: ToolCallRecord[] = [];
  return {
    calls: records,
    tools: {
      ...loop,
      onToolCall: async (
        call: r<{ name: string; arguments: unknown }>,
        signal: AbortSignal,
      ) => {
        const output = await loop.onToolCall(call, signal);
        records.push({
          name: call.name,
          arguments: call.arguments,
          outcome: outcome(output),
        });
        return output;
      },
    },
  };
}
