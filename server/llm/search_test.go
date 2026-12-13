package llm_test

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"testing"

	"telephone.computer/server/llm"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/sensitive"
)

// sentRequest is what a test reads of a Responses request: its input items, its tools, its tool choice and its output
// schema.
type sentRequest struct {
	Input []struct {
		Type      string `json:"type"`
		Role      string `json:"role"`
		Content   any    `json:"content"`
		CallID    string `json:"call_id"`
		Name      string `json:"name"`
		Arguments string `json:"arguments"`
		Output    string `json:"output"`
	} `json:"input"`
	Tools []struct {
		Type       string `json:"type"`
		Name       string `json:"name"`
		Strict     bool   `json:"strict"`
		Parameters struct {
			Properties map[string]struct {
				Type      string `json:"type"`
				MaxLength int    `json:"maxLength"`
			} `json:"properties"`
			Required             []string `json:"required"`
			AdditionalProperties bool     `json:"additionalProperties"`
		} `json:"parameters"`
	} `json:"tools"`
	ToolChoice string `json:"tool_choice"`
	Text       struct {
		Format struct {
			Schema json.RawMessage `json:"schema"`
		} `json:"format"`
	} `json:"text"`
}

// expectRequest is a Responses exchange whose request passes check, answered by answer.
func expectRequest(answer stub.Response, check func(sentRequest) error) stub.Exchange {
	return stub.Expect(http.MethodPost, stub.OpenAIResponsesURL, func(_ http.Header, body []byte) error {
		var r sentRequest
		if err := json.Unmarshal(body, &r); err != nil {
			return err
		}
		return check(r)
	}, answer)
}

func makeSearchCall(id, arguments string) stub.OpenAIFunctionCall {
	return stub.OpenAIFunctionCall{ID: id, Name: "search_memories", Arguments: arguments}
}

// A call that offers the search lists one strict tool, search_memories, whose one argument is a bounded query, and lets
// the model choose it; the searches its answer asks for come back in order, each with its call's id and its query.
func TestASearchingCallOffersOneBoundedTool(t *testing.T) {
	t.Parallel()
	stubbed := stub.New(t, expectRequest(stub.AnswerOpenAIFunctionCalls(t, "gpt-6-luna",
		makeSearchCall("call_1", `{"query":"dinner time"}`), makeSearchCall("call_2", `{"query":"Rasa"}`)),
		func(r sentRequest) error {
			if r.ToolChoice != "auto" || len(r.Tools) != 1 || r.Tools[0].Type != "function" ||
				r.Tools[0].Name != "search_memories" || !r.Tools[0].Strict {
				return fmt.Errorf("tools %+v, choice %q: want search_memories, strict, chosen by the model", r.Tools,
					r.ToolChoice)
			}
			p := r.Tools[0].Parameters
			if q, ok := p.Properties["query"]; len(p.Properties) != 1 || !ok || q.Type != "string" || q.MaxLength == 0 ||
				!slices.Equal(p.Required, []string{"query"}) || p.AdditionalProperties {
				return fmt.Errorf("parameters %+v, want one required, bounded query and nothing else", p)
			}
			return nil
		}))
	input := contentOptionsInput
	input.Search = llm.SearchOffered
	out, err := llm.New(stubbed, apiKey, (&ledger{}).record).WriteReplyOptions(t.Context(), call, input)
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, s := range out.Searches {
		got = append(got, s.ID+" "+sensitive.RevealText(s.Query))
	}
	if want := []string{"call_1 dinner time", "call_2 Rasa"}; !slices.Equal(got, want) || out.Options != nil {
		t.Errorf("WriteReplyOptions = %q and options %+v, want searches %q and no options", got, out.Options, want)
	}
}

// A call that requires the search lists the same one tool and has the model choose it: its answer is searches alone.
func TestARequiredCallChoosesTheSearch(t *testing.T) {
	t.Parallel()
	stubbed := stub.New(t, expectRequest(stub.AnswerOpenAIFunctionCalls(t, "gpt-6-luna",
		makeSearchCall("call_1", `{"query":"dinner time"}`)),
		func(r sentRequest) error {
			if r.ToolChoice != "required" || len(r.Tools) != 1 || r.Tools[0].Name != "search_memories" {
				return fmt.Errorf("tools %+v, choice %q: want search_memories, required", r.Tools, r.ToolChoice)
			}
			return nil
		}))
	input := contentOptionsInput
	input.Search = llm.SearchRequired
	out, err := llm.New(stubbed, apiKey, (&ledger{}).record).WriteReplyOptions(t.Context(), call, input)
	if err != nil || len(out.Searches) != 1 || out.Options != nil {
		t.Errorf("WriteReplyOptions = %+v, %v; want one search and no options", out, err)
	}
}

