package httpstub

import (
	"encoding/json"
	"net/http"
	"testing"
)

// OpenAI's answers as a strict stub gives them, built in the shapes OpenAI's API reference documents, for a test
// whose model answers are its own literals. A test of what the real model says replays a cassette instead.

// Answer is a completed Responses answer from model whose text is text, after a reasoning item. Its usage is 1,000
// input tokens, 200 of them cached, and 300 output tokens, 100 of them reasoning.
func Answer(t testing.TB, model, text string) Response {
	t.Helper()
	return JSON(t, http.StatusOK, map[string]any{
		"object": "response", "status": "completed", "model": model,
		"usage": map[string]any{
			"input_tokens": 1000, "input_tokens_details": map[string]any{"cached_tokens": 200},
			"output_tokens": 300, "output_tokens_details": map[string]any{"reasoning_tokens": 100}, "total_tokens": 1300,
		},
		"output": []any{
			map[string]any{"type": "reasoning", "summary": []any{}},
			map[string]any{"type": "message", "role": "assistant", "status": "completed",
				"content": []any{map[string]any{"type": "output_text", "text": text}}},
		},
	})
}

// Embeddings is an embeddings answer from model with one vector per input, each dims wide: the same unit vector.
func Embeddings(t testing.TB, model string, inputs, dims int) Response {
	t.Helper()
	vector := make([]float64, dims)
	vector[0] = 1
	data := make([]any, inputs)
	for i := range data {
		data[i] = map[string]any{"object": "embedding", "index": i, "embedding": vector}
	}
	return JSON(t, http.StatusOK, map[string]any{"object": "list", "model": model, "data": data,
		"usage": map[string]any{"prompt_tokens": 9 * inputs, "total_tokens": 9 * inputs}})
}

// JSON is an answer of status whose body is v as JSON. A v that is no JSON fails the test, and its answer is empty.
func JSON(t testing.TB, status int, v any) Response {
	t.Helper()
	body, err := json.Marshal(v)
	if err != nil {
		t.Errorf("httpstub: %v", err)
	}
	return Response{Status: status, Header: http.Header{"Content-Type": {"application/json"}}, Body: body}
}
