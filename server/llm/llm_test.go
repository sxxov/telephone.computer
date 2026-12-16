package llm_test

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/synctest"

	"telephone.computer/server/llm"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/sensitive"
)

// The request bodies v1's gateway sent for the inputs below, in testdata/v1-requests.txt as v1's own code printed
// them: extract_window, classify_replyability, describe_media, embeddings, and generate_suggestion for replyOptionsInput
// and for contentOptionsInput, with the suggestion prompt's one cut and the search_memories paragraph that replaces it
// (a call offering no tool sends v1's request otherwise), and extract_window's calendar cut (its prompt, its schema's
// calendar member and the prior memories' entries). The port sends the same bytes, so the model reads what the evals
// measured.
const (
	extractRequest = iota
	classifyRequest
	describeRequest
	embedRequest
	replyOptionsRequest
	contentOptionsRequest
)

func listV1Requests() ([]string, error) {
	return stub.ReadLines("testdata/v1-requests.txt", contentOptionsRequest+1)
}

var (
	participants = []llm.ExtractParticipant{{ID: "p1", Name: sensitive.NewText("Aisha")},
		{ID: "p2", Name: sensitive.NewText("Daniel"), Self: true}}
	messages = []llm.ExtractMessage{
		{ID: "s1", SentAt: "2026-10-03T09:30:00.000Z", Sender: "p1",
			Text: sensitive.NewText("Dinner at <b>Rasa</b> & 明天见 \"7pm\"\n?")},
		{ID: "s2", SentAt: "2026-10-03T09:32:00.000Z", Sender: "p2", Text: sensitive.NewText("ok"), ReplyTo: "s1",
			Truncated: true},
	}
	extractInput = llm.ExtractInput{
		MaxMemories: 32, Participants: participants, Messages: messages, Remember: "s1",
		Memories: []llm.ExtractPriorMemory{{
			ID: "m1", Memory: sensitive.NewText(
				`<memory speaker="p1" time="2026-09-23T01:00:00.000Z">The workshop is on 2026-10-05.</memory>`),
		}},
	}
	classifyInput = llm.ClassifyInput{Participants: participants, Messages: messages, Targets: []string{"s1"}}
	call          = llm.Call{Tenant: "t1", Key: "k"}
	// apiKey is the gateway's key: the stubs answer whatever key a request carries.
	apiKey = sensitive.NewSecret("key")
)

// The gateway sends OpenAI its key as the bearer token, revealed there alone: printing the gateway, as a value or
// inside one, shows no key.
func TestTheKeyGoesOnlyToOpenAI(t *testing.T) {
	t.Parallel()
	key := "sk-" + sink.Sentinel
	requests, err := listV1Requests()
	if err != nil {
		t.Fatal(err)
	}
	stubbed := stub.New(t, stub.Post(stub.OpenAIResponsesURL, requests[classifyRequest],
		stub.AnswerOpenAI(t, "gpt-6-luna", noTargets)))
	gateway := llm.New(stubbed, sensitive.NewSecret(key), (&ledger{}).record)
	if _, err := gateway.Classify(t.Context(), call, classifyInput); err != nil {
		t.Fatal(err)
	}
	if seen := stub.ListSent(stubbed); len(seen) != 1 || seen[0].Authorization != "Bearer "+key {
		t.Errorf("the requests carried %d Authorization headers, want one bearer of the key", len(seen))
	}
	for _, printed := range []string{
		fmt.Sprintf("%v", gateway), fmt.Sprintf("%+v", gateway), fmt.Sprintf("%#v", gateway),
		fmt.Sprintf("%+v", struct{ Models *llm.Gateway }{gateway}),
	} {
		if form, holds := sink.FindSentinel(printed); holds {
			t.Errorf("printing the gateway shows its key, %s: %s", form, printed)
		}
	}
}

// answerStatus returns an error answer of code, with header and body.
func answerStatus(code int, header http.Header, body string) stub.Response {
	return stub.Response{Status: code, Header: header, Body: stub.Body(body)}
}

// ledger keeps every usage record a gateway writes.
type ledger struct {
	mu      sync.Mutex
	records []llm.Usage
}

func (l *ledger) record(_ context.Context, u llm.Usage) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.records = append(l.records, u)
}

