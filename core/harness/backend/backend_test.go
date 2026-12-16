package backend_test

import (
	"errors"
	"log/slog"
	"net/http"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"

	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/backend"
	"telephone.computer/core/store"
	coresync "telephone.computer/core/sync"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/harness/templates"
)

// coreSQLite is a fresh core.sqlite for each test, which the memory windows a client serves need.
var coreSQLite = templates.New(store.Open)

// newClient returns the core's server client over transport, signed in with the token "t", as the core builds it:
// through the memory windows that end the session it carries.
func newClient(t *testing.T, transport http.RoundTripper) *coresync.Client {
	host := app.Host{Token: "t"}.Serve()
	client := coresync.NewClient(transport, backend.Server, nil, host)
	coresync.New(coreSQLite.Open(t), client, host, slog.New(slog.DiscardHandler))
	return client
}

// The server's answers are what the core's client reads from them: a receipt, a delay, a refusal with its code and
// fields, a state under its ETag, and Not Modified to a read naming that ETag, each with its max-age; and a read that
// failed.
func TestTheClientReadsTheServersAnswers(t *testing.T) {
	t.Parallel()
	req := &apiv1.UploadWindowRequest{ChatKey: backend.ChatKey, WindowKey: "k"}
	paid := backend.MakePaidState(7, backend.ChatKey)
	tag, err := backend.DeriveETag(paid)
	if err != nil {
		t.Fatal(err)
	}
	answered, err1 := backend.AnswerUpload(req, backend.Receipt)
	pending, err2 := backend.AnswerUpload(req, backend.AnswerPending(time.Minute))
	refused, err3 := backend.RefuseUpload(req, connect.CodeResourceExhausted, http.Header{"Retry-After": {"120"}})
	state, err4 := backend.AnswerState("", paid, 90*time.Second)
	unchanged, err5 := backend.AnswerState(tag, nil, time.Minute)
	failed, err6 := backend.FailState(http.StatusInternalServerError)
	if err := errors.Join(err1, err2, err3, err4, err5, err6); err != nil {
		t.Fatal(err)
	}
	stubbed := stub.New(t, answered, pending, refused, state, unchanged, failed)
	client := newClient(t, stubbed.Transport)
	if got, err := client.UploadWindow(t.Context(), req); err != nil || !proto.Equal(got, backend.Receipt) {
		t.Errorf("the first upload = %v, %v; want the receipt", got, err)
	}
	if got, err := client.UploadWindow(t.Context(), req); err != nil || got.GetPending().GetRetryAfterMs() != 60_000 {
		t.Errorf("the second upload = %v, %v; want it pending for a minute", got, err)
	}
	var e *connect.Error
	if _, err := client.UploadWindow(t.Context(), req); !errors.As(err, &e) ||
		e.Code() != connect.CodeResourceExhausted || e.Meta().Get("Retry-After") != "120" {
		t.Errorf("the third upload = %v; want it refused as resource exhausted, with its Retry-After", err)
	}
	got, etag, holds, err := client.FetchState(t.Context(), "")
	if err != nil || !proto.Equal(got, paid) || etag != tag || holds != 90*time.Second {
		t.Errorf("the first read = %v, %q, %v, %v; want the state under ETag %s for 90s", got, etag, holds, err, tag)
	}
	if got, etag, holds, err := client.FetchState(t.Context(), etag); err != nil || got != nil || etag != tag ||
		holds != time.Minute {
		t.Errorf("the second read = %v, %q, %v, %v; want it unchanged for a minute", got, etag, holds, err)
	}
	if got, _, _, err := client.FetchState(t.Context(), etag); err == nil {
		t.Errorf("the third read = %v; want it failed", got)
	}
}

// Sent says when each read of the state and each upload reached the server, since start.
func TestSentSaysWhenEachReadAndUploadReachedTheServer(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		req := &apiv1.UploadWindowRequest{ChatKey: backend.ChatKey, WindowKey: "k"}
		answered, err1 := backend.AnswerUpload(req, backend.Receipt)
		state, err2 := backend.AnswerState("", backend.MakePaidState(7), time.Minute)
		if err := errors.Join(err1, err2); err != nil {
			t.Fatal(err)
		}
		start := time.Now()
		stubbed := stub.New(t, answered, state)
		client := newClient(t, stubbed.Transport)
		_, err1 = client.UploadWindow(t.Context(), req)
		time.Sleep(time.Minute)
		_, _, _, err2 = client.FetchState(t.Context(), "")
		if err := errors.Join(err1, err2); err != nil {
			t.Fatal(err)
		}
		reads, uploads, err := backend.MeasureSends(stubbed, start)
		if err != nil || !slices.Equal(reads, []time.Duration{time.Minute}) || !slices.Equal(uploads, []time.Duration{0}) {
			t.Errorf("Sent = %v, %v, %v; want the read a minute after the upload, at once", reads, uploads, err)
		}
	})
}

