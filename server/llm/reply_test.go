package llm_test

import (
	"errors"
	"fmt"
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

const threeOptions = `{"options":[{"text":"19:00."},{"text":"19:00, at Rasa."},{"text":"19:00. Coming?"}]}`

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
		"a repeat folded away": {`{"options":[{"text":" 19:00 at Rasa. "},{"text":"19:00　AT  rasa."},` +
			`{"text":"Coming?"}]}`, []string{"19:00 at Rasa.", "Coming?"}},
		"a blank and an oversized option": {`{"options":[{"text":" "},{"text":"19:00."},{"text":"` + long + `"}]}`,
			[]string{"19:00."}},
		"none left":            {`{"options":[{"text":""},{"text":"\n"},{"text":" "}]}`, nil},
		"four":                 {`{"options":[{"text":"a"},{"text":"b"},{"text":"c"},{"text":"d"}]}`, nil},
		"a key off the schema": {`{"options":[{"text":"a","why":"b"}]}`, nil},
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
				got = append(got, option.Text)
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
// answers): no usage record, no error's text and no log line holds the target, a memory or an option, whatever the
// call ends as.
func TestWriteReplyOptionsKeepsContentInItsAnswer(t *testing.T) {
	t.Parallel()
	w := sink.New(t)
	logger := logging.New(w)
	requests, err := listV1Requests()
	if err != nil {
		t.Fatal(err)
	}
	option := `{"text":"At ` + sink.Sentinel + `"}`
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
		if tc.ok && (len(out.Options) != 1 || out.Options[0].Text != "At "+sink.Sentinel) {
			t.Errorf("%s: WriteReplyOptions = %+v, want the option the model wrote", name, out)
		}
		printed := fmt.Sprintf("%v %+v %#v %v", err, err, err, l.records)
		if form, held := sink.FindSentinel(printed); held {
			t.Errorf("%s: the error or the usage holds content, %s: %s", name, form, printed)
		}
		if err != nil {
			logger.Error("the call failed", logging.Attr.LogErr(err))
		}
	}
	sink.Clean(t, w, "the call failed")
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
		if got := llm.HasReplyMarker(tc.text, tc.marker); got != tc.want {
			t.Errorf("HasReplyMarker(%q, %q) = %v; want %v", tc.text, tc.marker, got, tc.want)
		}
	}
}
