package ingest_test

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"telephone.computer/server/ingest"
	"telephone.computer/server/llm"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/sensitive"
)

const (
	luna       = "gpt-6-luna"
	embedModel = "text-embedding-3-small"
	aisha, me  = "aisha@s.whatsapp.net", "me@s.whatsapp.net"
)

// What v1's pipeline sent for the sample window, and the stored sender refs it made, in testdata/v1-window.txt as
// v1's own planning code printed them, with extract_window's calendar cut: the port asks the model what v1 asked,
// less the calendar entries nothing stores.
const (
	queryRequest = iota
	extractRequest
	memoryRequest
	classifyRequest
	describeRequest
	aishaRef
	meRef
)

func readV1Window() ([]string, error) { return stub.ReadLines("testdata/v1-window.txt", meRef+1) }

var png = []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n', 1, 2, 3}

// apiKey is the gateway's key: the stubs answer whatever key a request carries.
var apiKey = sensitive.NewSecret("key")

func stampMinute(minute int) time.Time { return time.Date(2026, 10, 3, 9, minute, 0, 0, time.UTC) }

func makeText(s string) []ingest.Part { return []ingest.Part{{Text: sensitive.NewText(s)}} }

// makeSample returns the window v1's oracle was printed for: a message to remember, one with a photo of printed text,
// the owner's reply, and a document no model reads.
func makeSample() ingest.Window {
	return ingest.Window{Tenant: "t1", Key: "w1", ChatKey: "chat-1", Remember: "m1",
		Names: map[string]sensitive.Text{aisha: sensitive.NewText("Aisha"), me: sensitive.NewText("Daniel")},
		Self:  []string{me},
		Messages: []ingest.Message{
			{ID: "m1", Revision: "r1", SentAt: stampMinute(30), Sender: aisha, Parts: makeText(`Dinner at <b>Rasa</b> & 明天见 "7pm"?`)},
			{ID: "m2", Revision: "r1", SentAt: stampMinute(31), Sender: aisha, Parts: []ingest.Part{{Text: sensitive.NewText("menu"),
				Media: ingest.Media{Type: "image/png", Bytes: sensitive.NewMedia(png)}}}},
			{ID: "m3", Revision: "r2", SentAt: stampMinute(32), Sender: me, ReplyTo: "m1", Parts: makeText("ok")},
			{ID: "m4", Revision: "r1", SentAt: stampMinute(33), Sender: aisha, Parts: []ingest.Part{{
				Media: ingest.Media{Type: "application/pdf", Bytes: sensitive.NewMedia([]byte("%PDF-1.7"))}}}},
		},
	}
}

// makePrior returns the chat's one memory near the window: Aisha told Daniel of a workshop.
func makePrior() []ingest.Prior {
	return []ingest.Prior{{ID: "P1", Content: sensitive.NewText(`The workshop is on 2026-10-05 <b>"early"</b>`),
		SpeakerRef: ingest.FormatSenderRef("chat-1", aisha), SubjectRef: ingest.FormatSenderRef("chat-1", me),
		SourceStart: time.Date(2026, 9, 23, 1, 0, 0, 0, time.UTC)}}
}

// The model's answers: one memory that cites s1 and supersedes the workshop, and one citing a message it was never
// shown; then s1 needs a reply, s2 does not, and s3 is the owner's.
const (
	memories = `{"memories":[{"content":"Aisha invited Daniel to dinner at Rasa.","sourceRefIds":["s1"],` +
		`"speakerRef":"p1","subjectRef":"p2","supersedesIds":["m1"]},{"content":"Invented.",` +
		`"sourceRefIds":["s9"],"speakerRef":"p1","subjectRef":null,"supersedesIds":[]}]}`
	replyable = `{"targets":[{"id":"s1","replyable":true},{"id":"s2","replyable":false},{"id":"s3","replyable":true}]}`
)

