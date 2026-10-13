import type { Clock } from "@server/common/platform/clock";
import { AppError } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";
import type { DispatchState, RetryLimits, Sleep } from "./dispatch";
import { runEmbed } from "./embeddings";
import {
  LLM_BREAKER_FAILURES,
  LLM_BREAKER_OPEN_MS,
  LLM_BUCKET_MAX_WAIT_MS,
  LLM_BUCKET_WAITS,
  LLM_GLOBAL_BUCKET_MICROS,
  LLM_MAX_RETRY_AFTER_MS,
  LLM_RETRY_ATTEMPTS,
  LLM_RETRY_BASE_MS,
  LLM_RETRY_MAX_MS,
  LLM_TENANT_BUCKET_MICROS,
  LLM_TENANT_BUCKETS_MAX,
} from "./limits";
import { OPENAI_API_URL, type LlmTransport } from "./openai";
import { loadPrompts } from "./prompts";
import {
  createBreaker,
  createRateLimiter,
  type BreakerLimits,
  type RateLimits,
} from "./resilience";
import { costOf, type LlmResult, type Outcome } from "./result";
import {
  runStructured,
  type CallOptions,
  type GatewayContext,
  type StructuredOptions,
  type ToolDefinition,
} from "./structured";
import {
  EMBED_TASK,
  STRUCTURED_TASKS,
  TRANSCRIBE_TASK,
  type StructuredTaskId,
  type TaskId,
  type TaskInputs,
  type TaskOutputs,
} from "./tasks";
import {
  runTranscribe,
  type AudioInput,
  type Transcript,
} from "./transcription";

type Logger = ReturnType<typeof createLogger>;

type LlmTuning = {
  /** Embedding width; tests pass a small one. Defaults to `EMBEDDING_DIMS`. */
  embeddingDims?: number;
  retry?: Partial<RetryLimits>;
  breaker?: Partial<BreakerLimits>;
  buckets?: Partial<RateLimits>;
  baseUrl?: string;
  sleep?: Sleep;
  random?: () => number;
};

// Ids are content-free tokens; the idempotency key becomes X-Client-Request-Id.
const tokenPattern = /^[A-Za-z0-9._:-]{1,128}$/;
const toolNamePattern = /^[A-Za-z0-9_-]{1,64}$/;

function validateOptions(options: r<StructuredOptions>) {
  const tools = options.tools;
  const names = new Set(
    tools?.definitions.map((tool: r<ToolDefinition>) => tool.name),
  );
  if (
    !tokenPattern.test(options.tenantId) ||
    !tokenPattern.test(options.idempotencyKey) ||
    (tools !== undefined &&
      (tools.definitions.length === 0 ||
        names.size !== tools.definitions.length ||
        [...names].some((name: string) => !toolNamePattern.test(name)) ||
        !Number.isSafeInteger(tools.maxCalls) ||
        tools.maxCalls < 0))
  )
    throw new AppError("llm_invalid_options", {});
}

function retryLimits(tuning: r<LlmTuning>): RetryLimits {
  return {
    attempts: LLM_RETRY_ATTEMPTS,
    baseMs: LLM_RETRY_BASE_MS,
    maxMs: LLM_RETRY_MAX_MS,
    maxRetryAfterMs: LLM_MAX_RETRY_AFTER_MS,
    bucketWaits: LLM_BUCKET_WAITS,
    bucketMaxWaitMs: LLM_BUCKET_MAX_WAIT_MS,
    ...tuning.retry,
  };
}

function createContext(
  apiKey: string,
  transport: LlmTransport,
  clock: Clock,
  tuning: r<LlmTuning>,
): GatewayContext {
  if (apiKey.length === 0 || /[\r\n]/.test(apiKey))
    throw new AppError("llm_invalid_api_key", {});
  const embeddingDims = tuning.embeddingDims ?? EMBED_TASK.dimensions;
  if (!Number.isSafeInteger(embeddingDims) || embeddingDims < 1)
    throw new RangeError("Embedding width must be a positive integer");
  return {
    apiKey,
    baseUrl: tuning.baseUrl ?? OPENAI_API_URL,
    embeddingDims,
    prompts: loadPrompts(),
    dispatch: {
      transport,
      clock,
      limits: retryLimits(tuning),
      limiter: createRateLimiter(
        {
          globalPerMinute: LLM_GLOBAL_BUCKET_MICROS,
          tenantPerMinute: LLM_TENANT_BUCKET_MICROS,
          maxTenants: LLM_TENANT_BUCKETS_MAX,
          ...tuning.buckets,
        },
        clock,
      ),
      breaker: createBreaker(
        {
          failures: LLM_BREAKER_FAILURES,
          openMs: LLM_BREAKER_OPEN_MS,
          ...tuning.breaker,
        },
        clock,
      ),
      ...(tuning.sleep === undefined ? {} : { sleep: tuning.sleep }),
      ...(tuning.random === undefined ? {} : { random: tuning.random }),
    },
  };
}

