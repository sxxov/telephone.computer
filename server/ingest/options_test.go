package ingest_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"telephone.computer/server/ingest"
	"telephone.computer/server/llm"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/sensitive"
)

// optionsRequest is what a test reads of a generate_suggestion request: its user content, each item after it, and its
// tool choice.
type optionsRequest = struct {
	Input []struct {
		Role    string `json:"role"`
		Content any    `json:"content"`
		Type    string `json:"type"`
		CallID  string `json:"call_id"`
		Output  string `json:"output"`
	} `json:"input"`
	ToolChoice string `json:"tool_choice"`
}

// listOutputs is each search result r carries, in order.
func listOutputs(r optionsRequest) []string {
	var out []string
	for _, item := range r.Input {
		if item.Type == "function_call_output" {
			out = append(out, item.Output)
		}
	}
	return out
}

// decodeUserInput is r's user content, decoded.
func decodeUserInput(r optionsRequest) (map[string]any, error) {
	var in map[string]any
	text, _ := r.Input[1].Content.(string)
	return in, json.Unmarshal([]byte(text), &in)
}

// answerAfter answers the request that carries searches results, the call after them, with answer, and hands the
// request to seen.
func answerAfter(searches int, answer stub.Response, seen func(optionsRequest)) stub.Exchange {
	return stub.Expect(http.MethodPost, stub.OpenAIResponsesURL, func(_ http.Header, body []byte) error {
		var r optionsRequest
		if err := json.Unmarshal(body, &r); err != nil {
			return err
		}
		if n := len(listOutputs(r)); n != searches {
			return fmt.Errorf("carries %d results, not %d", n, searches)
		}
		if seen != nil {
			seen(r)
		}
		return nil
	}, answer)
}

// embedQuery answers the embedding of query alone.
func embedQuery(t *testing.T, query string) stub.Exchange {
	return stub.Expect(http.MethodPost, stub.OpenAIEmbeddingsURL, func(_ http.Header, body []byte) error {
		var r struct {
			Input []string `json:"input"`
		}
		if err := json.Unmarshal(body, &r); err != nil {
			return err
		}
		if !slices.Equal(r.Input, []string{query}) {
			return fmt.Errorf("embeds %q, not %q", r.Input, query)
		}
		return nil
	}, stub.AnswerOpenAIEmbeddings(t, embedModel, 1, llm.EmbedDims))
}

// askSearches asks for one search a query, with call ids numbered from first.
func askSearches(t *testing.T, first int, queries ...string) stub.Response {
	calls := make([]stub.OpenAIFunctionCall, len(queries))
	for i, q := range queries {
		arguments, err := json.Marshal(map[string]string{"query": q})
		if err != nil {
			t.Fatal(err)
		}
		calls[i] = stub.OpenAIFunctionCall{ID: "call_" + strconv.Itoa(first+i), Name: "search_memories",
			Arguments: string(arguments)}
	}
	return stub.AnswerOpenAIFunctionCalls(t, luna, calls...)
}

// answerAfterOneSearch answers an answer's required first call with one search, which shows nothing, and the call
// after it with three options, handing the first call's request to seen.
func answerAfterOneSearch(t *testing.T, seen func(optionsRequest)) []stub.Exchange {
	return []stub.Exchange{answerAfter(0, askSearches(t, 1, "dinner"), seen), embedQuery(t, "dinner"),
		answerAfter(1, stub.AnswerOpenAI(t, luna, threeOptions), nil)}
}

const threeOptions = `{"options":[{"text":"19:00.","memories":[]},{"text":"19:00, at Rasa.","memories":[]},` +
	`{"text":"19:00. Coming?","memories":[]}]}`

