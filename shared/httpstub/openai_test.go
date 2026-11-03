package httpstub

import (
	"encoding/json"
	"testing"

	"telephone.computer/shared/logtest"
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
	if err := json.Unmarshal(Answer(t, "m", `{"a":1}`).Body, &turn); err != nil || turn.Model != "m" ||
		len(turn.Output) != 2 || turn.Output[1].Type != "message" || turn.Output[1].Content[0].Text != `{"a":1}` {
		t.Errorf("Answer = %+v, %v", turn, err)
	}
	var list struct {
		Data []struct {
			Index     int       `json:"index"`
			Embedding []float64 `json:"embedding"`
		} `json:"data"`
	}
	if err := json.Unmarshal(Embeddings(t, "e", 2, 4).Body, &list); err != nil || len(list.Data) != 2 ||
		list.Data[1].Index != 1 || len(list.Data[1].Embedding) != 4 {
		t.Errorf("Embeddings = %+v, %v", list, err)
	}
	failing := &logtest.T{TB: t}
	JSON(failing, 200, func() {})
	if errors := failing.End(); len(errors) != 1 {
		t.Errorf("JSON of a func failed the test with %q, want one error", errors)
	}
}
