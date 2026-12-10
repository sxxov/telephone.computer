// Package openai is OpenAI's models as the memory pipeline's tests meet them: the exchanges a strict stub answers one
// window's run with (server/ingest's calls, through server/llm), in the shapes shared/harness/stub builds from the
// API's reference. Only tests import it.
package openai

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/http"
	"testing"

	"telephone.computer/server/llm"
	"telephone.computer/shared/harness/stub"
)

// The models server/llm asks: the extraction's and replyability's, and the embeddings'.
const (
	ReasoningModel = "gpt-6-luna"
	EmbeddingModel = "text-embedding-3-small"
)

// The model's answers to a window's replyability: its first message needs a reply, or it does not.
const (
	replyable   = `{"targets":[{"id":"s1","replyable":true}]}`
	unreplyable = `{"targets":[{"id":"s1","replyable":false}]}`
)

// AnswerMemory returns what the model is asked, once, for a window whose messages say said: the query's embedding, an
// extraction that writes one memory, content, of the window's first message, superseding the prior memories the
// extraction was shown under the refs supersedes, that memory's embedding, and the replyability. With content "", the
// extraction writes no memory, and nothing is embedded for it. The extraction is told apart from another window's by
// holding said, and passes check too unless it is nil; the other calls are alike for every window, and take any
// window's.
func AnswerMemory(t testing.TB, said, content string, check func(body []byte) error, supersedes ...string,
) []stub.Exchange {
	t.Helper()
	return answerWindow(t, said, content, check, replyable, supersedes...)
}

// AnswerNoReply returns what the model is asked, once, for a window whose messages say said, which makes no memory, and
// whose first message needs no reply: another member's classification of a message one member's flagged.
func AnswerNoReply(t testing.TB, said string) []stub.Exchange {
	t.Helper()
	return answerWindow(t, said, "", nil, unreplyable)
}

// answerWindow returns AnswerMemory's exchanges, with classified as the model's replyability answer.
func answerWindow(t testing.TB, said, content string, check func(body []byte) error, classified string,
	supersedes ...string,
) []stub.Exchange {
	t.Helper()
	memories := []any{}
	if content != "" {
		memories = append(memories, map[string]any{
			"content": content, "sourceRefIds": []string{"s1"}, "speakerRef": "p1", "subjectRef": nil,
			"supersedesIds": append([]string{}, supersedes...), "calendar": []any{},
		})
	}
	answer, err := json.Marshal(map[string]any{"memories": memories})
	if err != nil {
		t.Fatal(err)
	}
	other := func(_ http.Header, body []byte) error {
		if bytes.Contains(body, []byte("sourceRefIds")) {
			return errors.New("an extraction")
		}
		return nil
	}
	extraction := func(_ http.Header, body []byte) error {
		if !bytes.Contains(body, []byte("sourceRefIds")) || !bytes.Contains(body, []byte(said)) {
			return errors.New("another task, or another window's extraction")
		}
		if check != nil {
			return check(body)
		}
		return nil
	}
	vector := stub.AnswerOpenAIEmbeddings(t, EmbeddingModel, 1, llm.EmbedDims)
	exchanges := []stub.Exchange{
		stub.Expect(http.MethodPost, stub.OpenAIEmbeddingsURL, other, vector),
		stub.Expect(http.MethodPost, stub.OpenAIResponsesURL, extraction,
			stub.AnswerOpenAI(t, ReasoningModel, string(answer))),
	}
	if content != "" {
		exchanges = append(exchanges, stub.Expect(http.MethodPost, stub.OpenAIEmbeddingsURL, other, vector))
	}
	return append(exchanges,
		stub.Expect(http.MethodPost, stub.OpenAIResponsesURL, other, stub.AnswerOpenAI(t, ReasoningModel, classified)))
}