// makeTarget returns Aisha's question to Daniel, with no bundle.
func makeTarget() ingest.Target {
	return ingest.Target{Tenant: "t1", Key: "g1",
		Message: ingest.Message{ID: "q", SentAt: stampMinute(40), Sender: aisha, Parts: makeText("What time is dinner?")},
		Names:   map[string]sensitive.Text{aisha: sensitive.NewText("Aisha"), me: sensitive.NewText("Daniel")},
		Self:    []string{me}}
}

// space is a Space's memories as a test's SearchFn finds them: by query, best first. It records each query and
// whether its vector was the query's embedding.
type space struct {
	found   map[string][]ingest.Evidence
	failing string
	mu      sync.Mutex
	asked   []string
}

func (s *space) search(_ context.Context, query sensitive.Text, vector []float32) ([]ingest.Evidence, error) {
	q := sensitive.RevealText(query)
	s.mu.Lock()
	s.asked = append(s.asked, q)
	s.mu.Unlock()
	if len(vector) != llm.EmbedDims || vector[0] != 1 {
		return nil, fmt.Errorf("searched %q without its embedding", q)
	}
	if q == s.failing {
		return nil, errors.New("the search failed: " + q)
	}
	return s.found[q], nil
}

// The memories the cases find: a fact stated in the target's chat, one from another member's chat, and a third.
var (
	dinner = ingest.Evidence{MemoryKey: ingest.MemoryKey{Owner: "ana", Chat: "chat-ana", Memory: "M1"},
		Content:     sensitive.NewText(`Dinner at Rasa is at 19:00 & <b>on time</b>.`),
		SourceStart: time.Date(2026, 10, 2, 1, 0, 0, 0, time.UTC), SameChat: true}
	booked = ingest.Evidence{MemoryKey: ingest.MemoryKey{Owner: "bob", Chat: "chat-bob", Memory: "M2"},
		Content: sensitive.NewText("Bob booked a table for six."), SourceStart: time.Date(2026, 10, 1, 8, 30, 0, 0, time.UTC)}
	parking = ingest.Evidence{MemoryKey: ingest.MemoryKey{Owner: "bob", Chat: "chat-bob", Memory: "M3"},
		Content: sensitive.NewText("Parking is behind Rasa."), SourceStart: time.Date(2026, 10, 1, 9, 0, 0, 0, time.UTC)}
)

// An option's text is the model's, so it travels from the gateway towards its row as sensitive text: printed, or in an
// error made around what the answer wrote, and in that error's log line, it shows none of what the model wrote.
func TestWrittenOptionsPrintRedacted(t *testing.T) {
	t.Parallel()
	written := `{"options":[{"text":"19:00, code ` + sink.Sentinel + `","memories":[]}]}`
	stubbed := stub.New(t, answerAfter(0, askSearches(t, 1, "dinner"), nil), embedQuery(t, "dinner"),
		answerAfter(1, stub.AnswerOpenAI(t, luna, written), nil))
	w, err := ingest.WriteOptions(t.Context(), llm.New(stubbed, apiKey, func(context.Context, llm.Usage) {}),
		makeTarget(), (&space{}).search, sensitive.Text{})
	if err != nil || len(w.Options) != 1 {
		t.Fatalf("WriteOptions wrote %d options, err %v; want one", len(w.Options), err)
	}
	log := sink.New(t)
	sink.CheckPrinted(t, log, w, "it was kept", func(err error) {
		logging.New(log).Error("it was kept", logging.Attr.LogErr(err))
	})
}