// A call that required a search but was answered with options is unusable, as a call answered off its tools is: the
// options are dropped, since the memories never reached them.
func TestARequiredSearchAnsweredWithOptionsIsUnusable(t *testing.T) {
	t.Parallel()
	var l ledger
	stubbed := stub.New(t, expectRequest(stub.AnswerOpenAI(t, "gpt-6-luna", threeOptions),
		func(sentRequest) error { return nil }))
	input := contentOptionsInput
	input.Search = llm.SearchRequired
	out, err := llm.New(stubbed, apiKey, l.record).WriteReplyOptions(t.Context(), call, input)
	var f *llm.Failure
	if !errors.As(err, &f) || f.Kind != llm.InvalidOutput || !f.Retryable || f.Code != "tool_call" ||
		out.Options != nil {
		t.Errorf("WriteReplyOptions = %+v, %#v; want a retryable invalid output (tool_call)", out, err)
	}
	if len(l.records) != 1 || l.records[0].Outcome != llm.InvalidOutput {
		t.Errorf("usage %+v, want one record of an invalid output", l.records)
	}
}

// Each round goes back to the model as it happened: each search it asked for, then each one's result. A result lists
// the memories it showed by ref, quoting a memory once, and names one an earlier search showed by its ref alone; a
// search past the answer's last is answered that the searches are spent. A call whose searches are spent still lists
// the tool, but chooses none.
func TestEachRoundGoesBackToTheModel(t *testing.T) {
	t.Parallel()
	memory := `<memory speaker="a participant in this chat" time="2026-10-02T01:00:00.000Z">Dinner is at 19:00.</memory>`
	stubbed := stub.New(t, expectRequest(stub.AnswerOpenAI(t, "gpt-6-luna", threeOptions), func(r sentRequest) error {
		var got []string
		for _, item := range r.Input[2:] {
			got = append(got, item.Type+" "+item.CallID+" "+item.Name+item.Arguments+item.Output)
		}
		want := []string{
			`function_call call_1 search_memories{"query":"dinner"}`,
			`function_call call_2 search_memories{"query":"dinner time"}`,
			`function_call_output call_1 {"memories":[{"id":"m1","memory":` + quoteJSON(memory) + `}]}`,
			`function_call_output call_2 {"memories":[{"id":"m1"}]}`,
			`function_call call_3 search_memories{"query":"Rasa"}`,
			`function_call_output call_3 {"error":"searches_spent"}`,
		}
		if !slices.Equal(got, want) || r.Input[0].Role != "developer" || r.Input[1].Role != "user" {
			return fmt.Errorf("input after the prompt and the user's\n%s\nwant\n%s", strings.Join(got, "\n"),
				strings.Join(want, "\n"))
		}
		if r.ToolChoice != "none" || len(r.Tools) != 1 {
			return fmt.Errorf("tools %+v, choice %q: want the tool listed and none chosen", r.Tools, r.ToolChoice)
		}
		return nil
	}))
	input := contentOptionsInput
	input.Search = llm.SearchSpent
	input.Rounds = []llm.SearchRound{{
		Calls: []llm.SearchCall{{ID: "call_1", Query: sensitive.NewText("dinner")},
			{ID: "call_2", Query: sensitive.NewText("dinner time")}},
		Results: []llm.SearchResult{{Memories: []llm.SearchMemory{{Ref: "m1", Memory: sensitive.NewText(memory)}}},
			{Memories: []llm.SearchMemory{{Ref: "m1"}}}},
	}, {
		Calls:   []llm.SearchCall{{ID: "call_3", Query: sensitive.NewText("Rasa")}},
		Results: []llm.SearchResult{{Spent: true}},
	}}
	out, err := llm.New(stubbed, apiKey, (&ledger{}).record).WriteReplyOptions(t.Context(), call, input)
	if err != nil || len(out.Options) != 3 || out.Searches != nil {
		t.Errorf("WriteReplyOptions = %+v, %v; want three options", out, err)
	}
}

// quoteJSON is s as a JSON string, as the gateway's encoder writes it: markup unescaped.
func quoteJSON(s string) string {
	var out bytes.Buffer
	encoder := json.NewEncoder(&out)
	encoder.SetEscapeHTML(false)
	if err := encoder.Encode(s); err != nil {
		panic(err)
	}
	return strings.TrimSuffix(out.String(), "\n")
}

