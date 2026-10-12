// Prices are micro-USD per million tokens (or per audio minute); costs are micro-USD.
// Checked 2026-10-12 against https://developers.openai.com/api/docs/pricing (standard tier).

type TokenRates = {
  input: number;
  cachedInput: number;
  cacheWrite: number;
  output: number;
  // Reasoning tokens are counted inside output_tokens and billed at the output rate:
  // https://developers.openai.com/api/docs/guides/reasoning (checked 2026-10-12).
  reasoning: number;
};
type TokenPrice = TokenRates & {
  longContext?: TokenRates & { aboveInputTokens: number };
};

const TOKEN_PRICES = {
  // https://developers.openai.com/api/docs/pricing and
  // https://developers.openai.com/api/docs/models/gpt-6-luna, checked 2026-10-12.
  // Cache writes cost 1.25x input on this family:
  // https://developers.openai.com/api/docs/guides/prompt-caching, checked 2026-10-12.
  "gpt-6-luna": {
    input: 100_000,
    cachedInput: 10_000,
    cacheWrite: 125_000,
    output: 500_000,
    reasoning: 500_000,
    // "Long context: >272K input tokens" on the pricing page.
    longContext: {
      aboveInputTokens: 272_000,
      input: 200_000,
      cachedInput: 20_000,
      cacheWrite: 250_000,
      output: 750_000,
      reasoning: 750_000,
    },
  },
  // https://developers.openai.com/api/docs/pricing, checked 2026-10-12: input only;
  // no cached or output rate is listed, so every input token pays the input rate.
  "text-embedding-3-small": {
    input: 20_000,
    cachedInput: 20_000,
    cacheWrite: 20_000,
    output: 0,
    reasoning: 0,
  },
} as const satisfies Record<string, TokenPrice>;

const AUDIO_PRICES = {
  // https://developers.openai.com/api/docs/pricing, checked 2026-10-12: the page lists
  // this per-minute rate as an estimate and gives no token rates.
  "gpt-transcribe": { perMinute: 4_500 },
} as const;

export type TokenModel = keyof typeof TOKEN_PRICES;
export type AudioModel = keyof typeof AUDIO_PRICES;

export type TokenCounts = {
  inputTokens: number;
  cachedTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  reasoningTokens: number;
};

function rates(model: TokenModel, inputTokens: number): r<TokenRates> {
  const price: r<TokenPrice> = TOKEN_PRICES[model];
  const long = price.longContext;
  return long !== undefined && inputTokens > long.aboveInputTokens
    ? long
    : price;
}

function micros(nanoTotal: number): number {
  return Math.ceil(nanoTotal / 1_000_000);
}

export function tokenCostMicros(model: TokenModel, usage: r<TokenCounts>) {
  const rate = rates(model, usage.inputTokens);
  const uncached =
    usage.inputTokens - usage.cachedTokens - usage.cacheWriteTokens;
  const visibleOutput = usage.outputTokens - usage.reasoningTokens;
  return micros(
    uncached * rate.input +
      usage.cachedTokens * rate.cachedInput +
      usage.cacheWriteTokens * rate.cacheWrite +
      visibleOutput * rate.output +
      usage.reasoningTokens * rate.reasoning,
  );
}

// The most a request can cost: every input token at the dearer of the input and
// cache-write rates, and the whole output cap at the dearer output rate.
export function reservedTokenCostMicros(
  model: TokenModel,
  inputTokenBound: number,
  maxOutputTokens: number,
) {
  const rate = rates(model, inputTokenBound);
  return micros(
    inputTokenBound * Math.max(rate.input, rate.cacheWrite) +
      maxOutputTokens * Math.max(rate.output, rate.reasoning),
  );
}

export function audioCostMicros(model: AudioModel, seconds: number) {
  return Math.ceil((seconds * AUDIO_PRICES[model].perMinute) / 60);
}