// A memory found in a copy of the target's chat is labelled as stated by a participant in this chat, any other as by a
// participant in another chat, each at the time its first cited message was sent, quoted as data. The query reaches
// the search with its own embedding.
func TestEachMemoryIsLabelledByTheChatItCameFrom(t *testing.T) {
	t.Parallel()
	var result []string
	stubbed := stub.New(t, answerAfter(0, askSearches(t, 1, "dinner"), nil), embedQuery(t, "dinner"),
		answerAfter(1, stub.AnswerOpenAI(t, luna, threeOptions), func(r optionsRequest) { result = listOutputs(r) }))
	s := &space{found: map[string][]ingest.Evidence{"dinner": {dinner, booked}}}
	w, err := ingest.WriteOptions(t.Context(), llm.New(stubbed, apiKey, func(context.Context, llm.Usage) {}),
		makeTarget(), s.search, sensitive.Text{})
	if err != nil {
		t.Fatal(err)
	}
	want := `{"memories":[{"id":"m1","memory":"<memory speaker=\"a participant in this chat\" ` +
		`time=\"2026-10-02T01:00:00.000Z\">Dinner at Rasa is at 19:00 &amp; &lt;b&gt;on time&lt;/b&gt;.</memory>"},` +
		`{"id":"m2","memory":"<memory speaker=\"a participant in another chat\" time=\"2026-10-01T08:30:00.000Z\">` +
		`Bob booked a table for six.</memory>"}]}`
	if !slices.Equal(result, []string{want}) {
		t.Errorf("the search's result\n%s\nwant\n%s", result, want)
	}
	if len(w.Options) != 3 || w.Searches != 1 || !slices.Equal(s.asked, []string{"dinner"}) {
		t.Errorf("wrote %+v after searching %q, want three options and one search", w, s.asked)
	}
}

// The target's bundle reaches the model in timeline order whatever order it came in, quoted as data and named as the
// prompt names senders (the user, a display name, or a participant), with blank messages left out, the nearest kept
// when they pass their bound, and the replies, earliest first, as their text.
func TestTheBundleReachesTheModelInTimelineOrder(t *testing.T) {
	t.Parallel()
	long := strings.Repeat("x", 1_900)
	for name, tc := range map[string]struct {
		context []ingest.Message
		recent  []any
	}{
		"in any order": {
			context: []ingest.Message{
				{ID: "c2", SentAt: stampMinute(38), Sender: me, Parts: makeText("Rasa again?")},
				{ID: "c3", SentAt: stampMinute(39), Sender: "stranger", Parts: makeText(`"Yes" <3`)},
				{ID: "c0", SentAt: stampMinute(10), Sender: aisha, Parts: makeText("Dinner Friday?")},
				{ID: "c1", SentAt: stampMinute(20), Sender: aisha, Parts: makeText(" ")},
			},
			recent: []any{
				`<message sender="Aisha" time="2026-10-03T09:10:00.000Z">Dinner Friday?</message>`,
				`<message sender="the user" time="2026-10-03T09:38:00.000Z">Rasa again?</message>`,
				`<message sender="a participant" time="2026-10-03T09:39:00.000Z">"Yes" &lt;3</message>`,
			},
		},
		"past their bound, the nearest": {
			context: []ingest.Message{
				{ID: "c0", SentAt: stampMinute(10), Sender: aisha, Parts: makeText("a" + long)},
				{ID: "c1", SentAt: stampMinute(20), Sender: aisha, Parts: makeText("b" + long)},
				{ID: "c2", SentAt: stampMinute(30), Sender: aisha, Parts: makeText("c" + long)},
				{ID: "c3", SentAt: stampMinute(39), Sender: aisha, Parts: makeText("d" + long)},
			},
			recent: []any{
				`<message sender="Aisha" time="2026-10-03T09:20:00.000Z">b` + long + `</message>`,
				`<message sender="Aisha" time="2026-10-03T09:30:00.000Z">c` + long + `</message>`,
				`<message sender="Aisha" time="2026-10-03T09:39:00.000Z">d` + long + `</message>`,
			},
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			var in map[string]any
			var decoded error
			stubbed := stub.New(t, answerAfterOneSearch(t, func(r optionsRequest) {
				in, decoded = decodeUserInput(r)
			})...)
			target := makeTarget()
			target.Context = tc.context
			target.Replies = []ingest.Message{
				{ID: "r2", SentAt: stampMinute(42), Sender: me, Parts: makeText("Not sure")},
				{ID: "r1", SentAt: stampMinute(41), Sender: aisha, Parts: makeText("Anyone?")},
			}
			if _, err := ingest.WriteOptions(t.Context(), llm.New(stubbed, apiKey, func(context.Context, llm.Usage) {}),
				target, (&space{}).search, sensitive.Text{}); err != nil || decoded != nil {
				t.Fatal(err, decoded)
			}
			if fmt.Sprint(in["recentMessages"]) != fmt.Sprint(tc.recent) {
				t.Errorf("recentMessages\n%q\nwant\n%q", in["recentMessages"], tc.recent)
			}
			if want := []any{"Anyone?", "Not sure"}; fmt.Sprint(in["observedReplies"]) != fmt.Sprint(want) ||
				in["target"] != "What time is dinner?" || in["replyLanguage"] != "the language of the target message" {
				t.Errorf("input %v, want the target, v1's language and the replies %q", in, want)
			}
		})
	}
}

