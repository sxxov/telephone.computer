package llm_test

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/synctest"

	"telephone.computer/server/llm"
	"telephone.computer/server/logging"
	"telephone.computer/shared/httpstub"
	"telephone.computer/shared/logtest"
	"telephone.computer/shared/sensitive"
)

const (
	responsesURL  = "https://api.openai.com/v1/responses"
	embeddingsURL = "https://api.openai.com/v1/embeddings"
)

// The request bodies v1's gateway sent for the inputs below, in testdata/v1-requests.txt as v1's own code printed
// them: extract_window, classify_replyability, describe_media, embeddings. The port sends the same bytes, so the model
// reads what the evals measured.
const (
	extractRequest = iota
	classifyRequest
	describeRequest
	embedRequest
)

func v1Requests() ([]string, error) {
	file, err := os.ReadFile("testdata/v1-requests.txt")
	if err != nil {
		return nil, err
	}
	lines := strings.Split(strings.TrimSuffix(string(file), "\n"), "\n")
	if len(lines) != embedRequest+1 {
		return nil, fmt.Errorf("testdata/v1-requests.txt has %d lines", len(lines))
	}
	return lines, nil
}

var (
	participants = []llm.Participant{{ID: "p1", Name: "Aisha"}, {ID: "p2", Name: "Daniel", Self: true}}
	messages     = []llm.Message{
		{ID: "s1", SentAt: "2026-10-03T09:30:00.000Z", Sender: "p1",
			Text: sensitive.NewText("Dinner at <b>Rasa</b> & 明天见 \"7pm\"\n?")},
		{ID: "s2", SentAt: "2026-10-03T09:32:00.000Z", Sender: "p2", Text: sensitive.NewText("ok"), ReplyTo: "s1",
			Truncated: true},
	}
	extractInput = llm.ExtractInput{
		MaxMemories: 32, Participants: participants, Messages: messages, Remember: "s1",
		Memories: []llm.PriorMemory{{
			ID: "m1", Memory: `<memory speaker="p1" time="2026-09-23T01:00:00.000Z">The workshop is on 2026-10-05.</memory>`,
			Calendar: []llm.CalendarHead{
				{ID: "c1", Kind: llm.CalendarDate, FromDate: "2026-10-05", ToDate: "2026-10-06"},
				{ID: "c2", Kind: llm.CalendarInstant, FromAt: "2026-10-08T02:00:00.000Z", ToAt: "2026-10-08T02:00:00.000Z",
					TimeZone: "+08:00"},
			},
		}},
	}
	classifyInput = llm.ClassifyInput{Participants: participants, Messages: messages, Targets: []string{"s1"}}
	call          = llm.Call{Tenant: "t1", Key: "k"}
)

// reply is one answer from OpenAI, made in the test it answers.
type reply func(testing.TB) httpstub.Response

// answer is a completed answer from model whose text is text.
func answer(model, text string) reply {
	return func(t testing.TB) httpstub.Response { return httpstub.Answer(t, model, text) }
}

// status is an error answer of status, with header and body.
func status(code int, header http.Header, body string) reply {
	return func(testing.TB) httpstub.Response {
		return httpstub.Response{Status: code, Header: header, Body: httpstub.Body(body)}
	}
}

// turn is a 200 Responses answer from gpt-6-luna with status and output, and any other fields.
func turn(state string, output []any, more map[string]any) reply {
	body := map[string]any{"object": "response", "status": state, "model": "gpt-6-luna", "output": output}
	for k, v := range more {
		body[k] = v
	}
	return func(t testing.TB) httpstub.Response { return httpstub.JSON(t, http.StatusOK, body) }
}

// message is an assistant message holding one content part.
func message(content map[string]any) []any {
	return []any{map[string]any{"type": "message", "role": "assistant", "status": "completed", "content": []any{content}}}
}