func TestRequestsAreV1s(t *testing.T) {
	t.Parallel()
	vector := make([]float64, llm.EmbedDims)
	vector[0] = 1
	// The vectors arrive out of order; the gateway puts them in the inputs' order.
	embedded := stub.AnswerJSON(t, http.StatusOK, map[string]any{"object": "list", "model": "text-embedding-3-small",
		"data": []any{
			map[string]any{"object": "embedding", "index": 1, "embedding": vector},
			map[string]any{"object": "embedding", "index": 0, "embedding": vector},
		}, "usage": map[string]any{"prompt_tokens": 9, "total_tokens": 9}})
	png := sensitive.NewMedia([]byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n', 1, 2, 3})
	for name, tc := range map[string]struct {
		url     string
		request int
		answer  stub.Response
		call    func(context.Context, *llm.Gateway) error
	}{
		"extract_window": {stub.OpenAIResponsesURL, extractRequest, stub.AnswerOpenAI(t, "gpt-6-luna", `{"memories":[]}`),
			func(ctx context.Context, g *llm.Gateway) error {
				_, err := g.Extract(ctx, call, extractInput)
				return err
			}},
		"classify_replyability": {stub.OpenAIResponsesURL, classifyRequest,
			stub.AnswerOpenAI(t, "gpt-6-luna", `{"targets":[{"id":"s1","replyable":true}]}`),
			func(ctx context.Context, g *llm.Gateway) error {
				_, err := g.Classify(ctx, call, classifyInput)
				return err
			}},
		"describe_media, answered by a dated snapshot": {stub.OpenAIResponsesURL, describeRequest,
			stub.AnswerOpenAI(t, "gpt-6-luna-2026-09-30", `{"text":"OPEN 9-5"}`),
			func(ctx context.Context, g *llm.Gateway) error {
				_, err := g.DescribeImage(ctx, call, llm.Image{Type: "image/png", Bytes: png})
				return err
			}},
		"generate_suggestion": {stub.OpenAIResponsesURL, replyOptionsRequest,
			stub.AnswerOpenAI(t, "gpt-6-luna", threeOptions), func(ctx context.Context, g *llm.Gateway) error {
				_, err := g.WriteReplyOptions(ctx, call, replyOptionsInput)
				return err
			}},
		"generate_suggestion, with no recent messages or replies": {stub.OpenAIResponsesURL, contentOptionsRequest,
			stub.AnswerOpenAI(t, "gpt-6-luna", threeOptions), func(ctx context.Context, g *llm.Gateway) error {
				_, err := g.WriteReplyOptions(ctx, call, contentOptionsInput)
				return err
			}},
		"embeddings": {stub.OpenAIEmbeddingsURL, embedRequest, embedded, func(ctx context.Context, g *llm.Gateway) error {
			_, err := g.Embed(ctx, call, []sensitive.Text{sensitive.NewText("明天见 at <b>7</b>"), sensitive.NewText("second")})
			return err
		}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			requests, err := listV1Requests()
			if err != nil {
				t.Fatal(err)
			}
			var l ledger
			gateway := llm.New(stub.New(t, stub.Post(tc.url, requests[tc.request], tc.answer)), apiKey, l.record)
			if err := tc.call(t.Context(), gateway); err != nil {
				t.Fatalf("call: %v", err)
			}
			if len(l.records) != 1 || l.records[0].Outcome != llm.OK || !l.records[0].Known {
				t.Errorf("usage %+v, want one known record of an ok call", l.records)
			}
		})
	}
}

func TestExtractReadsTheMemoriesAndPricesTheCall(t *testing.T) {
	t.Parallel()
	text := `{"memories":[{"content":"Aisha invited Daniel to dinner at Rasa.","sourceRefIds":["s1"],` +
		`"speakerRef":"p1","subjectRef":null,"supersedesIds":["m1"]}]}`
	requests, err := listV1Requests()
	if err != nil {
		t.Fatal(err)
	}
	var l ledger
	stubbed := stub.New(t, stub.Post(stub.OpenAIResponsesURL, requests[extractRequest],
		stub.AnswerOpenAI(t, "gpt-6-luna", text)))
	out, err := llm.New(stubbed, apiKey, l.record).Extract(t.Context(), call, extractInput)
	if err != nil {
		t.Fatal(err)
	}
	want := llm.ExtractOutput{Memories: []llm.ExtractMemory{{
		Content: sensitive.NewText("Aisha invited Daniel to dinner at Rasa."), SourceRefIDs: []string{"s1"},
		SpeakerRef: "p1", SupersedesIDs: []string{"m1"},
	}}}
	if fmt.Sprintf("%+v", out) != fmt.Sprintf("%+v", want) || len(out.Memories) != 1 ||
		sensitive.RevealText(out.Memories[0].Content) != sensitive.RevealText(want.Memories[0].Content) {
		t.Errorf("Extract = %+v\nwant %+v, and the content the model wrote", out, want)
	}
	// 800 uncached and 200 cached input tokens, 200 visible and 100 reasoning output tokens, at gpt-6-luna's rates.
	wantUsage := llm.Usage{Tenant: "t1", Task: llm.ExtractWindow, Model: "gpt-6-luna", Outcome: llm.OK, Known: true,
		InputTokens: 1000, CachedTokens: 200, OutputTokens: 300, ReasoningTokens: 100, CostMicros: 232}
	if !slices.Equal(l.records, []llm.Usage{wantUsage}) {
		t.Errorf("usage %+v, want %+v", l.records, wantUsage)
	}
}