// Refs are numbered across the answer: a second search's new memories take the refs after the first search's.
func TestTwoSearchesNumberTheirRefsAcrossTheAnswer(t *testing.T) {
	t.Parallel()
	var second []string
	stubbed := stub.New(t, answerAfter(0, askSearches(t, 1, "dinner"), nil), embedQuery(t, "dinner"),
		answerAfter(1, askSearches(t, 2, "parking"), nil), embedQuery(t, "parking"),
		answerAfter(2, stub.AnswerOpenAI(t, luna, threeOptions), func(r optionsRequest) { second = listOutputs(r) }))
	s := &space{found: map[string][]ingest.Evidence{"dinner": {dinner, booked}, "parking": {parking}}}
	w, err := ingest.WriteOptions(t.Context(), llm.New(stubbed, apiKey, func(context.Context, llm.Usage) {}),
		makeTarget(), s.search, sensitive.Text{})
	if err != nil {
		t.Fatal(err)
	}
	if len(second) != 2 || !strings.HasPrefix(second[0], `{"memories":[{"id":"m1",`) ||
		!strings.Contains(second[0], `{"id":"m2",`) || !strings.HasPrefix(second[1], `{"memories":[{"id":"m3","memory":`) {
		t.Errorf("results %q, want m1 and m2, then m3", second)
	}
	if want := []ingest.MemoryKey{dinner.MemoryKey, booked.MemoryKey, parking.MemoryKey}; !slices.Equal(w.Shown, want) ||
		w.Searches != 2 {
		t.Errorf("showed %v in %d searches, want %v in two", w.Shown, w.Searches, want)
	}
}

// A memory a later search finds again keeps the ref it was first shown with and is named by it alone, never quoted
// twice, nor shown twice; the new memory beside it takes the next ref. Two searches in one round each count.
func TestAMemoryShownTwiceKeepsItsFirstRef(t *testing.T) {
	t.Parallel()
	var results []string
	stubbed := stub.New(t, answerAfter(0, askSearches(t, 1, "dinner", "table"), nil), embedQuery(t, "dinner"),
		embedQuery(t, "table"),
		answerAfter(2, stub.AnswerOpenAI(t, luna, threeOptions), func(r optionsRequest) { results = listOutputs(r) }))
	s := &space{found: map[string][]ingest.Evidence{"dinner": {dinner}, "table": {booked, dinner}}}
	w, err := ingest.WriteOptions(t.Context(), llm.New(stubbed, apiKey, func(context.Context, llm.Usage) {}),
		makeTarget(), s.search, sensitive.Text{})
	if err != nil {
		t.Fatal(err)
	}
	if len(results) != 2 || !strings.HasPrefix(results[1], `{"memories":[{"id":"m2","memory":`) ||
		!strings.HasSuffix(results[1], `},{"id":"m1"}]}`) {
		t.Errorf("results %q, want the second naming m2 in full and m1 by its ref alone", results)
	}
	if want := []ingest.MemoryKey{dinner.MemoryKey, booked.MemoryKey}; !slices.Equal(w.Shown, want) || w.Searches != 2 {
		t.Errorf("showed %v in %d searches, want %v in two", w.Shown, w.Searches, want)
	}
}