// exchanges are the stub's: each response answers, in turn, a POST of body to url.
func exchanges(url, body string, responses ...httpstub.Response) []httpstub.Exchange {
	out := make([]httpstub.Exchange, len(responses))
	for i, r := range responses {
		out[i] = httpstub.Exchange{Request: httpstub.Request{Method: http.MethodPost, URL: url, Body: httpstub.Body(body)},
			Response: r}
	}
	return out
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
	vector := make([]float64, llm.EmbeddingDims)
	vector[0] = 1
	// The vectors arrive out of order; the gateway puts them in the inputs' order.
	embedded := httpstub.JSON(t, http.StatusOK, map[string]any{"object": "list", "model": "text-embedding-3-small",
		"data": []any{
			map[string]any{"object": "embedding", "index": 1, "embedding": vector},
			map[string]any{"object": "embedding", "index": 0, "embedding": vector},
		}, "usage": map[string]any{"prompt_tokens": 9, "total_tokens": 9}})
	png := sensitive.NewMedia([]byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n', 1, 2, 3})
	for name, tc := range map[string]struct {
		url     string
		request int
		answer  httpstub.Response
		call    func(context.Context, *llm.Gateway) error
	}{
		"extract_window": {responsesURL, extractRequest, httpstub.Answer(t, "gpt-6-luna", `{"memories":[]}`),
			func(ctx context.Context, g *llm.Gateway) error {
				_, err := g.Extract(ctx, call, extractInput)
				return err
			}},
		"classify_replyability": {responsesURL, classifyRequest,
			httpstub.Answer(t, "gpt-6-luna", `{"targets":[{"id":"s1","replyable":true}]}`),
			func(ctx context.Context, g *llm.Gateway) error {
				_, err := g.Classify(ctx, call, classifyInput)
				return err
			}},
		"describe_media, answered by a dated snapshot": {responsesURL, describeRequest,
			httpstub.Answer(t, "gpt-6-luna-2026-09-30", `{"text":"OPEN 9-5"}`),
			func(ctx context.Context, g *llm.Gateway) error {
				_, err := g.Describe(ctx, call, llm.Image{Type: "image/png", Bytes: png})
				return err
			}},
		"embeddings": {embeddingsURL, embedRequest, embedded, func(ctx context.Context, g *llm.Gateway) error {
			_, err := g.Embed(ctx, call, []sensitive.Text{sensitive.NewText("明天见 at <b>7</b>"), sensitive.NewText("second")})
			return err
		}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			requests, err := v1Requests()
			if err != nil {
				t.Fatal(err)
			}
			var l ledger
			gateway := llm.New(httpstub.New(t, exchanges(tc.url, requests[tc.request], tc.answer)...), "key", l.record)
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
		`"speakerRef":"p1","subjectRef":null,"supersedesIds":["m1"],"calendar":[` +
		`{"kind":"date","previousEntryId":"c1","fromDate":"2026-10-05","toDate":"2026-10-06"},` +
		`{"kind":"range","previousEntryId":null,"fromAt":"2026-10-05T11:00:00.000Z","toAt":"2026-10-05T13:00:00.000Z",` +
		`"timeZone":"Asia/Kuala_Lumpur","timeZoneSourceRefId":"s1"},{"kind":"cancel","previousEntryId":"c2"}]}]}`
	requests, err := v1Requests()
	if err != nil {
		t.Fatal(err)
	}
	var l ledger
	stub := httpstub.New(t, exchanges(responsesURL, requests[extractRequest], httpstub.Answer(t, "gpt-6-luna", text))...)
	out, err := llm.New(stub, "key", l.record).Extract(t.Context(), call, extractInput)
	if err != nil {
		t.Fatal(err)
	}
	want := llm.ExtractOutput{Memories: []llm.Extracted{{
		Content: "Aisha invited Daniel to dinner at Rasa.", SourceRefIDs: []string{"s1"}, SpeakerRef: "p1",
		SupersedesIDs: []string{"m1"},
		Calendar: []llm.CalendarEntry{
			{Kind: llm.CalendarDate, PreviousEntryID: "c1", FromDate: "2026-10-05", ToDate: "2026-10-06"},
			{Kind: llm.CalendarRange, FromAt: "2026-10-05T11:00:00.000Z", ToAt: "2026-10-05T13:00:00.000Z",
				TimeZone: "Asia/Kuala_Lumpur", TimeZoneSourceRefID: "s1"},
			{Kind: llm.CalendarCancel, PreviousEntryID: "c2"},
		},
	}}}
	if fmt.Sprintf("%+v", out) != fmt.Sprintf("%+v", want) {
		t.Errorf("Extract = %+v\nwant %+v", out, want)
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
		`"subjectRef":"p2","supersedesIds":[],"calendar":[]},{"content":"Invented.","sourceRefIds":["s9"],` +
		`"speakerRef":"p1","subjectRef":null,"supersedesIds":[],"calendar":[]}]}`
	requests, err := v1Requests()
	if err != nil {
		t.Fatal(err)
	}
	stub := httpstub.New(t, exchanges(responsesURL, requests[extractRequest], httpstub.Answer(t, "gpt-6-luna", text))...)
	out, err := llm.New(stub, "key", (&ledger{}).record).Extract(t.Context(), call, extractInput)
	if err != nil {
		t.Fatal(err)
	}
	if len(out.Memories) != 1 || out.Memories[0].Content != "Aisha invited Daniel to dinner." || len(out.Dropped) != 1 ||
		out.Dropped[0].Memory.Content != "Invented." || out.Dropped[0].Reason != llm.CitationNotAdmitted {
		t.Errorf("Extract = %+v, want the first memory kept and the second dropped as citation_not_admitted", out)
	}
}

const noTargets = `{"targets":[]}`

// Classify keeps each target's first answer and counts the rest: an answer naming no target, a repeated one, and a
// target the answer leaves out.
func TestClassifyKeepsEachTargetsFirstAnswer(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		text string
		want llm.Answers
	}{
		"answered once": {`{"targets":[{"id":"s1","replyable":true}]}`, llm.Answers{Replyable: map[string]bool{"s1": true}}},
		"answered twice, and the owner's message": {`{"targets":[{"id":"s1","replyable":true},` +
			`{"id":"s1","replyable":false},{"id":"s2","replyable":true}]}`,
			llm.Answers{Replyable: map[string]bool{"s1": true}, Foreign: 1, Duplicate: 1}},
		"left out": {noTargets, llm.Answers{Replyable: map[string]bool{}, Unanswered: 1}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			requests, err := v1Requests()
			if err != nil {
				t.Fatal(err)
			}
			stub := httpstub.New(t, exchanges(responsesURL, requests[classifyRequest],
				httpstub.Answer(t, "gpt-6-luna", tc.text))...)
			got, err := llm.New(stub, "key", (&ledger{}).record).Classify(t.Context(), call, classifyInput)
			if err != nil || fmt.Sprintf("%+v", got) != fmt.Sprintf("%+v", tc.want) {
				t.Errorf("Classify = %+v, %v; want %+v", got, err, tc.want)
			}
		})
	}
}

// failures are how a call can end, each from the replies a classify_replyability call gets in turn.
var failures = map[string]struct {
	replies   []reply
	kind      llm.Kind
	retryable bool
	code      string
}{
	"a 503 is asked again": {replies: []reply{status(503, nil, ""), answer("gpt-6-luna", noTargets)}, kind: llm.OK},
	"a 429 waits its Retry-After": {replies: []reply{
		status(429, http.Header{"Retry-After": {"2"}}, `{"error":{"code":"rate_limit_exceeded"}}`),
		answer("gpt-6-luna", noTargets)}, kind: llm.OK},
	"three 5xx give up, retryable": {replies: []reply{status(500, nil, ""), status(502, nil, ""), status(503, nil, "")},
		kind: llm.ProviderError, retryable: true, code: "http_503"},
	"a Retry-After past 30 s is not waited for": {replies: []reply{status(429, http.Header{"Retry-After": {"60"}}, "")},
		kind: llm.RateLimited, retryable: true, code: "http_429"},
	"a spend limit is never asked again": {replies: []reply{status(429, nil,
		`{"error":{"code":"insufficient_quota","type":"insufficient_quota"}}`)},
		kind: llm.SpendLimited, retryable: true, code: "insufficient_quota"},
	"a project's spend limit is one too": {replies: []reply{status(429, nil,
		`{"error":{"code":null,"type":"project_spend_limit_exceeded"}}`)},
		kind: llm.SpendLimited, retryable: true, code: "project_spend_limit_exceeded"},
	"a 400 is final": {replies: []reply{status(400, nil, `{"error":{"code":"invalid_request"}}`)},
		kind: llm.ProviderError, code: "http_400"},
	"a refusal": {replies: []reply{turn("completed", message(map[string]any{"type": "refusal", "refusal": "no"}), nil)},
		kind: llm.Refused, code: "refusal"},
	"a content filter": {replies: []reply{turn("incomplete", []any{},
		map[string]any{"incomplete_details": map[string]any{"reason": "content_filter"}})},
		kind: llm.Refused, code: "content_filter"},
	"an answer cut at its cap": {replies: []reply{turn("incomplete", []any{},
		map[string]any{"incomplete_details": map[string]any{"reason": "max_output_tokens"}})},
		kind: llm.InvalidOutput, code: "incomplete"},
	"a tool call, which no call offers": {replies: []reply{turn("completed", []any{map[string]any{
		"type": "function_call", "call_id": "c", "name": "read", "arguments": "{}"}}, nil)},
		kind: llm.InvalidOutput, retryable: true, code: "tool_call"},
	"another model": {replies: []reply{answer("gpt-6-luna-mini", noTargets)}, kind: llm.InvalidOutput,
		retryable: true, code: "envelope"},
	"an answer off its schema": {replies: []reply{answer("gpt-6-luna", `{"targets":[{"id":"s1"}]}`)},
		kind: llm.InvalidOutput, retryable: true, code: "schema"},
	"text that is no JSON": {replies: []reply{status(200, nil, "<html>")}, kind: llm.InvalidOutput,
		retryable: true, code: "envelope"},
}

func TestFailures(t *testing.T) {
	t.Parallel()
	for name, tc := range failures {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				requests, err := v1Requests()
				if err != nil {
					t.Fatal(err)
				}
				var responses []httpstub.Response
				for _, r := range tc.replies {
					responses = append(responses, r(t))
				}
				var l ledger
				stub := httpstub.New(t, exchanges(responsesURL, requests[classifyRequest], responses...)...)
				_, err = llm.New(stub, "key", l.record).Classify(t.Context(), call, classifyInput)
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
	w := logtest.New(t)
	logger := logging.New(w)
	requests, err := v1Requests()
	if err != nil {
		t.Fatal(err)
	}
	for _, code := range []int{400, 429} {
		echo := status(code, http.Header{"Retry-After": {"90"}},
			`{"error":{"message":"Invalid input: `+logtest.Sentinel+`","code":"invalid_value"}}`)
		stub := httpstub.New(t, exchanges(responsesURL, requests[classifyRequest], echo(t))...)
		_, err = llm.New(stub, "key", (&ledger{}).record).Classify(t.Context(), call, classifyInput)
		if err == nil {
			t.Fatal("no error")
		}
		printed := fmt.Sprintf("%v %+v %#v %s", err, err, err, err)
		if form, held := logtest.Holds(printed); held {
			t.Errorf("the error printed the provider's body, %s: %s", form, printed)
		}
		logger.Error("the call failed", logging.Attr.Err(err))
	}
	logtest.Clean(t, w, "the call failed")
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
			if got := llm.MediaTask(tc.mediaType, sensitive.NewMedia(tc.media), tc.seconds); got != tc.want {
				t.Errorf("MediaTask(%q, %d bytes, %v) = %q, want %q", tc.mediaType, len(tc.media), tc.seconds, got, tc.want)
			}
		})
	}
}
