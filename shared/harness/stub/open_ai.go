package stub

import (
	"maps"
	"net/http"
	"strconv"
	"testing"
)

// The endpoints of OpenAI's that the product calls, as a stub's exchanges name them. The answers below are built in
// the shapes OpenAI's API reference documents, for a test whose model answers are its own literals; a test of what the
// real model says replays a cassette instead.
const (
	OpenAIResponsesURL  = "https://api.openai.com/v1/responses"
	OpenAIEmbeddingsURL = "https://api.openai.com/v1/embeddings"
)

// AnswerOpenAI is a completed Responses answer from model whose text is text, after a reasoning item. Its usage is
// 1,000 input tokens, 200 of them cached, and 300 output tokens, 100 of them reasoning.
func AnswerOpenAI(t testing.TB, model, text string) Response {
	t.Helper()
	return buildResponsesAnswer(t, model, "completed", []any{
		map[string]any{"type": "reasoning", "summary": []any{}},
		makeAssistantMessage(map[string]any{"type": "output_text", "text": text}),
	}, map[string]any{"usage": map[string]any{
		"input_tokens": 1000, "input_tokens_details": map[string]any{"cached_tokens": 200},
		"output_tokens": 300, "output_tokens_details": map[string]any{"reasoning_tokens": 100}, "total_tokens": 1300,
	}})
}

// AnswerOpenAIRefusal is a completed Responses answer from model whose message refuses, with no usage.
func AnswerOpenAIRefusal(t testing.TB, model string) Response {
	t.Helper()
	return buildResponsesAnswer(t, model, "completed", []any{makeAssistantMessage(map[string]any{"type": "refusal", "refusal": "no"})}, nil)
}

// AnswerOpenAIIncomplete is a Responses answer from model cut short, with no output and no usage, for reason as its
// incomplete_details names it: max_output_tokens or content_filter.
func AnswerOpenAIIncomplete(t testing.TB, model, reason string) Response {
	t.Helper()
	return buildResponsesAnswer(t, model, "incomplete", []any{}, map[string]any{"incomplete_details": map[string]any{"reason": reason}})
}

// OpenAIFunctionCall is one function call a Responses answer makes: its call id, the function's name and its arguments, a
// JSON object as a string.
type OpenAIFunctionCall struct {
	ID, Name, Arguments string
}

// AnswerOpenAIFunctionCalls is a completed Responses answer from model that makes calls, after a reasoning item, with
// AnswerOpenAI's usage.
func AnswerOpenAIFunctionCalls(t testing.TB, model string, calls ...OpenAIFunctionCall) Response {
	t.Helper()
	output := []any{map[string]any{"type": "reasoning", "summary": []any{}}}
	for i, c := range calls {
		output = append(output, map[string]any{"type": "function_call", "id": "fc_" + strconv.Itoa(i+1), "call_id": c.ID,
			"name": c.Name, "arguments": c.Arguments, "status": "completed"})
	}
	return buildResponsesAnswer(t, model, "completed", output, map[string]any{"usage": map[string]any{
		"input_tokens": 1000, "input_tokens_details": map[string]any{"cached_tokens": 200},
		"output_tokens": 300, "output_tokens_details": map[string]any{"reasoning_tokens": 100}, "total_tokens": 1300,
	}})
}

func buildResponsesAnswer(t testing.TB, model, status string, output []any, more map[string]any) Response {
	t.Helper()
	body := map[string]any{"object": "response", "status": status, "model": model, "output": output}
	maps.Copy(body, more)
	return AnswerJSON(t, http.StatusOK, body)
}

func makeAssistantMessage(content map[string]any) map[string]any {
	return map[string]any{"type": "message", "role": "assistant", "status": "completed", "content": []any{content}}
}

// AnswerOpenAIEmbeddings is an embeddings answer from model with one vector per input, each dims wide: the same unit
// vector.
func AnswerOpenAIEmbeddings(t testing.TB, model string, inputs, dims int) Response {
	t.Helper()
	vector := make([]float64, dims)
	vector[0] = 1
	data := make([]any, inputs)
	for i := range data {
		data[i] = map[string]any{"object": "embedding", "index": i, "embedding": vector}
	}
	return AnswerJSON(t, http.StatusOK, map[string]any{"object": "list", "model": model, "data": data,
		"usage": map[string]any{"prompt_tokens": 9 * inputs, "total_tokens": 9 * inputs}})
}