// A best memory that alone measures past a search's bound is skipped, neither shown nor a dependency, and the smaller
// ones after it are still shown, best first, taking the refs it never took: one long memory cannot blank a result.
func TestAMemoryTooLongToShowLeavesTheRestShown(t *testing.T) {
	t.Parallel()
	long := ingest.Evidence{MemoryKey: ingest.MemoryKey{Owner: "eve", Chat: "chat-eve", Memory: "M9"},
		Content: sensitive.NewText(strings.Repeat(`"`, 4_100)), SourceStart: time.Date(2026, 10, 1, 7, 0, 0, 0, time.UTC)}
	var result []string
	stubbed := stub.New(t, answerAfter(0, askSearches(t, 1, "dinner"), nil), embedQuery(t, "dinner"),
		answerAfter(1, stub.AnswerOpenAI(t, luna, threeOptions), func(r optionsRequest) { result = listOutputs(r) }))
	s := &space{found: map[string][]ingest.Evidence{"dinner": {long, dinner, booked}}}
	w, err := ingest.WriteOptions(t.Context(), llm.New(stubbed, apiKey, func(context.Context, llm.Usage) {}),
		makeTarget(), s.search, sensitive.Text{})
	if err != nil {
		t.Fatal(err)
	}
	first := `{"memories":[{"id":"m1","memory":"<memory speaker=\"a participant in this chat\"`
	second := `{"id":"m2","memory":"<memory speaker=\"a participant in another chat\"`
	if len(result) != 1 || !strings.HasPrefix(result[0], first) || !strings.Contains(result[0], second) ||
		strings.Contains(result[0], `m3`) {
		t.Errorf("result %q, want dinner as m1 and the booking as m2, the long memory left out", result)
	}
	if want := []ingest.MemoryKey{dinner.MemoryKey, booked.MemoryKey}; !slices.Equal(w.Shown, want) {
		t.Errorf("showed %v, want %v", w.Shown, want)
	}
}

// listQueries is the queries q0 to q(n-1).
func listQueries(n int) []string {
	out := make([]string, n)
	for i := range out {
		out[i] = "q" + strconv.Itoa(i)
	}
	return out
}

// After nineteen searches, a round of three runs only the twentieth: the other two run no search, count nothing, and
// are answered that the searches are spent. The call after, the twenty-first, offers no tool, and answers options.
func TestARoundsCallsPastTheTwentiethSearchRunNone(t *testing.T) {
	t.Parallel()
	queries := listQueries(22)
	var exchanges []stub.Exchange
	for i, q := range queries[:19] {
		exchanges = append(exchanges, answerAfter(i, askSearches(t, i+1, q), nil), embedQuery(t, q))
	}
	var last []string
	var choice string
	exchanges = append(exchanges, answerAfter(19, askSearches(t, 20, queries[19:]...), nil), embedQuery(t, queries[19]),
		answerAfter(22, stub.AnswerOpenAI(t, luna, threeOptions), func(r optionsRequest) {
			last, choice = listOutputs(r)[19:], r.ToolChoice
		}))
	stubbed := stub.New(t, exchanges...)
	s := &space{}
	w, err := ingest.WriteOptions(t.Context(), llm.New(stubbed, apiKey, func(context.Context, llm.Usage) {}),
		makeTarget(), s.search, sensitive.Text{})
	if err != nil {
		t.Fatal(err)
	}
	spent := `{"error":"searches_spent"}`
	if want := []string{`{"memories":[]}`, spent, spent}; !slices.Equal(last, want) {
		t.Errorf("the last round's results %q, want %q", last, want)
	}
	if !slices.Equal(s.asked, queries[:20]) || w.Searches != 20 || len(w.Options) != 3 {
		t.Errorf("searched %q, counted %d and wrote %+v; want the first twenty searched and counted, and options",
			s.asked, w.Searches, w.Options)
	}
	if choice != "none" {
		t.Errorf("the twenty-first call's tool choice %q, want none", choice)
	}
}

