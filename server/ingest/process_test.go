package ingest_test

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"

	"telephone.computer/server/ingest"
	"telephone.computer/server/llm"
	"telephone.computer/shared/httpstub"
	"telephone.computer/shared/logtest"
	"telephone.computer/shared/sensitive"
)

const (
	responsesURL  = "https://api.openai.com/v1/responses"
	embeddingsURL = "https://api.openai.com/v1/embeddings"
	luna          = "gpt-6-luna"
	embedModel    = "text-embedding-3-small"
	aisha, me     = "aisha@s.whatsapp.net", "me@s.whatsapp.net"
)

// What v1's pipeline sent for the sample window, and the stored sender refs it made, in testdata/v1-window.txt as
// v1's own planning code printed them: the port asks the model exactly what v1 asked.
const (
	queryRequest = iota
	extractRequest
	memoryRequest
	classifyRequest
	describeRequest
	aishaRef
	meRef
)

func v1Window() ([]string, error) {
	file, err := os.ReadFile("testdata/v1-window.txt")
	if err != nil {
		return nil, err
	}
	lines := strings.Split(strings.TrimSuffix(string(file), "\n"), "\n")
	if len(lines) != meRef+1 {
		return nil, fmt.Errorf("testdata/v1-window.txt has %d lines", len(lines))
	}
	return lines, nil
}

var png = []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n', 1, 2, 3}

func at(minute int) time.Time { return time.Date(2026, 10, 3, 9, minute, 0, 0, time.UTC) }

func text(s string) []ingest.Part { return []ingest.Part{{Text: sensitive.NewText(s)}} }

// sample is the window v1's oracle was printed for: a message to remember, one with a photo of printed text, the
// owner's reply, and a document no model reads.
func sample() ingest.Window {
	return ingest.Window{Tenant: "t1", Key: "w1", ChatKey: "chat-1", Remember: "m1",
		Names: map[string]string{aisha: "Aisha", me: "Daniel"}, Self: []string{me},
		Messages: []ingest.Message{
			{ID: "m1", Revision: "r1", SentAt: at(30), Sender: aisha, Parts: text(`Dinner at <b>Rasa</b> & 明天见 "7pm"?`)},
			{ID: "m2", Revision: "r1", SentAt: at(31), Sender: aisha, Parts: []ingest.Part{{Text: sensitive.NewText("menu"),
				Media: ingest.Media{Type: "image/png", Bytes: sensitive.NewMedia(png)}}}},
			{ID: "m3", Revision: "r2", SentAt: at(32), Sender: me, ReplyTo: "m1", Parts: text("ok")},
			{ID: "m4", Revision: "r1", SentAt: at(33), Sender: aisha, Parts: []ingest.Part{{
				Media: ingest.Media{Type: "application/pdf", Bytes: sensitive.NewMedia([]byte("%PDF-1.7"))}}}},
		},
	}
}

// prior is the chat's one memory near the window: Aisha told Daniel of a workshop.
func prior() []ingest.Prior {
	return []ingest.Prior{{ID: "P1", Text: `The workshop is on 2026-10-05 <b>"early"</b>`,
		SpeakerRef: ingest.SenderRef("chat-1", aisha), SubjectRef: ingest.SenderRef("chat-1", me),
		SourceStart: time.Date(2026, 9, 23, 1, 0, 0, 0, time.UTC),
		Calendar:    []llm.CalendarHead{{ID: "e1", Kind: llm.CalendarDate, FromDate: "2026-10-05", ToDate: "2026-10-06"}}}}
}

// The model's answers: one memory that cites s1, supersedes the workshop and moves its date, and one citing a
// message it was never shown; then s1 needs a reply, s2 does not, and s3 is the owner's.
const (
	memories = `{"memories":[{"content":"Aisha invited Daniel to dinner at Rasa.","sourceRefIds":["s1"],` +
		`"speakerRef":"p1","subjectRef":"p2","supersedesIds":["m1"],"calendar":[{"kind":"date",` +
		`"previousEntryId":"c1","fromDate":"2026-10-10","toDate":"2026-10-11"}]},{"content":"Invented.",` +
		`"sourceRefIds":["s9"],"speakerRef":"p1","subjectRef":null,"supersedesIds":[],"calendar":[]}]}`
	replyable = `{"targets":[{"id":"s1","replyable":true},{"id":"s2","replyable":false},{"id":"s3","replyable":true}]}`
)