// The gateway checks each memory against the call it answers: one citing a message the call never showed is dropped
// with its reason, and the other stands.
func TestExtractDropsWhatTheCallDidNotShow(t *testing.T) {
	t.Parallel()
	text := `{"memories":[{"content":"Aisha invited Daniel to dinner.","sourceRefIds":["s1"],"speakerRef":"p1",` +
		`"subjectRef":"p2","supersedesIds":[]},{"content":"Invented.","sourceRefIds":["s9"],` +
		`"speakerRef":"p1","subjectRef":null,"supersedesIds":[]}]}`
	requests, err := listV1Requests()
	if err != nil {
		t.Fatal(err)
	}
	stubbed := stub.New(t, stub.Post(stub.OpenAIResponsesURL, requests[extractRequest],
		stub.AnswerOpenAI(t, "gpt-6-luna", text)))
	out, err := llm.New(stubbed, apiKey, (&ledger{}).record).Extract(t.Context(), call, extractInput)
	if err != nil {
		t.Fatal(err)
	}
	if len(out.Memories) != 1 || sensitive.RevealText(out.Memories[0].Content) != "Aisha invited Daniel to dinner." ||
		len(out.Dropped) != 1 || sensitive.RevealText(out.Dropped[0].Memory.Content) != "Invented." ||
		out.Dropped[0].Reason != llm.CitationNotAdmitted {
		t.Errorf("Extract = %+v, want the first memory kept and the second dropped as citation_not_admitted", out)
	}
}

// A memory's content is the model's text, so it leaves the gateway as sensitive text: printed, or in an error made
// around the answer, and in that error's log line, it shows none of what the model wrote, kept or dropped.
func TestExtractedMemoriesPrintRedacted(t *testing.T) {
	t.Parallel()
	w := sink.New(t)
	text := `{"memories":[{"content":"Aisha's code is ` + sink.Sentinel + `","sourceRefIds":["s1"],"speakerRef":"p1",` +
		`"subjectRef":null,"supersedesIds":[]},{"content":"Invented ` + sink.Sentinel + `","sourceRefIds":["s9"],` +
		`"speakerRef":"p1","subjectRef":null,"supersedesIds":[]}]}`
	requests, err := listV1Requests()
	if err != nil {
		t.Fatal(err)
	}
	stubbed := stub.New(t, stub.Post(stub.OpenAIResponsesURL, requests[extractRequest],
		stub.AnswerOpenAI(t, "gpt-6-luna", text)))
	out, err := llm.New(stubbed, apiKey, (&ledger{}).record).Extract(t.Context(), call, extractInput)
	if err != nil || len(out.Memories) != 1 || len(out.Dropped) != 1 {
		t.Fatalf("Extract kept %d and dropped %d, err %v; want one of each", len(out.Memories), len(out.Dropped), err)
	}
	kept := fmt.Errorf("keep %+v: %w", out, context.Canceled)
	if form, held := sink.FindSentinel(fmt.Sprintf("%v %+v %#v %v", out, out, out, kept)); held {
		t.Errorf("printed, the answer holds what the model wrote, %s", form)
	}
	logging.New(w).Error("the answer was kept", logging.Attr.LogErr(kept))
	sink.Clean(t, w, "the answer was kept")
}

const noTargets = `{"targets":[]}`

// Classify keeps each target's first answer and counts the rest: an answer naming no target, a repeated one, and a
// target the answer leaves out.
func TestClassifyKeepsEachTargetsFirstAnswer(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		text string
		want llm.ClassifyAnswers
	}{
		"answered once": {`{"targets":[{"id":"s1","replyable":true}]}`, llm.ClassifyAnswers{Replyable: map[string]bool{"s1": true}}},
		"answered twice, and the owner's message": {`{"targets":[{"id":"s1","replyable":true},` +
			`{"id":"s1","replyable":false},{"id":"s2","replyable":true}]}`,
			llm.ClassifyAnswers{Replyable: map[string]bool{"s1": true}, Foreign: 1, Duplicate: 1}},
		"left out": {noTargets, llm.ClassifyAnswers{Replyable: map[string]bool{}, Unanswered: 1}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			requests, err := listV1Requests()
			if err != nil {
				t.Fatal(err)
			}
			stubbed := stub.New(t, stub.Post(stub.OpenAIResponsesURL, requests[classifyRequest],
				stub.AnswerOpenAI(t, "gpt-6-luna", tc.text)))
			got, err := llm.New(stubbed, apiKey, (&ledger{}).record).Classify(t.Context(), call, classifyInput)
			if err != nil || fmt.Sprintf("%+v", got) != fmt.Sprintf("%+v", tc.want) {
				t.Errorf("Classify = %+v, %v; want %+v", got, err, tc.want)
			}
		})
	}
}