// An answer's first call requires a search, so the Space's memories reach every answer, Ask's too; each later call
// leaves the choice to the model.
func TestOnlyTheFirstCallRequiresASearch(t *testing.T) {
	t.Parallel()
	for name, ask := range map[string]string{"a generation": "", "an ask": "Say yes"} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			var choices []string
			record := func(r optionsRequest) { choices = append(choices, r.ToolChoice) }
			stubbed := stub.New(t, answerAfter(0, askSearches(t, 1, "dinner"), record), embedQuery(t, "dinner"),
				answerAfter(1, askSearches(t, 2, "Rasa"), record), embedQuery(t, "Rasa"),
				answerAfter(2, stub.AnswerOpenAI(t, luna, threeOptions), record))
			w, err := ingest.WriteOptions(t.Context(), llm.New(stubbed, apiKey, func(context.Context, llm.Usage) {}),
				makeTarget(), (&space{}).search, sensitive.NewText(ask))
			if want := []string{"required", "auto", "auto"}; err != nil || !slices.Equal(choices, want) ||
				w.Searches != 2 || len(w.Options) != 3 {
				t.Errorf("tool choices %q, WriteOptions = %+v, %v; want %q, two searches and three options", choices, w,
					err, want)
			}
		})
	}
}

// A first call answered with options, though it required a search, ends the answer unusable, with no option and no
// search counted.
func TestAFirstCallAnsweredWithoutSearchingIsUnusable(t *testing.T) {
	t.Parallel()
	stubbed := stub.New(t, answerAfter(0, stub.AnswerOpenAI(t, luna, threeOptions), nil))
	w, err := ingest.WriteOptions(t.Context(), llm.New(stubbed, apiKey, func(context.Context, llm.Usage) {}),
		makeTarget(), (&space{}).search, sensitive.Text{})
	var f *llm.Failure
	if !errors.As(err, &f) || f.Kind != llm.InvalidOutput || f.Code != "tool_call" || w.Options != nil ||
		w.Searches != 0 {
		t.Errorf("WriteOptions = %+v, %v; want an invalid output (tool_call), no option and no search", w, err)
	}
}

// Every answer ends: after twenty searches, the twenty-first call offers no tool, and a model that calls it anyway
// has answered unusably, which ends the answer with its twenty searches counted.
func TestTheTwentyFirstCallOffersNoTool(t *testing.T) {
	t.Parallel()
	queries := listQueries(21)
	var exchanges []stub.Exchange
	for i, q := range queries[:20] {
		exchanges = append(exchanges, answerAfter(i, askSearches(t, i+1, q), nil), embedQuery(t, q))
	}
	var choice string
	exchanges = append(exchanges, answerAfter(20, askSearches(t, 21, queries[20]), func(r optionsRequest) {
		choice = r.ToolChoice
	}))
	stubbed := stub.New(t, exchanges...)
	s := &space{}
	w, err := ingest.WriteOptions(t.Context(), llm.New(stubbed, apiKey, func(context.Context, llm.Usage) {}),
		makeTarget(), s.search, sensitive.Text{})
	var f *llm.Failure
	if !errors.As(err, &f) || f.Kind != llm.InvalidOutput || f.Code != "tool_call" {
		t.Errorf("err %v, want the twenty-first call's search refused as an invalid output", err)
	}
	if choice != "none" || w.Searches != 20 || len(s.asked) != 20 || w.Options != nil {
		t.Errorf("tool choice %q, %d searches counted of %d run, options %+v; want none, twenty and none",
			choice, w.Searches, len(s.asked), w.Options)
	}
}

