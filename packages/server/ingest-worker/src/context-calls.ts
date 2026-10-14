import {
  LocalOwnerContextQuery,
  sameLocalContextChat,
  type LocalOwnerContextResult,
} from "@common/contracts/context";
import type { WorkerFrame } from "@common/contracts/ws/job-stream";
import type { createLlmGateway } from "@server/common/llm/gateway";
import type { JsonValue } from "@server/common/llm/tasks";
import { ArkErrors } from "arktype";
import { randomUUID } from "node:crypto";
import {
  CONTEXT_TOOLS,
  contextQuery,
  nextContinuation,
  type ContextScope,
} from "./context-tools";

type Gateway = ReturnType<typeof createLlmGateway>;
/** The gateway's tool loop (P1-09 `onToolCall`), filled with the device context tools. */
type ContextToolLoop = NonNullable<
  Parameters<Gateway["callStructured"]>[2]["tools"]
>;
type ContextLimits = {
  /** Calls one job may make, shared by every model call and tool turn. */
  callsPerJob: number;
  callBytes: number;
  resultBytes: number;
  callMs: number;
};
type Pending = {
  query: r<LocalOwnerContextQuery>;
  settle: (output: JsonValue) => void;
};

function bound(
  query: r<LocalOwnerContextQuery>,
  result: r<LocalOwnerContextResult>,
): boolean {
  return (
    result.kind === query.kind &&
    result.connectionId === query.connectionId &&
    result.generation === query.generation &&
    result.accountId === query.accountId &&
    result.requestedThroughSequence === query.throughSequence &&
    sameLocalContextChat(result.chat, query.chat)
  );
}

/**
 * Multiplexes the model's context tool calls over the job's device socket as
 * `context_call` frames, matched to `context_result` frames by call id, under
 * one per-job call budget and per-call byte and time bounds.
 */
class ContextCalls {
  readonly #send: (frame: r<WorkerFrame>) => void;
  readonly #limits: r<ContextLimits>;
  readonly #pending = new Map<string, Pending>();
  #used = 0;
  #closed = false;

  constructor(send: (frame: r<WorkerFrame>) => void, limits: r<ContextLimits>) {
    for (const value of Object.values(limits))
      if (!Number.isSafeInteger(value) || value < 0)
        throw new RangeError(
          "Context call limits must be nonnegative integers",
        );
    this.#send = send;
    this.#limits = limits;
  }

  get used(): number {
    return this.#used;
  }

  /**
   * The tool loop for one model call; its budget is what the job has left, and
   * at most `limit` (a suggestion target's own budget) when given.
   */
  toolLoop(
    scope: r<ContextScope>,
    limit = Number.POSITIVE_INFINITY,
  ): ContextToolLoop {
    return {
      definitions: CONTEXT_TOOLS,
      maxCalls: Math.max(
        0,
        Math.min(limit, this.#limits.callsPerJob - this.#used),
      ),
      onToolCall: (call, signal) =>
        this.#call(scope, call.name, call.arguments, signal),
    };
  }

  async #call(
    scope: r<ContextScope>,
    name: string,
    args: unknown,
    signal: AbortSignal,
  ): Promise<JsonValue> {
    signal.throwIfAborted();
    if (this.#closed) return { error: "stream_closed" };
    // Reserved before any await, so concurrent calls never exceed the budget.
    if (this.#used >= this.#limits.callsPerJob)
      return { error: "call_budget_exhausted" };
    this.#used += 1;
    const query = LocalOwnerContextQuery(contextQuery(scope, name, args));
    if (query instanceof ArkErrors) return { error: "invalid_arguments" };
    const frame: WorkerFrame = {
      kind: "context_call",
      callId: randomUUID(),
      query,
    };
    if (Buffer.byteLength(JSON.stringify(frame)) > this.#limits.callBytes)
      return { error: "call_too_large" };
    return this.#await(frame, signal);
  }

  async #await(
    frame: r<Extract<WorkerFrame, { kind: "context_call" }>>,
    signal: AbortSignal,
  ): Promise<JsonValue> {
    const output = Promise.withResolvers<JsonValue>();
    const timeout = AbortSignal.timeout(this.#limits.callMs);
    const stop = () => {
      if (signal.aborted) output.reject(signal.reason);
      else output.resolve({ error: "context_timeout" });
    };
    const deadline = AbortSignal.any([signal, timeout]);
    deadline.addEventListener("abort", stop, { once: true });
    this.#pending.set(frame.callId, {
      query: frame.query,
      settle: output.resolve,
    });
    try {
      this.#send(frame);
      return await output.promise;
    } finally {
      deadline.removeEventListener("abort", stop);
      this.#pending.delete(frame.callId);
    }
  }

  /** Delivers a device's context_result; false when no call waits for it (late or unknown). */
  resolve(callId: string, result: r<LocalOwnerContextResult>): boolean {
    const pending = this.#pending.get(callId);
    if (pending === undefined) return false;
    this.#pending.delete(callId);
    const text = JSON.stringify(result);
    if (Buffer.byteLength(text) > this.#limits.resultBytes)
      pending.settle({ error: "result_too_large" });
    else if (!bound(pending.query, result))
      pending.settle({ error: "result_mismatch" });
    else
      pending.settle({
        result: result as JsonValue,
        continuation: nextContinuation(result),
      });
    return true;
  }

  /** Ends every waiting call; the job's socket is closing. */
  close(): void {
    this.#closed = true;
    for (const pending of this.#pending.values())
      pending.settle({ error: "stream_closed" });
    this.#pending.clear();
  }
}

export function createContextCalls(
  send: (frame: r<WorkerFrame>) => void,
  limits: r<ContextLimits>,
) {
  return new ContextCalls(send, limits);
}
export type { ContextCalls };
