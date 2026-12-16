package llm_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"testing"

	"telephone.computer/server/llm"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/sensitive"
)

// The inputs v1's suggestion worker built for the requests in testdata/v1-requests.txt: each message and memory
// quoted by v1's renderMessage and renderMemory.
var (
	replyOptionsInput = llm.ReplyOptionsInput{
		ReplyLanguage: "the language of the target message",
		Target:        sensitive.NewText(`What time is dinner at <b>Rasa</b> & 明天见 "tomorrow"?`),
		RecentMessages: []sensitive.Text{sensitive.NewText(
			`<message sender="Aisha" time="2026-10-03T09:30:00.000Z">Dinner at &lt;Rasa&gt; &amp; co</message>`)},
		ObservedReplies: []sensitive.Text{sensitive.NewText("Not sure")},
		Memories: []sensitive.Text{sensitive.NewText(`<memory speaker="a participant in another chat" ` +
			`time="2026-10-02T01:00:00.000Z">Dinner at Rasa is at 19:00 &amp; &lt;b&gt;on time&lt;/b&gt;.</memory>`)},
	}
	// contentOptionsInput holds the sentinel as the target's words and as a memory, and has no recent messages or
	// replies.
	contentOptionsInput = llm.ReplyOptionsInput{
		ReplyLanguage: "the language of the target message",
		Target:        sensitive.NewText("When? " + sink.Sentinel),
		Memories: []sensitive.Text{sensitive.NewText(
			`<memory speaker="unknown" time="2026-10-02T01:00:00.000Z">` + sink.Sentinel + `</memory>`)},
	}
)

const threeOptions = `{"options":[{"text":"19:00.","memories":[]},{"text":"19:00, at Rasa.","memories":[]},` +
	`{"text":"19:00. Coming?","memories":[]}]}`

// An answer's options keep their order, trimmed; a repeat after folding case and white space, a blank option and an
// oversized one are dropped, and the set is never padded. An answer with no option left, or with more than three, is
// unusable.
func TestWriteReplyOptionsFoldsRepeatsAndNeverPads(t *testing.T) {
	t.Parallel()
	long := strings.Repeat("a", llm.ReplyOptionTextMax+1)
	for name, tc := range map[string]struct {
		text string
		want []string
	}{
		"three": {threeOptions, []string{"19:00.", "19:00, at Rasa.", "19:00. Coming?"}},
		"a repeat folded away": {`{"options":[{"text":" 19:00 at Rasa. ","memories":[]},` +
			`{"text":"19:00　AT  rasa.","memories":[]},{"text":"Coming?","memories":[]}]}`,
			[]string{"19:00 at Rasa.", "Coming?"}},
		"a blank and an oversized option": {`{"options":[{"text":" ","memories":[]},{"text":"19:00.","memories":[]},` +
			`{"text":"` + long + `","memories":[]}]}`, []string{"19:00."}},
		"none left": {`{"options":[{"text":"","memories":[]},{"text":"\n","memories":[]},` +
			`{"text":" ","memories":[]}]}`, nil},
		"four": {`{"options":[{"text":"a","memories":[]},{"text":"b","memories":[]},{"text":"c","memories":[]},` +
			`{"text":"d","memories":[]}]}`, nil},
		"a key off the schema":   {`{"options":[{"text":"a","memories":[],"why":"b"}]}`, nil},
		"no memories":            {`{"options":[{"text":"a"}]}`, nil},
		"a memory that is no id": {`{"options":[{"text":"a","memories":[7]}]}`, nil},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			requests, err := listV1Requests()
			if err != nil {
				t.Fatal(err)
			}
			stubbed := stub.New(t, stub.Post(stub.OpenAIResponsesURL, requests[replyOptionsRequest],
				stub.AnswerOpenAI(t, "gpt-6-luna", tc.text)))
			out, err := llm.New(stubbed, apiKey, (&ledger{}).record).WriteReplyOptions(t.Context(), call, replyOptionsInput)
			if tc.want == nil {
				var f *llm.Failure
				if !errors.As(err, &f) || f.Kind != llm.InvalidOutput || f.Code != "schema" {
					t.Errorf("WriteReplyOptions = %+v, %v; want an invalid_output (schema) failure", out, err)
				}
				return
			}
			var got []string
			for _, option := range out.Options {
				got = append(got, sensitive.RevealText(option.Text))
			}
			if err != nil || fmt.Sprint(got) != fmt.Sprint(tc.want) {
				t.Errorf("WriteReplyOptions = %q, %v; want %q", got, err, tc.want)
			}
		})
	}
}