// A call ends as each row's answers, which a classify_replyability call gets in turn, lead it to.
func TestFailures(t *testing.T) {
	t.Parallel()
	answer := func(model string) stub.Response { return stub.AnswerOpenAI(t, model, noTargets) }
	for name, tc := range map[string]struct {
		answers   []stub.Response
		kind      llm.FailureKind
		retryable bool
		code      string
	}{
		"a 503 is asked again": {answers: []stub.Response{answerStatus(503, nil, ""), answer("gpt-6-luna")}, kind: llm.OK},
		"a 429 waits its Retry-After": {answers: []stub.Response{
			answerStatus(429, http.Header{"Retry-After": {"2"}}, `{"error":{"code":"rate_limit_exceeded"}}`),
			answer("gpt-6-luna")}, kind: llm.OK},
		"three 5xx give up, retryable": {answers: []stub.Response{answerStatus(500, nil, ""), answerStatus(502, nil, ""),
			answerStatus(503, nil, "")}, kind: llm.ProviderError, retryable: true, code: "http_503"},
		"a Retry-After past 30 s is not waited for": {answers: []stub.Response{
			answerStatus(429, http.Header{"Retry-After": {"60"}}, "")}, kind: llm.RateLimited, retryable: true, code: "http_429"},
		"a spend limit is never asked again": {answers: []stub.Response{answerStatus(429, nil,
			`{"error":{"code":"insufficient_quota","type":"insufficient_quota"}}`)},
			kind: llm.SpendLimited, retryable: true, code: "insufficient_quota"},
		"a 400 is final": {answers: []stub.Response{answerStatus(400, nil, `{"error":{"code":"invalid_request"}}`)},
			kind: llm.ProviderError, code: "http_400"},
		"a refusal": {answers: []stub.Response{stub.AnswerOpenAIRefusal(t, "gpt-6-luna")}, kind: llm.Refused,
			code: "refusal"},
		"a content filter": {answers: []stub.Response{stub.AnswerOpenAIIncomplete(t, "gpt-6-luna", "content_filter")},
			kind: llm.Refused, code: "content_filter"},
		"an answer cut at its cap": {answers: []stub.Response{
			stub.AnswerOpenAIIncomplete(t, "gpt-6-luna", "max_output_tokens")}, kind: llm.InvalidOutput, code: "incomplete"},
		"a tool call, which no call offers": {answers: []stub.Response{stub.AnswerOpenAIFunctionCalls(t, "gpt-6-luna",
			stub.OpenAIFunctionCall{ID: "c", Name: "read", Arguments: "{}"})},
			kind: llm.InvalidOutput, retryable: true, code: "tool_call"},
		"another model": {answers: []stub.Response{answer("gpt-6-luna-mini")}, kind: llm.InvalidOutput,
			retryable: true, code: "envelope"},
		"an answer off its schema": {answers: []stub.Response{
			stub.AnswerOpenAI(t, "gpt-6-luna", `{"targets":[{"id":"s1"}]}`)},
			kind: llm.InvalidOutput, retryable: true, code: "schema"},
		"text that is no JSON": {answers: []stub.Response{answerStatus(200, nil, "<html>")}, kind: llm.InvalidOutput,
			retryable: true, code: "envelope"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				requests, err := listV1Requests()
				if err != nil {
					t.Fatal(err)
				}
				exchanges := make([]stub.Exchange, len(tc.answers))
				for i, answer := range tc.answers {
					exchanges[i] = stub.Post(stub.OpenAIResponsesURL, requests[classifyRequest], answer)
				}
				var l ledger
				stubbed := stub.New(t, exchanges...)
				_, err = llm.New(stubbed, apiKey, l.record).Classify(t.Context(), call, classifyInput)
				var f *llm.Failure
				switch {
				case tc.kind == llm.OK && err != nil:
					t.Errorf("err %v, want none", err)
				case tc.kind != llm.OK && (!errors.As(err, &f) || f.Kind != tc.kind || f.Retryable != tc.retryable ||
					f.Code != tc.code):
					t.Errorf("err %#v, want %s retryable %v code %s", err, tc.kind, tc.retryable, tc.code)
				}
				if len(l.records) != 1 || l.records[0].Outcome != tc.kind {
					t.Errorf("usage %+v, want one record of outcome %s", l.records, tc.kind)
				}
			})
		})
	}
}