type Call = { task: TaskId; model: string; tenantId: string };

// Content-free telemetry only: never the prompt, input or model output (AP-14).
async function observe<T>(
  clock: Clock,
  logger: r<Logger>,
  call: r<Call>,
  run: (state: wr<DispatchState>) => Promise<Outcome<T>>,
): Promise<LlmResult<T>> {
  const started = clock.now();
  const state: DispatchState = { requests: 0 };
  const outcome = await run(state);
  const usage = outcome.usage;
  const fields = {
    ...call,
    kind: outcome.kind,
    count: state.requests,
    durationMs: clock.now() - started,
    state: usage.known ? "usage_known" : "usage_unknown",
    costMicros: costOf(usage),
    ...(usage.known
      ? { tokensIn: usage.inputTokens, tokensOut: usage.outputTokens }
      : {}),
    ...(outcome.kind === "ok" ? {} : { code: outcome.code }),
  };
  if (outcome.kind === "ok") {
    logger.info("llm.call", fields);
    return outcome;
  }
  logger.warn("llm.call", fields);
  return { kind: outcome.kind, retryable: outcome.retryable, usage };
}

/** The LLM gateway (target §6.1). */
export function createLlmGateway(
  apiKey: string,
  transport: LlmTransport,
  clock: Clock,
  logger: r<Logger>,
  tuning: r<LlmTuning> = {},
) {
  const context = createContext(apiKey, transport, clock, tuning);
  return {
    /** The model and width every `embed` call returns vectors for. */
    get embedding() {
      return { model: EMBED_TASK.model, dims: context.embeddingDims } as const;
    },
    /** The model and prompt revision a task's calls use, for extraction keys and stored results. */
    revision(task: StructuredTaskId): { model: string; promptRev: string } {
      const prompt = context.prompts.get(task);
      if (prompt === undefined) throw new AppError("llm_prompt_missing", {});
      return {
        model: STRUCTURED_TASKS[task].model,
        promptRev: prompt.revision,
      };
    },
    callStructured<K extends StructuredTaskId>(
      task: K,
      input: r<TaskInputs[K]>,
      options: r<StructuredOptions>,
    ): Promise<LlmResult<TaskOutputs[K]>> {
      validateOptions(options);
      const call = {
        task,
        model: STRUCTURED_TASKS[task].model,
        tenantId: options.tenantId,
      };
      return observe(clock, logger, call, (state: wr<DispatchState>) =>
        runStructured(context, task, input, options, state),
      );
    },
    embed(
      texts: r<readonly string[]>,
      options: r<CallOptions>,
    ): Promise<LlmResult<Float32Array[]>> {
      validateOptions(options);
      const call = {
        task: "embed",
        model: EMBED_TASK.model,
        tenantId: options.tenantId,
      } as const;
      return observe(clock, logger, call, (state: wr<DispatchState>) =>
        runEmbed(context, texts, options, state),
      );
    },
    transcribe(
      audio: r<AudioInput>,
      options: r<CallOptions>,
    ): Promise<LlmResult<Transcript>> {
      validateOptions(options);
      const call = {
        task: "transcribe",
        model: TRANSCRIBE_TASK.model,
        tenantId: options.tenantId,
      } as const;
      return observe(clock, logger, call, (state: wr<DispatchState>) =>
        runTranscribe(context, audio, options, state),
      );
    },
  };
}

/** What embeds memories: the gateway's `embed` and the model and width it returns. */
export type Embedder = Pick<
  ReturnType<typeof createLlmGateway>,
  "embed" | "embedding"
>;