func TestRunPipelineAsksWhatV1AskedAndResolvesTheAnswers(t *testing.T) {
	t.Parallel()
	v1, err := readV1Window()
	if err != nil {
		t.Fatal(err)
	}
	models := llm.New(stub.New(t,
		stub.Post(stub.OpenAIResponsesURL, v1[describeRequest], stub.AnswerOpenAI(t, luna, `{"text":"OPEN 9-5"}`)),
		stub.Post(stub.OpenAIEmbeddingsURL, v1[queryRequest], stub.AnswerOpenAIEmbeddings(t, embedModel, 1, llm.EmbedDims)),
		stub.Post(stub.OpenAIResponsesURL, v1[extractRequest], stub.AnswerOpenAI(t, luna, memories)),
		stub.Post(stub.OpenAIEmbeddingsURL, v1[memoryRequest], stub.AnswerOpenAIEmbeddings(t, embedModel, 1, llm.EmbedDims)),
		stub.Post(stub.OpenAIResponsesURL, v1[classifyRequest], stub.AnswerOpenAI(t, luna, replyable)),
	), apiKey, func(context.Context, llm.Usage) {})
	var asked []float32
	got, err := ingest.RunPipeline(t.Context(), models, makeSample(), func(_ context.Context, query []float32) ([]ingest.Prior,
		error) {
		asked = query
		return makePrior(), nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(asked) != llm.EmbedDims || asked[0] != 1 {
		t.Errorf("the context was asked for with %d coordinates, want the window's mean vector", len(asked))
	}
	model, prompt := models.ReadRevision(llm.ExtractWindow)
	unit := make([]float32, llm.EmbedDims)
	unit[0] = 1
	want := ingest.Result{Model: model, Prompt: prompt, Replyable: []string{"m1"},
		Memories: []ingest.Memory{{Content: sensitive.NewText("Aisha invited Daniel to dinner at Rasa."),
			Sources: []ingest.Source{{Message: "m1", Revision: "r1"}}, Speaker: v1[aishaRef], Subject: v1[meRef],
			Supersedes:  []string{"P1"},
			SourceStart: stampMinute(30), SourceEnd: stampMinute(30).Add(time.Millisecond), Vector: unit}},
		Counts: ingest.Counts{MediaSkipped: 1, Rejected: map[llm.AdmitReason]int{llm.CitationNotAdmitted: 1},
			Targets: 2, WithoutText: 1, Foreign: 1},
	}
	if fmt.Sprintf("%+v", got) != fmt.Sprintf("%+v", want) || len(got.Memories) != 1 ||
		sensitive.RevealText(got.Memories[0].Content) != sensitive.RevealText(want.Memories[0].Content) {
		t.Errorf("RunPipeline = %+v\nwant %+v, and the content the model wrote", got, want)
	}
}

// A memory's content is the model's text, so it travels from the gateway towards its row as sensitive text: printed,
// or in an error made around the window's result, and in that error's log line, it shows none of what the model wrote.
func TestRunPipelinesMemoriesPrintRedacted(t *testing.T) {
	t.Parallel()
	v1, err := readV1Window()
	if err != nil {
		t.Fatal(err)
	}
	written := strings.Replace(memories, "Aisha invited Daniel to dinner at Rasa.", "Aisha's code is "+sink.Sentinel, 1)
	models := llm.New(stub.New(t,
		stub.Post(stub.OpenAIResponsesURL, v1[describeRequest], stub.AnswerOpenAI(t, luna, `{"text":"OPEN 9-5"}`)),
		stub.Post(stub.OpenAIEmbeddingsURL, v1[queryRequest], stub.AnswerOpenAIEmbeddings(t, embedModel, 1, llm.EmbedDims)),
		stub.Post(stub.OpenAIResponsesURL, v1[extractRequest], stub.AnswerOpenAI(t, luna, written)),
		stub.Expect(http.MethodPost, stub.OpenAIEmbeddingsURL, func(http.Header, []byte) error { return nil },
			stub.AnswerOpenAIEmbeddings(t, embedModel, 1, llm.EmbedDims)),
		stub.Post(stub.OpenAIResponsesURL, v1[classifyRequest], stub.AnswerOpenAI(t, luna, replyable)),
	), apiKey, func(context.Context, llm.Usage) {})
	got, err := ingest.RunPipeline(t.Context(), models, makeSample(), func(context.Context, []float32) ([]ingest.Prior,
		error) {
		return makePrior(), nil
	})
	if err != nil || len(got.Memories) != 1 {
		t.Fatalf("RunPipeline kept %d memories, err %v; want one", len(got.Memories), err)
	}
	checkPrintsRedacted(t, got)
}

// checkPrintsRedacted fails t if v holds the sentinel printed, in an error made around it, or in that error's log line.
func checkPrintsRedacted(t *testing.T, v any) {
	w := sink.New(t)
	kept := fmt.Errorf("keep %+v: %w", v, context.Canceled)
	if form, held := sink.FindSentinel(fmt.Sprintf("%v %+v %#v %v", v, v, v, kept)); held {
		t.Errorf("printed, it holds what the model wrote, %s", form)
	}
	logging.New(w).Error("it was kept", logging.Attr.LogErr(kept))
	sink.Clean(t, w, "it was kept")
}

// A window fails with the provider's failure when the provider is down, out of budget or answers unusably twice, and
// skips media it refuses; a window of nothing but such media makes no other call.
func TestRunPipelineFailsOnlyWhatTheProviderCannotDo(t *testing.T) {
	t.Parallel()
	v1, err := readV1Window()
	if err != nil {
		t.Fatal(err)
	}
	photo := ingest.Window{Tenant: "t1", Key: "w2", ChatKey: "chat-1", Messages: []ingest.Message{{ID: "m1",
		SentAt: stampMinute(30), Sender: aisha, Parts: []ingest.Part{{Media: ingest.Media{Type: "image/png",
			Bytes: sensitive.NewMedia(png)}}}}}}
	untyped := ingest.Window{Tenant: "t1", Key: "w3", ChatKey: "chat-1", Messages: []ingest.Message{{ID: "m1",
		SentAt: stampMinute(30), Sender: aisha, Parts: []ingest.Part{{Media: ingest.Media{
			Bytes: sensitive.NewMedia([]byte("%PDF-1.7"))}}}}}}
	for name, tc := range map[string]struct {
		window  ingest.Window
		answers []stub.Exchange
		kind    llm.FailureKind
	}{
		"media of no type and no image's bytes makes no call": {window: untyped, kind: llm.OK},
		"a refused photo is skipped": {window: photo, kind: llm.OK, answers: []stub.Exchange{
			stub.Post(stub.OpenAIResponsesURL, v1[describeRequest], stub.AnswerOpenAIIncomplete(t, luna, "content_filter"))}},
		"a spend limit fails the window": {window: photo, kind: llm.SpendLimited, answers: []stub.Exchange{
			stub.Post(stub.OpenAIResponsesURL, v1[describeRequest], stub.Response{Status: http.StatusTooManyRequests,
				Body: stub.Body(`{"error":{"code":"insufficient_quota"}}`)})}},
		"two unusable extractions fail the window": {window: makeSample(), kind: llm.InvalidOutput,
			answers: []stub.Exchange{
				stub.Post(stub.OpenAIResponsesURL, v1[describeRequest], stub.AnswerOpenAI(t, luna, `{"text":"OPEN 9-5"}`)),
				stub.Post(stub.OpenAIEmbeddingsURL, v1[queryRequest], stub.AnswerOpenAIEmbeddings(t, embedModel, 1, llm.EmbedDims)),
				stub.Post(stub.OpenAIResponsesURL, v1[extractRequest], stub.AnswerOpenAI(t, luna, `{"memories":"none"}`)),
				stub.Post(stub.OpenAIResponsesURL, v1[extractRequest], stub.AnswerOpenAI(t, luna, `{}`)),
			}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			models := llm.New(stub.New(t, tc.answers...), apiKey, func(context.Context, llm.Usage) {})
			_, err := ingest.RunPipeline(t.Context(), models, tc.window, func(context.Context, []float32) ([]ingest.Prior,
				error) {
				return makePrior(), nil
			})
			if kind := llm.ReadFailureKind(err); kind != tc.kind {
				t.Errorf("RunPipeline failed as %s (%v), want %s", kind, err, tc.kind)
			}
		})
	}
}

// A window its caller gave up on fails as a timeout that may pass when the window is sent again, and keeps why.
func TestAWindowItsCallerLeftFailsAsAborted(t *testing.T) {
	t.Parallel()
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	models := llm.New(stub.New(t), apiKey, func(context.Context, llm.Usage) {})
	_, err := ingest.RunPipeline(ctx, models, makeSample(), func(context.Context, []float32) ([]ingest.Prior, error) {
		return makePrior(), nil
	})
	var f *llm.Failure
	if !errors.As(err, &f) || f.Kind != llm.Timeout || !f.Retryable || f.Code != "aborted" ||
		!errors.Is(err, context.Canceled) {
		t.Errorf("RunPipeline failed with %v, want a retryable timeout, aborted, whose cause is context.Canceled", err)
	}
}

// The tenant store's error, which may quote what it read, leaves RunPipeline redacted, and still says what it was.
func TestAContextErrorLeavesRunPipelineRedacted(t *testing.T) {
	t.Parallel()
	v1, err := readV1Window()
	if err != nil {
		t.Fatal(err)
	}
	models := llm.New(stub.New(t,
		stub.Post(stub.OpenAIResponsesURL, v1[describeRequest], stub.AnswerOpenAI(t, luna, `{"text":"OPEN 9-5"}`)),
		stub.Post(stub.OpenAIEmbeddingsURL, v1[queryRequest], stub.AnswerOpenAIEmbeddings(t, embedModel, 1, llm.EmbedDims)),
	), apiKey, func(context.Context, llm.Usage) {})
	stored := fmt.Errorf("read %q: %w", sink.Sentinel, context.DeadlineExceeded)
	_, err = ingest.RunPipeline(t.Context(), models, makeSample(), func(context.Context, []float32) ([]ingest.Prior, error) {
		return nil, stored
	})
	if printed := fmt.Sprintf("%v %+v %#v", err, err, err); strings.Contains(printed, sink.Sentinel) ||
		!errors.Is(err, context.DeadlineExceeded) {
		t.Errorf("RunPipeline = %s, want it redacted and a deadline", printed)
	}
}