// What OpenAI says when it refuses may echo the input; a failure keeps it only as sensitive text, so neither its
// message, its fields nor the log hold it.
func TestFailuresHoldNoContent(t *testing.T) {
	t.Parallel()
	w := sink.New(t)
	logger := logging.New(w)
	requests, err := listV1Requests()
	if err != nil {
		t.Fatal(err)
	}
	for _, code := range []int{400, 429} {
		echo := answerStatus(code, http.Header{"Retry-After": {"90"}},
			`{"error":{"message":"Invalid input: `+sink.Sentinel+`","code":"invalid_value"}}`)
		stubbed := stub.New(t, stub.Post(stub.OpenAIResponsesURL, requests[classifyRequest], echo))
		_, err = llm.New(stubbed, apiKey, (&ledger{}).record).Classify(t.Context(), call, classifyInput)
		if err == nil {
			t.Fatal("no error")
		}
		printed := fmt.Sprintf("%v %+v %#v %s", err, err, err, err)
		if form, held := sink.FindSentinel(printed); held {
			t.Errorf("the error printed the provider's body, %s: %s", form, printed)
		}
		logger.Error("the call failed", logging.Attr.LogErr(err))
	}
	sink.Clean(t, w, "the call failed")
	if !strings.Contains(w.String(), "llm: provider_error (http_400)") {
		t.Errorf("log %s, want the failure's kind and code", w.String())
	}
}

// An attachment goes to the task that reads it, or to none: an image only as the type its bytes start like, a voice
// note only of a type, size and length transcription takes.
func TestMediaTaskNamesTheTaskThatReadsAnAttachment(t *testing.T) {
	t.Parallel()
	png := []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n', 1, 2, 3}
	webp, ogg, pdf := []byte("RIFF\x00\x00\x00\x00WEBPVP8 "), []byte("OggS"), []byte("%PDF-1.7")
	for name, tc := range map[string]struct {
		mediaType string
		media     []byte
		seconds   float64
		want      llm.Task
	}{
		"a PNG":                             {"image/png", png, 0, llm.DescribeMedia},
		"a WebP":                            {"image/webp", webp, 0, llm.DescribeMedia},
		"a PNG that claims to be a JPEG":    {"image/jpeg", png, 0, ""},
		"bytes of no image, of no type":     {"", pdf, 0, ""},
		"an image past ImageBytesMax":       {"image/png", append(png, make([]byte, llm.ImageBytesMax)...), 0, ""},
		"a voice note of unknown length":    {"audio/ogg", ogg, 0, llm.Transcribe},
		"a voice note of an hour":           {"audio/ogg", ogg, 3600, llm.Transcribe},
		"a voice note past AudioSecondsMax": {"audio/ogg", ogg, 3601, ""},
		"a length below zero":               {"audio/ogg", ogg, -1, ""},
		"audio past AudioBytesMax":          {"audio/mpeg", make([]byte, llm.AudioBytesMax+1), 0, ""},
		"a document":                        {"application/pdf", pdf, 0, ""},
		"no bytes":                          {"audio/ogg", nil, 0, ""},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			if got := llm.ChooseMediaTask(tc.mediaType, sensitive.NewMedia(tc.media), tc.seconds); got != tc.want {
				t.Errorf("MediaTask(%q, %d bytes, %v) = %q, want %q", tc.mediaType, len(tc.media), tc.seconds, got, tc.want)
			}
		})
	}
}

// The gateway's transport, which its callers' clients carry (boundary refuses a client without one), takes no
// proxy from the environment; and the caller's client is left as it was. That the gateway sends through the
// caller's transport, every stubbed case here shows.
func TestTheGatewayNeverSendsThroughAProxyFromTheEnvironment(t *testing.T) {
	t.Parallel()
	if own := llm.NewTransport(); own.Proxy != nil {
		t.Errorf("the gateway's transport %#v takes a proxy", own)
	}
	given := llm.NewTransport()
	caller := &http.Client{Transport: given}
	llm.New(caller, sensitive.NewSecret("key"), nil)
	if caller.Transport != given || caller.CheckRedirect != nil {
		t.Errorf("caller's client %+v: want it left as it was", caller)
	}
}