// A refusal is a failure of its own kind, final, and still a usage record.
func TestWriteReplyOptionsRefused(t *testing.T) {
	t.Parallel()
	requests, err := listV1Requests()
	if err != nil {
		t.Fatal(err)
	}
	var l ledger
	stubbed := stub.New(t, stub.Post(stub.OpenAIResponsesURL, requests[replyOptionsRequest],
		stub.AnswerOpenAIRefusal(t, "gpt-6-luna")))
	out, err := llm.New(stubbed, apiKey, l.record).WriteReplyOptions(t.Context(), call, replyOptionsInput)
	var f *llm.Failure
	if !errors.As(err, &f) || f.Kind != llm.Refused || f.Retryable || f.Code != "refusal" || out.Options != nil ||
		out.Searches != nil {
		t.Errorf("WriteReplyOptions = %+v, %#v; want a final refusal and nothing answered", out, err)
	}
	if len(l.records) != 1 || l.records[0].Task != llm.GenerateSuggestion || l.records[0].Outcome != llm.Refused {
		t.Errorf("usage %+v, want one refused record of generate_suggestion", l.records)
	}
}

// What the call reads and what the model writes reach the caller only as WriteReplyOptions' options (lint.yml's
// answers), as sensitive text: no usage record, no error's text and no log line holds the target, a memory or an
// option, whatever the call ends as, nor do the options printed or in an error made around them.
func TestWriteReplyOptionsKeepsContentInItsAnswer(t *testing.T) {
	t.Parallel()
	w := sink.New(t)
	logger := logging.New(w)
	requests, err := listV1Requests()
	if err != nil {
		t.Fatal(err)
	}
	option := `{"text":"At ` + sink.Sentinel + `","memories":[]}`
	for name, tc := range map[string]struct {
		answer stub.Response
		ok     bool
	}{
		"answered": {stub.AnswerOpenAI(t, "gpt-6-luna", `{"options":[`+option+`]}`), true},
		"off its schema": {stub.AnswerOpenAI(t, "gpt-6-luna",
			`{"options":[`+option+`,`+option+`,`+option+`,`+option+`]}`), false},
		"refused": {stub.AnswerOpenAIRefusal(t, "gpt-6-luna"), false},
	} {
		var l ledger
		stubbed := stub.New(t, stub.Post(stub.OpenAIResponsesURL, requests[contentOptionsRequest], tc.answer))
		out, err := llm.New(stubbed, apiKey, l.record).WriteReplyOptions(t.Context(), call, contentOptionsInput)
		if tc.ok != (err == nil) {
			t.Fatalf("%s: err %v, want ok %v", name, err, tc.ok)
		}
		if tc.ok && (len(out.Options) != 1 || sensitive.RevealText(out.Options[0].Text) != "At "+sink.Sentinel) {
			t.Errorf("%s: WriteReplyOptions = %+v, want the option the model wrote", name, out)
		}
		printed := fmt.Sprintf("%v %+v %#v %v", err, err, err, l.records)
		if form, held := sink.FindSentinel(printed); held {
			t.Errorf("%s: the error or the usage holds content, %s: %s", name, form, printed)
		}
		if err != nil {
			logger.Error("the call failed", logging.Attr.LogErr(err))
		}
		kept := fmt.Errorf("keep %+v: %w", out, context.Canceled)
		if form, held := sink.FindSentinel(fmt.Sprintf("%v %+v %#v %v", out, out, out, kept)); held {
			t.Errorf("%s: printed, the options hold what the model wrote, %s", name, form)
		}
		logger.Error("the options were kept", logging.Attr.LogErr(kept))
	}
	sink.Clean(t, w, "the call failed", "the options were kept")
}

// A marker is found in a reply as two same replies are matched: case and runs of white space, a full-width space too,
// fold away on both sides.
func TestHasReplyMarkerFoldsBothSides(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		text, marker string
		want         bool
	}{
		{"We meet at 7:30 AM at the trailhead", "7:30 am", true},
		{"Jalan  SS21/37,　Damansara", "jalan ss21/37, damansara", true},
		{"We meet at 7 AM", "7:30", false},
	} {
		if got := llm.HasReplyMarker(sensitive.NewText(tc.text), tc.marker); got != tc.want {
			t.Errorf("HasReplyMarker(%q, %q) = %v; want %v", tc.text, tc.marker, got, tc.want)
		}
	}
}