// An answer's ETag is the same for the same answer, and changes with any change to it, as when a Space is renewed with
// no new version.
func TestAnETagChangesWithTheAnswer(t *testing.T) {
	t.Parallel()
	renewed := backend.MakePaidState(7, backend.ChatKey)
	renewed.Spaces[0].Entitlement.Until = timestamppb.New(time.Date(2026, 12, 9, 0, 0, 0, 0, time.UTC))
	paid, err1 := backend.DeriveETag(backend.MakePaidState(7, backend.ChatKey))
	again, err2 := backend.DeriveETag(backend.MakePaidState(7, backend.ChatKey))
	changed, err3 := backend.DeriveETag(renewed)
	if err := errors.Join(err1, err2, err3); err != nil {
		t.Fatal(err)
	}
	if paid != again || paid == changed {
		t.Errorf("the ETags are %s, %s and, renewed, %s; want the first two alike and the third not", paid, again, changed)
	}
}

// A read of the state that names another ETag is no exchange's: the stub fails the test with the ETag it wants.
func TestAStateIsAnsweredOnlyToTheETagItNames(t *testing.T) {
	t.Parallel()
	unchanged, err := backend.AnswerState(`"7"`, nil, time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	failed := &sink.T{TB: t}
	client := newClient(t, stub.New(failed, unchanged).Transport)
	if _, _, _, err := client.FetchState(t.Context(), `"6"`); err == nil {
		t.Error("a read naming another ETag was answered")
	}
	if reported := strings.Join(failed.End(), "\n"); !strings.Contains(reported,
		`If-None-Match is "\"6\"", want "\"7\""`) {
		t.Errorf("the stub reported %q; want the ETag it wants named", reported)
	}
}

// A read of a chat's suggestions is POSTed with its request, which the server's check reads decoded, and the client
// reads the server's answer, or its refusal with the code it was refused with.
func TestTheClientReadsTheServersSuggestions(t *testing.T) {
	t.Parallel()
	req := &apiv1.SuggestionServiceGetRequest{SpaceId: "s", ChatKey: backend.ChatKey, MessageIds: []string{"m1", "m2"}}
	answer := &apiv1.SuggestionServiceGetResponse{Messages: []*apiv1.FlaggedMessage{{Id: "m1",
		Options: []*apiv1.SuggestionOption{{Text: sink.Sentinel}}}}}
	asked := func(got *apiv1.SuggestionServiceGetRequest) error {
		if !proto.Equal(got, req) {
			return errors.New("not the request sent")
		}
		return nil
	}
	answered, err1 := backend.AnswerSuggestions(answer)
	refused, err2 := backend.RefuseSuggestions(connect.CodePermissionDenied)
	if err := errors.Join(err1, err2); err != nil {
		t.Fatal(err)
	}
	client := newClient(t, stub.New(t, backend.ExpectSuggestions(asked, answered),
		backend.ExpectSuggestions(asked, refused)).Transport)
	if got, err := client.Get(t.Context(), req); err != nil || !proto.Equal(got, answer) {
		t.Errorf("the first read = %v, %v; want the answer", got, err)
	}
	if _, err := client.Get(t.Context(), req); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Errorf("the second read = %v; want it refused as permission denied", err)
	}
}

// A generation and an ask are POSTed with their target and context, which the server's check reads decoded, and the
// client reads the options the server made, or its refusal with the code it was refused with.
func TestTheClientReadsTheServersGeneratedOptions(t *testing.T) {
	t.Parallel()
	target := &apiv1.WindowMessage{Id: "m1", Parts: []*apiv1.WindowPart{{Text: "Lunch?"}}}
	before := []*apiv1.WindowMessage{{Id: "m0", Parts: []*apiv1.WindowPart{{Text: "Hi"}}}}
	req := &apiv1.GenerateRequest{SpaceId: "s", ChatKey: backend.ChatKey, Target: target, Context: before}
	ask := &apiv1.AskRequest{SpaceId: "s", ChatKey: backend.ChatKey, Target: target, Context: before,
		Words: "say yes"}
	options := []*apiv1.SuggestionOption{{Text: sink.Sentinel}}
	generated, err1 := backend.AnswerGenerate(&apiv1.GenerateResponse{Options: options})
	refused, err2 := backend.RefuseSuggestions(connect.CodeResourceExhausted)
	asked, err3 := backend.AnswerAsk(&apiv1.AskResponse{Options: options})
	if err := errors.Join(err1, err2, err3); err != nil {
		t.Fatal(err)
	}
	client := newClient(t, stub.New(t, backend.ExpectGenerate(matchSent(req), generated),
		backend.ExpectGenerate(matchSent(req), refused), backend.ExpectAsk(matchSent(ask), asked)).Transport)
	if got, err := client.Generate(t.Context(), req); err != nil || len(got.GetOptions()) != 1 ||
		!proto.Equal(got.GetOptions()[0], options[0]) {
		t.Errorf("the first generation = %v, %v; want the answer's option", got, err)
	}
	if _, err := client.Generate(t.Context(), req); connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Errorf("the second generation = %v; want it refused as resource exhausted", err)
	}
	if got, err := client.Ask(t.Context(), ask); err != nil || len(got.GetOptions()) != 1 ||
		!proto.Equal(got.GetOptions()[0], options[0]) {
		t.Errorf("the ask = %v, %v; want the answer's option", got, err)
	}
}

// matchSent is a server's check that the request it decoded is sent.
func matchSent[M proto.Message](sent M) func(M) error {
	return func(got M) error {
		if !proto.Equal(got, sent) {
			return errors.New("not the request sent")
		}
		return nil
	}
}