func post(url, body string, answer httpstub.Response) httpstub.Exchange {
	return httpstub.Exchange{Request: httpstub.Request{Method: http.MethodPost, URL: url, Body: httpstub.Body(body)},
		Response: answer}
}

func TestProcessAsksWhatV1AskedAndResolvesTheAnswers(t *testing.T) {
	t.Parallel()
	v1, err := v1Window()
	if err != nil {
		t.Fatal(err)
	}
	models := llm.New(httpstub.New(t,
		post(responsesURL, v1[describeRequest], httpstub.Answer(t, luna, `{"text":"OPEN 9-5"}`)),
		post(embeddingsURL, v1[queryRequest], httpstub.Embeddings(t, embedModel, 1, llm.EmbeddingDims)),
		post(responsesURL, v1[extractRequest], httpstub.Answer(t, luna, memories)),
		post(embeddingsURL, v1[memoryRequest], httpstub.Embeddings(t, embedModel, 1, llm.EmbeddingDims)),
		post(responsesURL, v1[classifyRequest], httpstub.Answer(t, luna, replyable)),
	), "key", func(context.Context, llm.Usage) {})
	var asked []float32
	got, err := ingest.Process(t.Context(), models, sample(), func(_ context.Context, query []float32) ([]ingest.Prior,
		error) {
		asked = query
		return prior(), nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(asked) != llm.EmbeddingDims || asked[0] != 1 {
		t.Errorf("the context was asked for with %d coordinates, want the window's mean vector", len(asked))
	}
	model, prompt := models.Revision(llm.ExtractWindow)
	unit := make([]float32, llm.EmbeddingDims)
	unit[0] = 1
	want := ingest.Result{Model: model, Prompt: prompt, Replyable: []string{"m1"},
		Memories: []ingest.Memory{{Content: "Aisha invited Daniel to dinner at Rasa.",
			Sources: []ingest.Source{{Message: "m1", Revision: "r1"}}, Speaker: v1[aishaRef], Subject: v1[meRef],
			Supersedes:  []string{"P1"},
			Calendar:    []ingest.Entry{{Kind: llm.CalendarDate, Previous: "e1", FromDate: "2026-10-10", ToDate: "2026-10-11"}},
			SourceStart: at(30), SourceEnd: at(30).Add(time.Millisecond), Vector: unit}},
		Counts: ingest.Counts{MediaSkipped: 1, Rejected: map[llm.Reason]int{llm.CitationNotAdmitted: 1},
			Targets: 2, WithoutText: 1, Foreign: 1},
	}
	if fmt.Sprintf("%+v", got) != fmt.Sprintf("%+v", want) {
		t.Errorf("Process = %+v\nwant %+v", got, want)
	}
}

// A window fails with the provider's failure when the provider is down, out of budget or answers unusably twice, and
// skips media it refuses; a window of nothing but such media makes no other call.
func TestProcessFailsOnlyWhatTheProviderCannotDo(t *testing.T) {
	t.Parallel()
	v1, err := v1Window()
	if err != nil {
		t.Fatal(err)
	}
	photo := ingest.Window{Tenant: "t1", Key: "w2", ChatKey: "chat-1", Messages: []ingest.Message{{ID: "m1",
		SentAt: at(30), Sender: aisha, Parts: []ingest.Part{{Media: ingest.Media{Type: "image/png",
			Bytes: sensitive.NewMedia(png)}}}}}}
	untyped := ingest.Window{Tenant: "t1", Key: "w3", ChatKey: "chat-1", Messages: []ingest.Message{{ID: "m1",
		SentAt: at(30), Sender: aisha, Parts: []ingest.Part{{Media: ingest.Media{
			Bytes: sensitive.NewMedia([]byte("%PDF-1.7"))}}}}}}
	for name, tc := range map[string]struct {
		window  ingest.Window
		answers []httpstub.Exchange
		kind    llm.Kind
	}{
		"media of no type and no image's bytes makes no call": {window: untyped, kind: llm.OK},
		"a refused photo is skipped": {window: photo, kind: llm.OK, answers: []httpstub.Exchange{
			post(responsesURL, v1[describeRequest], httpstub.JSON(t, http.StatusOK, map[string]any{"object": "response",
				"status": "incomplete", "model": luna, "output": []any{},
				"incomplete_details": map[string]any{"reason": "content_filter"}}))}},
		"a spend limit fails the window": {window: photo, kind: llm.SpendLimited, answers: []httpstub.Exchange{
			post(responsesURL, v1[describeRequest], httpstub.Response{Status: http.StatusTooManyRequests,
				Body: httpstub.Body(`{"error":{"code":"insufficient_quota"}}`)})}},
		"two unusable extractions fail the window": {window: sample(), kind: llm.InvalidOutput,
			answers: []httpstub.Exchange{
				post(responsesURL, v1[describeRequest], httpstub.Answer(t, luna, `{"text":"OPEN 9-5"}`)),
				post(embeddingsURL, v1[queryRequest], httpstub.Embeddings(t, embedModel, 1, llm.EmbeddingDims)),
				post(responsesURL, v1[extractRequest], httpstub.Answer(t, luna, `{"memories":"none"}`)),
				post(responsesURL, v1[extractRequest], httpstub.Answer(t, luna, `{}`)),
			}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			models := llm.New(httpstub.New(t, tc.answers...), "key", func(context.Context, llm.Usage) {})
			_, err := ingest.Process(t.Context(), models, tc.window, func(context.Context, []float32) ([]ingest.Prior,
				error) {
				return prior(), nil
			})
			if kind := llm.KindOf(err); kind != tc.kind {
				t.Errorf("Process failed as %s (%v), want %s", kind, err, tc.kind)
			}
		})
	}
}

// A window its caller gave up on fails as a timeout that may pass when the window is sent again, and keeps why.
func TestAWindowItsCallerLeftFailsAsAborted(t *testing.T) {
	t.Parallel()
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	models := llm.New(httpstub.New(t), "key", func(context.Context, llm.Usage) {})
	_, err := ingest.Process(ctx, models, sample(), func(context.Context, []float32) ([]ingest.Prior, error) {
		return prior(), nil
	})
	var f *llm.Failure
	if !errors.As(err, &f) || f.Kind != llm.Timeout || !f.Retryable || f.Code != "aborted" ||
		!errors.Is(err, context.Canceled) {
		t.Errorf("Process failed with %v, want a retryable timeout, aborted, whose cause is context.Canceled", err)
	}
}

// The tenant store's error, which may quote what it read, leaves Process redacted, and still says what it was.
func TestAContextErrorLeavesProcessRedacted(t *testing.T) {
	t.Parallel()
	v1, err := v1Window()
	if err != nil {
		t.Fatal(err)
	}
	models := llm.New(httpstub.New(t,
		post(responsesURL, v1[describeRequest], httpstub.Answer(t, luna, `{"text":"OPEN 9-5"}`)),
		post(embeddingsURL, v1[queryRequest], httpstub.Embeddings(t, embedModel, 1, llm.EmbeddingDims)),
	), "key", func(context.Context, llm.Usage) {})
	stored := fmt.Errorf("read %q: %w", logtest.Sentinel, context.DeadlineExceeded)
	_, err = ingest.Process(t.Context(), models, sample(), func(context.Context, []float32) ([]ingest.Prior, error) {
		return nil, stored
	})
	if printed := fmt.Sprintf("%v %+v %#v", err, err, err); strings.Contains(printed, logtest.Sentinel) ||
		!errors.Is(err, context.DeadlineExceeded) {
		t.Errorf("Process = %s, want it redacted and a deadline", printed)
	}
}