// showMemories is a round of one search that showed each ref, the first time with its memory and after that by its
// ref alone, as ingest quotes a memory shown again.
func showMemories(refs ...string) llm.SearchRound {
	result := llm.SearchResult{}
	for _, ref := range refs {
		result.Memories = append(result.Memories, llm.SearchMemory{Ref: ref})
	}
	return llm.SearchRound{Calls: []llm.SearchCall{{ID: "c1", Query: sensitive.NewText("dinner")}},
		Results: []llm.SearchResult{result}}
}

// writeCitedOptions is an answer of three options, each citing its refs.
func writeCitedOptions(refs ...[]string) string {
	options := make([]map[string]any, len(refs))
	for i, r := range refs {
		options[i] = map[string]any{"text": fmt.Sprintf("Option %d.", i+1), "memories": r}
	}
	answer, err := json.Marshal(map[string]any{"options": options})
	if err != nil {
		panic(err)
	}
	return string(answer)
}

// An option keeps, of the refs it cites, only those the answer's searches showed, each once and in the answer's order:
// a ref no search showed, or one the model made up, names no memory, so it is dropped and the option stands. Past
// llm.ReplyOptionMemoriesMax, the rest are dropped too, and the schema asks for no more.
func TestAnOptionCitesOnlyTheMemoriesItsAnswerShowed(t *testing.T) {
	t.Parallel()
	var many []string
	for i := range llm.ReplyOptionMemoriesMax + 5 {
		many = append(many, "m"+strconv.Itoa(i+1))
	}
	for name, tc := range map[string]struct {
		shown []llm.SearchRound
		cited [][]string
		want  [][]string
	}{
		"a ref never shown": {[]llm.SearchRound{showMemories("m1", "m2")},
			[][]string{{"m1", "m3"}, {"m9"}, {}}, [][]string{{"m1"}, nil, nil}},
		"a ref shown again, by its ref alone, in a later round": {
			[]llm.SearchRound{showMemories("m1"), showMemories("m2", "m1")},
			[][]string{{"m2", "m1", "m2"}, {"m1"}, {}}, [][]string{{"m2", "m1"}, {"m1"}, nil}},
		"no search at all": {nil, [][]string{{"m1"}, {}, {}}, [][]string{nil, nil, nil}},
		"refs past the bound": {[]llm.SearchRound{showMemories(many...)},
			[][]string{many, {}, {}}, [][]string{many[:llm.ReplyOptionMemoriesMax], nil, nil}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			stubbed := stub.New(t, expectRequest(stub.AnswerOpenAI(t, "gpt-6-luna", writeCitedOptions(tc.cited...)),
				func(r sentRequest) error {
					if !strings.Contains(string(r.Text.Format.Schema), `"maxItems":`+strconv.Itoa(llm.ReplyOptionMemoriesMax)) {
						return errors.New("the schema does not bound an option's memories")
					}
					return nil
				}))
			input := contentOptionsInput
			input.Search, input.Rounds = llm.SearchOffered, tc.shown
			out, err := llm.New(stubbed, apiKey, (&ledger{}).record).WriteReplyOptions(t.Context(), call, input)
			if err != nil || len(out.Options) != len(tc.want) {
				t.Fatalf("WriteReplyOptions = %+v, %v; want %d options", out, err, len(tc.want))
			}
			for i, o := range out.Options {
				if !slices.Equal(o.Memories, tc.want[i]) {
					t.Errorf("option %d cites %q; want %q", i+1, o.Memories, tc.want[i])
				}
			}
		})
	}
}

// Ask's words reach the model as the input's ask, quoted as the caller quoted them; a plain generation's input has no
// ask, so it is v1's.
func TestAskReachesTheModelAsTheInputsAsk(t *testing.T) {
	t.Parallel()
	for name, ask := range map[string]string{"asked": "<ask>say I am running late</ask>", "plain": ""} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			stubbed := stub.New(t, expectRequest(stub.AnswerOpenAI(t, "gpt-6-luna", threeOptions),
				func(r sentRequest) error {
					var user map[string]any
					text, _ := r.Input[1].Content.(string)
					if err := json.Unmarshal([]byte(text), &user); err != nil {
						return err
					}
					if got, held := user["ask"]; held != (ask != "") || held && got != ask {
						return fmt.Errorf("the input's ask is %q (held %v); want %q", got, held, ask)
					}
					return nil
				}))
			input := contentOptionsInput
			input.Ask = sensitive.NewText(ask)
			if _, err := llm.New(stubbed, apiKey, (&ledger{}).record).WriteReplyOptions(t.Context(), call, input); err != nil {
				t.Fatal(err)
			}
		})
	}
}
