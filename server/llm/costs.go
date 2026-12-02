package llm

import "math"

// Prices, ported from v1's server/common/llm/costs.ts: micro-USD per million tokens, checked 2026-10-12 against
// https://developers.openai.com/api/docs/pricing (standard tier). Costs are micro-USD.

type rates struct {
	input, cachedInput, cacheWrite, output, reasoning int64
}

type price struct {
	rates
	// long applies when a request's input passes longAbove tokens; zero when the model has no long-context rate.
	long      rates
	longAbove int64
}

// findPrice returns a token model's price: gpt-6-luna's (cache writes cost 1.25x input; reasoning tokens are counted in
// output and billed at its rate; "Long context: >272K input tokens"), and text-embedding-3-small's, which lists input
// only, so every input token pays it.
func findPrice(model string) price {
	if model == embedModel {
		return price{rates: rates{input: 20_000, cachedInput: 20_000, cacheWrite: 20_000}}
	}
	return price{
		rates:     rates{input: 100_000, cachedInput: 10_000, cacheWrite: 125_000, output: 500_000, reasoning: 500_000},
		long:      rates{input: 200_000, cachedInput: 20_000, cacheWrite: 250_000, output: 750_000, reasoning: 750_000},
		longAbove: 272_000,
	}
}

func (p price) pickRates(inputTokens int64) rates {
	if p.longAbove > 0 && inputTokens > p.longAbove {
		return p.long
	}
	return p.rates
}

// roundPerMillion rounds a sum of tokens times rates up to whole micro-USD.
func roundPerMillion(total int64) int64 { return (total + 999_999) / 1_000_000 }

// costUsage is one call's tokens and cost; known is false when the provider did not report them, and cost is then the
// reserved cost.
type costUsage struct {
	known                                        bool
	input, cached, cacheWrite, output, reasoning int64
	cost                                         int64
}

// countTokenCost prices the counts the provider reported.
func countTokenCost(model string, u costUsage) costUsage {
	rate := findPrice(model).pickRates(u.input)
	uncached := u.input - u.cached - u.cacheWrite
	u.cost = roundPerMillion(uncached*rate.input + u.cached*rate.cachedInput + u.cacheWrite*rate.cacheWrite +
		(u.output-u.reasoning)*rate.output + u.reasoning*rate.reasoning)
	u.known = true
	return u
}

// reserveCost is the most a request can cost: every input token at the dearer of the input and cache-write rates, and
// the whole output cap at the dearer output rate. A text token is at least one byte, so a body's length bounds its
// input tokens.
func reserveCost(model string, inputBound, maxOutput int64) int64 {
	rate := findPrice(model).pickRates(inputBound)
	return roundPerMillion(inputBound*max(rate.input, rate.cacheWrite) + maxOutput*max(rate.output, rate.reasoning))
}

// reserveUnknownCost is a call whose usage the provider did not report: it may have cost what was reserved.
func reserveUnknownCost(reservedCost int64) costUsage { return costUsage{cost: reservedCost} }

// transcribePerMinute is gpt-transcribe's estimated price per audio minute, which the pricing page lists without
// token rates.
const transcribePerMinute = 4_500

// estimateAudioCost estimates the cost of seconds of audio, rounded up.
func estimateAudioCost(seconds float64) int64 {
	return int64(math.Ceil(seconds * transcribePerMinute / 60))
}
