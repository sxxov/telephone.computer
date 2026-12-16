package backend_test

import (
	"context"
	"database/sql"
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

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/backend"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	coresync "telephone.computer/core/sync"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/harness/templates"
)

// coreSQLite is a fresh core.sqlite for each test, which the memory windows a client serves need.
var coreSQLite = templates.New(store.Open)

// newClient returns the core's server client over transport, signed in with the token "t", as the core builds it:
// through the memory windows that end the session it carries, over st, the core.sqlite a generation composes from.
func newClient(t *testing.T, st *store.Store, transport http.RoundTripper) *coresync.Client {
	host := app.Host{Token: "t"}.Serve()
	client := coresync.NewClient(transport, backend.Server, nil, host)
	coresync.New(st, client, host, slog.New(slog.DiscardHandler))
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
	client := newClient(t, coreSQLite.Open(t), stubbed.Transport)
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
		client := newClient(t, coreSQLite.Open(t), stubbed.Transport)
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
	client := newClient(t, coreSQLite.Open(t), stub.New(failed, unchanged).Transport)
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
	client := newClient(t, coreSQLite.Open(t), stub.New(t, backend.ExpectSuggestions(asked, answered),
		backend.ExpectSuggestions(asked, refused)).Transport)
	if got, err := client.ReadSuggestions(t.Context(), "s", backend.ChatKey, []string{"m1", "m2"}); err != nil ||
		len(got) != 1 || !proto.Equal(got[0], answer.GetMessages()[0]) {
		t.Errorf("the first read = %v, %v; want the answer", got, err)
	}
	if _, err := client.ReadSuggestions(t.Context(), "s", backend.ChatKey, []string{"m1", "m2"}); connect.CodeOf(
		err) != connect.CodePermissionDenied {
		t.Errorf("the second read = %v; want it refused as permission denied", err)
	}
}

// A generation is POSTed with the target as core.sqlite holds it, in the Space and chat asked, which the server's check
// reads decoded, and the client reads the options the server made, or its refusal with the code it was refused with.
// A message the phone does not hold as it was listed is sent nothing, and so is one whose read of core.sqlite
// failed, which reports the failure.
func TestTheClientSendsAGenerationAndReadsItsOptions(t *testing.T) {
	t.Parallel()
	st := coreSQLite.Open(t)
	if err := st.Write(t.Context(), func(q *coredb.Queries) error {
		account, err := q.ReadAccount(t.Context(), coredb.ReadAccountParams{Network: "testnet", LoginID: "account"})
		if err != nil {
			return err
		}
		chat, err := q.UpsertChat(t.Context(), coredb.UpsertChatParams{Key: backend.ChatKey, AccountID: account,
			Capabilities: "{}"})
		if err != nil {
			return err
		}
		_, err = q.InsertMessage(t.Context(), coredb.InsertMessageParams{ChatID: chat, SourceID: sql.NullString{
			String: "m1", Valid: true}, Sender: "alice", SortTs: 1000, Text: "Lunch?",
			Status: corev1.MessageStatus_MESSAGE_STATUS_DELIVERED, Kind: corev1.RowKind_ROW_KIND_MESSAGE})
		return err
	}); err != nil {
		t.Fatal(err)
	}
	options := []*apiv1.SuggestionOption{{Text: sink.Sentinel}}
	generated, err1 := backend.AnswerGenerate(&apiv1.GenerateResponse{Options: options})
	refused, err2 := backend.RefuseSuggestions(connect.CodeResourceExhausted)
	if err := errors.Join(err1, err2); err != nil {
		t.Fatal(err)
	}
	asked := func(req *apiv1.GenerateRequest) error {
		target := req.GetTarget()
		if req.GetSpaceId() != "s" || req.GetChatKey() != backend.ChatKey || target.GetId() != "m1" ||
			len(target.GetParts()) != 1 || target.GetParts()[0].GetText() != "Lunch?" {
			return errors.New("not m1 as core.sqlite holds it, in the Space and chat asked")
		}
		return nil
	}
	client := newClient(t, st, stub.New(t, backend.ExpectGenerate(asked, generated),
		backend.ExpectGenerate(asked, refused)).Transport)
	if got, sent, err := client.GenerateOptions(t.Context(), "s", backend.ChatKey, store.ReplyTarget{ID: "m1"}); err != nil ||
		!sent || len(got) != 1 || !proto.Equal(got[0], options[0]) {
		t.Errorf("the first generation = %v, sent %t, %v; want the answer's option", got, sent, err)
	}
	if _, sent, err := client.GenerateOptions(t.Context(), "s", backend.ChatKey, store.ReplyTarget{ID: "m1"}); !sent ||
		connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Errorf("the second generation = sent %t, %v; want it refused as resource exhausted", sent, err)
	}
	if _, sent, err := client.GenerateOptions(t.Context(), "s", backend.ChatKey, store.ReplyTarget{ID: "m1",
		EditedTs: 1}); sent || err != nil {
		t.Errorf("a generation for m1 as listed before an edit = sent %t, %v; want nothing sent", sent, err)
	}
	unread, cancel := context.WithCancel(t.Context())
	cancel()
	if _, sent, err := client.GenerateOptions(unread, "s", backend.ChatKey, store.ReplyTarget{ID: "m1"}); sent ||
		!errors.Is(err, context.Canceled) {
		t.Errorf("a generation whose read of core.sqlite failed = sent %t, %v; want nothing sent and the failure", sent,
			err)
	}
}
