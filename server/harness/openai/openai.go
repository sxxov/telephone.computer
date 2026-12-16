// Package openai is OpenAI's models as the memory pipeline's tests meet them: the exchanges a strict stub answers one
// window's run with, and one generation of reply options, or one Ask's, with (server/ingest's calls, through
// server/llm), in the shapes shared/harness/stub builds from the API's reference. Only tests import it.
package openai

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strconv"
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

// AnswerOwn returns what the model is asked, once, for a window whose messages, all the owner's own, say said, which
// makes no memory: no replyability is asked, since no message of the owner's own is a target.
func AnswerOwn(t testing.TB, said string) []stub.Exchange {
	t.Helper()
	return answerWindow(t, said, "", nil, "")
}

// answerWindow returns AnswerMemory's exchanges, with classified as the model's replyability answer, none when it is
// "".
func answerWindow(t testing.TB, said, content string, check func(body []byte) error, classified string,
	supersedes ...string,
) []stub.Exchange {
	t.Helper()
	memories := []any{}
	if content != "" {
		memories = append(memories, map[string]any{
			"content": content, "sourceRefIds": []string{"s1"}, "speakerRef": "p1", "subjectRef": nil,
			"supersedesIds": append([]string{}, supersedes...),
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
	if classified == "" {
		return exchanges
	}
	return append(exchanges,
		stub.Expect(http.MethodPost, stub.OpenAIResponsesURL, other, stub.AnswerOpenAI(t, ReasoningModel, classified)))
}

// ReplyOption is a reply option the model writes: its text, and the refs of the memories it cites, as the answer's
// searches numbered them (m1, m2, …).
type ReplyOption struct {
	Text     string   `json:"text"`
	Memories []string `json:"memories"`
}

// replyCall is what a generate_suggestion call's request is told apart by: how many search results it carries, and
// whether it offers the search tool.
type replyCall struct {
	Input []struct {
		Type string `json:"type"`
	} `json:"input"`
	Tools []struct {
		Name string `json:"name"`
	} `json:"tools"`
}

// expectReplyCall is the exchange of a generate_suggestion call carrying results search results, and asked for words
// unless they are empty, answered by answer. It takes no other task's call, since only that task offers or replays
// search_memories.
func expectReplyCall(results int, words string, answer stub.Response) stub.Exchange {
	return stub.Expect(http.MethodPost, stub.OpenAIResponsesURL, func(_ http.Header, body []byte) error {
		if !bytes.Contains(body, []byte("search_memories")) {
			return errors.New("another task")
		}
		if !bytes.Contains(body, []byte(words)) {
			return errors.New("a generation's call not asked for the Ask's words")
		}
		var c replyCall
		if err := json.Unmarshal(body, &c); err != nil {
			return err
		}
		n := 0
		for _, item := range c.Input {
			if item.Type == "function_call_output" {
				n++
			}
		}
		if n != results {
			return fmt.Errorf("a generation's call carrying %d search results, not %d", n, results)
		}
		return nil
	}, answer)
}

// AnswerSearch returns what the model is asked when a generation's call carrying results search results answers with
// one search for query: that call, and the embedding of query.
func AnswerSearch(t testing.TB, results int, query string) []stub.Exchange {
	t.Helper()
	return AnswerAskSearch(t, results, "", query)
}

// AnswerAskSearch is AnswerSearch for an Ask's call, asked for words.
func AnswerAskSearch(t testing.TB, results int, words, query string) []stub.Exchange {
	t.Helper()
	arguments, err := json.Marshal(map[string]string{"query": query})
	if err != nil {
		t.Fatal(err)
	}
	search := stub.AnswerOpenAIFunctionCalls(t, ReasoningModel, stub.OpenAIFunctionCall{
		ID: "call_" + strconv.Itoa(results+1), Name: "search_memories", Arguments: string(arguments)})
	embed := stub.Expect(http.MethodPost, stub.OpenAIEmbeddingsURL, func(_ http.Header, body []byte) error {
		var r struct {
			Input []string `json:"input"`
		}
		if err := json.Unmarshal(body, &r); err != nil {
			return err
		}
		if !slices.Equal(r.Input, []string{query}) {
			return errors.New("another embedding than the query's")
		}
		return nil
	}, stub.AnswerOpenAIEmbeddings(t, EmbeddingModel, 1, llm.EmbedDims))
	return []stub.Exchange{expectReplyCall(results, words, search), embed}
}

// AnswerOptions returns the exchange of a generation's call carrying results search results, which the model answers
// with options.
func AnswerOptions(t testing.TB, results int, options ...ReplyOption) stub.Exchange {
	t.Helper()
	return AnswerAskOptions(t, results, "", options...)
}

// AnswerAskOptions is AnswerOptions for an Ask's call, asked for words.
func AnswerAskOptions(t testing.TB, results int, words string, options ...ReplyOption) stub.Exchange {
	t.Helper()
	for i := range options {
		if options[i].Memories == nil {
			options[i].Memories = []string{}
		}
	}
	answer, err := json.Marshal(map[string]any{"options": options})
	if err != nil {
		t.Fatal(err)
	}
	return expectReplyCall(results, words, stub.AnswerOpenAI(t, ReasoningModel, string(answer)))
}

// AnswerReplyOptions returns what the model is asked for one generation that searches once for query and answers with
// options: the required search, its embedding, and the call after it.
func AnswerReplyOptions(t testing.TB, query string, options ...ReplyOption) []stub.Exchange {
	t.Helper()
	return append(AnswerSearch(t, 0, query), AnswerOptions(t, 1, options...))
}

// AnswerAskReplyOptions is AnswerReplyOptions for an Ask, each of whose calls is asked for words.
func AnswerAskReplyOptions(t testing.TB, words, query string, options ...ReplyOption) []stub.Exchange {
	t.Helper()
	return append(AnswerAskSearch(t, 0, words, query), AnswerAskOptions(t, 1, words, options...))
}
