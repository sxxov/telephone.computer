package stub

import (
	"encoding/json"
	"testing"

	"telephone.computer/shared/harness/sink"
)

// The answers hold what the test asked for, in OpenAI's shapes, and a body that cannot be encoded fails the test.
func TestOpenAIAnswersHoldWhatTheTestAsked(t *testing.T) {
	t.Parallel()
	var turn struct {
		Model  string `json:"model"`
		Output []struct {
			Type    string `json:"type"`
			Content []struct {
				Text string `json:"text"`
			} `json:"content"`
		} `json:"output"`
	}
	if err := json.Unmarshal(AnswerOpenAI(t, "m", `{"a":1}`).Body, &turn); err != nil || turn.Model != "m" ||
		len(turn.Output) != 2 || turn.Output[1].Type != "message" || turn.Output[1].Content[0].Text != `{"a":1}` {
		t.Errorf("AnswerOpenAI = %+v, %v", turn, err)
	}
	var list struct {
		Data []struct {
			Index     int       `json:"index"`
			Embedding []float64 `json:"embedding"`
		} `json:"data"`
	}
	if err := json.Unmarshal(AnswerOpenAIEmbeddings(t, "e", 2, 4).Body, &list); err != nil || len(list.Data) != 2 ||
		list.Data[1].Index != 1 || len(list.Data[1].Embedding) != 4 {
		t.Errorf("AnswerOpenAIEmbeddings = %+v, %v", list, err)
	}
	failing := &sink.T{TB: t}
	AnswerJSON(failing, 200, func() {})
	if errors := failing.End(); len(errors) != 1 {
		t.Errorf("JSON of a func failed the test with %q, want one error", errors)
	}
}

// The answers that end a call without a usable text keep OpenAI's shapes: a refusal in the message, the reason an
// answer stopped short, and a call to a function.
func TestOpenAIUnusableAnswersKeepTheirShapes(t *testing.T) {
	t.Parallel()
	type turn struct {
		Status            string `json:"status"`
		Model             string `json:"model"`
		IncompleteDetails *struct {
			Reason string `json:"reason"`
		} `json:"incomplete_details"`
		Output []struct {
			Type      string `json:"type"`
			CallID    string `json:"call_id"`
			Name      string `json:"name"`
			Arguments string `json:"arguments"`
			Content   []struct {
				Type    string `json:"type"`
				Refusal string `json:"refusal"`
			} `json:"content"`
		} `json:"output"`
	}
	var refusal, incomplete, call turn
	if err := json.Unmarshal(AnswerOpenAIRefusal(t, "m").Body, &refusal); err != nil || refusal.Status != "completed" ||
		len(refusal.Output) != 1 || refusal.Output[0].Type != "message" ||
		refusal.Output[0].Content[0].Type != "refusal" || refusal.Output[0].Content[0].Refusal == "" {
		t.Errorf("Refusal = %+v, %v", refusal, err)
	}
	if err := json.Unmarshal(AnswerOpenAIIncomplete(t, "m", "content_filter").Body, &incomplete); err != nil ||
		incomplete.Status != "incomplete" || incomplete.IncompleteDetails == nil ||
		incomplete.IncompleteDetails.Reason != "content_filter" || len(incomplete.Output) != 0 {
		t.Errorf("AnswerOpenAIIncomplete = %+v, %v", incomplete, err)
	}
	if err := json.Unmarshal(AnswerOpenAIFunctionCalls(t, "m", OpenAIFunctionCall{"c1", "read", `{"a":1}`},
		OpenAIFunctionCall{"c2", "write", "{}"}).Body, &call); err != nil || call.Status != "completed" || call.Model != "m" ||
		len(call.Output) != 3 || call.Output[0].Type != "reasoning" || call.Output[1].Type != "function_call" ||
		call.Output[1].CallID != "c1" || call.Output[1].Name != "read" || call.Output[1].Arguments != `{"a":1}` ||
		call.Output[2].CallID != "c2" || call.Output[2].Name != "write" {
		t.Errorf("AnswerOpenAIFunctionCalls = %+v, %v", call, err)
	}
}