// A search that fails ends the answer with its error, no option and no further call, and counts as run with those
// before it. The error holds nothing of the query.
func TestASearchErrorEndsTheAnswerWithItsSearchesCounted(t *testing.T) {
	t.Parallel()
	stubbed := stub.New(t, answerAfter(0, askSearches(t, 1, "dinner"), nil), embedQuery(t, "dinner"),
		answerAfter(1, askSearches(t, 2, sink.Sentinel), nil), embedQuery(t, sink.Sentinel))
	s := &space{found: map[string][]ingest.Evidence{"dinner": {dinner}}, failing: sink.Sentinel}
	w, err := ingest.WriteOptions(t.Context(), llm.New(stubbed, apiKey, func(context.Context, llm.Usage) {}),
		makeTarget(), s.search, sensitive.Text{})
	if err == nil || w.Searches != 2 || w.Options != nil || !slices.Equal(w.Shown, []ingest.MemoryKey{dinner.MemoryKey}) {
		t.Errorf("WriteOptions = %+v, %v; want the error, two searches counted, m1 shown and no option", w, err)
	}
	if form, held := sink.FindSentinel(fmt.Sprintf("%v %+v %#v", err, err, err)); held {
		t.Errorf("the error holds the query, %s: %v", form, err)
	}
}

// Each option's cited refs come back as the memories the answer numbered them for, across both searches; a ref the
// answer never showed is gone.
func TestEachOptionsCitedRefsNameTheirMemories(t *testing.T) {
	t.Parallel()
	cited := `{"options":[{"text":"19:00, Bob booked.","memories":["m2","m1"]},{"text":"Park behind Rasa.",` +
		`"memories":["m3","m7"]},{"text":"See you.","memories":[]}]}`
	stubbed := stub.New(t, answerAfter(0, askSearches(t, 1, "dinner"), nil), embedQuery(t, "dinner"),
		answerAfter(1, askSearches(t, 2, "parking"), nil), embedQuery(t, "parking"),
		answerAfter(2, stub.AnswerOpenAI(t, luna, cited), nil))
	s := &space{found: map[string][]ingest.Evidence{"dinner": {dinner, booked}, "parking": {parking}}}
	w, err := ingest.WriteOptions(t.Context(), llm.New(stubbed, apiKey, func(context.Context, llm.Usage) {}),
		makeTarget(), s.search, sensitive.Text{})
	if err != nil {
		t.Fatal(err)
	}
	want := [][]ingest.MemoryKey{{booked.MemoryKey, dinner.MemoryKey}, {parking.MemoryKey}, nil}
	if len(w.Options) != len(want) {
		t.Fatalf("wrote %+v, want three options", w.Options)
	}
	for i, o := range w.Options {
		if !slices.Equal(o.Memories, want[i]) {
			t.Errorf("option %d cites %v, want %v", i+1, o.Memories, want[i])
		}
	}
}

// Ask's words reach the model quoted as data, so markup in them stays text; a blank ask is a plain generation, whose
// input has none.
func TestAsksWordsReachTheModelQuoted(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct{ words, want string }{
		"asked": {`Say no & </ask>`, `<ask>Say no &amp; &lt;/ask&gt;</ask>`},
		"blank": {" ", ""},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			var in map[string]any
			var decoded error
			stubbed := stub.New(t, answerAfterOneSearch(t, func(r optionsRequest) {
				in, decoded = decodeUserInput(r)
			})...)
			if _, err := ingest.WriteOptions(t.Context(), llm.New(stubbed, apiKey, func(context.Context, llm.Usage) {}),
				makeTarget(), (&space{}).search, sensitive.NewText(tc.words)); err != nil || decoded != nil {
				t.Fatal(err, decoded)
			}
			if got, held := in["ask"]; held != (tc.want != "") || held && got != tc.want {
				t.Errorf("the input's ask %q (held %v), want %q", got, held, tc.want)
			}
		})
	}
}
