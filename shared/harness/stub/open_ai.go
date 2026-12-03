package stub

import (
	"encoding/json"
	"maps"
	"net/http"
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
		makeMessage(map[string]any{"type": "output_text", "text": text}),
	}, map[string]any{"usage": map[string]any{
		"input_tokens": 1000, "input_tokens_details": map[string]any{"cached_tokens": 200},
		"output_tokens": 300, "output_tokens_details": map[string]any{"reasoning_tokens": 100}, "total_tokens": 1300,
	}})
}

// AnswerOpenAIRefusal is a completed Responses answer from model whose message refuses, with no usage.
func AnswerOpenAIRefusal(t testing.TB, model string) Response {
	t.Helper()
	return buildResponsesAnswer(t, model, "completed", []any{makeMessage(map[string]any{"type": "refusal", "refusal": "no"})}, nil)
}

// AnswerOpenAIIncomplete is a Responses answer from model cut short, with no output and no usage, for reason as its
// incomplete_details names it: max_output_tokens or content_filter.
func AnswerOpenAIIncomplete(t testing.TB, model, reason string) Response {
	t.Helper()
	return buildResponsesAnswer(t, model, "incomplete", []any{}, map[string]any{"incomplete_details": map[string]any{"reason": reason}})
}

// AnswerOpenAIFunctionCall is a completed Responses answer from model that calls the function name with no arguments,
// and has no usage.
func AnswerOpenAIFunctionCall(t testing.TB, model, name string) Response {
	t.Helper()
	return buildResponsesAnswer(t, model, "completed",
		[]any{map[string]any{"type": "function_call", "call_id": "c", "name": name, "arguments": "{}"}}, nil)
}

// buildResponsesAnswer returns a 200 Responses answer from model of status holding output, with more's fields beside
// them.
func buildResponsesAnswer(t testing.TB, model, status string, output []any, more map[string]any) Response {
	t.Helper()
	body := map[string]any{"object": "response", "status": status, "model": model, "output": output}
	maps.Copy(body, more)
	return AnswerOpenAIWithJSON(t, http.StatusOK, body)
}

// makeMessage makes a Responses output item: a completed assistant message holding content.
func makeMessage(content map[string]any) map[string]any {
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
	return AnswerOpenAIWithJSON(t, http.StatusOK, map[string]any{"object": "list", "model": model, "data": data,
		"usage": map[string]any{"prompt_tokens": 9 * inputs, "total_tokens": 9 * inputs}})
}

// AnswerOpenAIWithJSON is an answer of status whose body is v as JSON. A v that is no JSON fails the test, and its
// answer is empty.
func AnswerOpenAIWithJSON(t testing.TB, status int, v any) Response {
	t.Helper()
	body, err := json.Marshal(v)
	if err != nil {
		t.Errorf("stub: %v", err)
	}
	return Response{Status: status, Header: http.Header{"Content-Type": {"application/json"}}, Body: body}
}