// An answer that calls a function the call did not offer, or calls search_memories off its schema, is unusable: a
// retryable invalid output, with its usage recorded.
func TestASearchTheCallDidNotOfferIsUnusable(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		offer llm.SearchOffer
		call  stub.OpenAIFunctionCall
	}{
		"no tool offered":            {llm.SearchNone, makeSearchCall("c", `{"query":"dinner"}`)},
		"the searches spent":         {llm.SearchSpent, makeSearchCall("c", `{"query":"dinner"}`)},
		"another function":           {llm.SearchOffered, stub.OpenAIFunctionCall{ID: "c", Name: "read", Arguments: `{"query":"a"}`}},
		"an empty query":             {llm.SearchOffered, makeSearchCall("c", `{"query":""}`)},
		"a query past its bound":     {llm.SearchOffered, makeSearchCall("c", `{"query":"`+strings.Repeat("a", 201)+`"}`)},
		"an argument off its schema": {llm.SearchOffered, makeSearchCall("c", `{"query":"a","limit":3}`)},
		"arguments that are no JSON": {llm.SearchOffered, makeSearchCall("c", `query=a`)},
		"no call id":                 {llm.SearchOffered, makeSearchCall("", `{"query":"a"}`)},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			var l ledger
			stubbed := stub.New(t, expectRequest(stub.AnswerOpenAIFunctionCalls(t, "gpt-6-luna", tc.call),
				func(sentRequest) error { return nil }))
			input := contentOptionsInput
			input.Search = tc.offer
			out, err := llm.New(stubbed, apiKey, l.record).WriteReplyOptions(t.Context(), call, input)
			var f *llm.Failure
			if !errors.As(err, &f) || f.Kind != llm.InvalidOutput || !f.Retryable || f.Code != "tool_call" ||
				out.Searches != nil {
				t.Errorf("WriteReplyOptions = %+v, %#v; want a retryable invalid output (tool_call)", out, err)
			}
			if len(l.records) != 1 || l.records[0].Outcome != llm.InvalidOutput || !l.records[0].Known {
				t.Errorf("usage %+v, want one known record of an invalid output", l.records)
			}
		})
	}
}

// A query the model writes, and a memory a search shows it, reach the caller only as WriteReplyOptions' searches: no
// usage record, no error's text and no log line holds them, whatever the call ends as.
func TestASearchKeepsItsQueryInItsAnswer(t *testing.T) {
	t.Parallel()
	w := sink.New(t)
	logger := logging.New(w)
	query := `{"query":"` + sink.Sentinel + `"}`
	for name, tc := range map[string]struct {
		answer stub.Response
		ok     bool
	}{
		"asked":                 {stub.AnswerOpenAIFunctionCalls(t, "gpt-6-luna", makeSearchCall("c", query)), true},
		"another function":      {stub.AnswerOpenAIFunctionCalls(t, "gpt-6-luna", stub.OpenAIFunctionCall{ID: "c", Name: "read", Arguments: query}), false},
		"refused after a round": {stub.AnswerOpenAIRefusal(t, "gpt-6-luna"), false},
	} {
		var l ledger
		stubbed := stub.New(t, expectRequest(tc.answer, func(sentRequest) error { return nil }))
		input := contentOptionsInput
		input.Search = llm.SearchOffered
		input.Rounds = []llm.SearchRound{{Calls: []llm.SearchCall{{ID: "c0", Query: sensitive.NewText(sink.Sentinel)}},
			Results: []llm.SearchResult{{Memories: []llm.SearchMemory{{Ref: "m1", Memory: sensitive.NewText(sink.Sentinel)}}}}}}
		out, err := llm.New(stubbed, apiKey, l.record).WriteReplyOptions(t.Context(), call, input)
		if tc.ok != (err == nil) {
			t.Fatalf("%s: err %v, want ok %v", name, err, tc.ok)
		}
		if tc.ok && (len(out.Searches) != 1 || sensitive.RevealText(out.Searches[0].Query) != sink.Sentinel) {
			t.Errorf("%s: WriteReplyOptions = %+v, want the search the model asked for", name, out)
		}
		printed := fmt.Sprintf("%v %+v %#v %v %v %+v", err, err, err, l.records, out, out)
		if form, held := sink.FindSentinel(printed); held {
			t.Errorf("%s: the error, the usage or the printed answer holds content, %s: %s", name, form, printed)
		}
		if err != nil {
			logger.Error("the call failed", logging.Attr.LogErr(err))
		}
	}
	sink.Clean(t, w, "the call failed")
}
