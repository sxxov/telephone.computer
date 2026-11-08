package windowtest_test

import (
	"errors"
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
	coresync "telephone.computer/core/sync"
	"telephone.computer/core/sync/windowtest"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/httpstub"
	"telephone.computer/shared/logtest"
)

// The host answers each read of the session token, and of the time zone, as its fields say.
func TestHostAnswersAsItsFieldsSay(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		host    windowtest.Host
		token   string // found
		missing bool
		err     error
		zone    string
	}{
		"signed in":            {host: windowtest.Host{Token: "t"}, token: "t", zone: "UTC"},
		"signed out":           {host: windowtest.Host{}, missing: true, zone: "UTC"},
		"locked":               {host: windowtest.Host{Token: "t", Locked: true}, err: windowtest.ErrLocked, zone: "UTC"},
		"no outcome":           {host: windowtest.Host{Token: "t", Unset: true}, zone: "UTC"},
		"in a zone it names":   {host: windowtest.Host{Token: "t", Zone: "Asia/Kuala_Lumpur"}, token: "t", zone: "Asia/Kuala_Lumpur"},
		"signed out elsewhere": {host: windowtest.Host{Zone: "Europe/London"}, missing: true, zone: "Europe/London"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			client := tc.host.Client()
			read, err := client.ReadSecret(t.Context(), &corev1.ReadSecretRequest{Secret: corev1.Secret_SECRET_SESSION_TOKEN})
			if !errors.Is(err, tc.err) || read.GetFound().GetValue() != tc.token || (read.GetMissing() != nil) != tc.missing {
				t.Errorf("ReadSecret = %v, %v; want token %q, missing %t, error %v", read, err, tc.token, tc.missing, tc.err)
			}
			zone, err := client.TimeZone(t.Context(), &corev1.TimeZoneRequest{})
			if err != nil || zone.GetName() != tc.zone {
				t.Errorf("TimeZone = %v, %v; want %s", zone, err, tc.zone)
			}
		})
	}
}

// The server's answers are what the core's client reads from them: a receipt, a delay, a refusal with its code and
// fields, a state under its ETag, and Not Modified to a read naming that ETag, each with its max-age; and a read that
// failed.
func TestTheClientReadsTheServersAnswers(t *testing.T) {
	t.Parallel()
	req := &apiv1.UploadWindowRequest{ChatKey: windowtest.ChatKey, WindowKey: "k"}
	paid := windowtest.Paid(7, windowtest.ChatKey)
	tag, err := windowtest.ETag(paid)
	if err != nil {
		t.Fatal(err)
	}
	answered, err1 := windowtest.Answer(req, windowtest.Receipt)
	pending, err2 := windowtest.Answer(req, windowtest.PendingAfter(time.Minute))
	refused, err3 := windowtest.Refuse(req, connect.CodeResourceExhausted, http.Header{"Retry-After": {"120"}})
	state, err4 := windowtest.State("", paid, 90*time.Second)
	unchanged, err5 := windowtest.State(tag, nil, time.Minute)
	failed, err6 := windowtest.StateFailed(http.StatusInternalServerError)
	if err := errors.Join(err1, err2, err3, err4, err5, err6); err != nil {
		t.Fatal(err)
	}
	stub := httpstub.New(t, answered, pending, refused, state, unchanged, failed)
	client := coresync.NewClient(stub.Transport, windowtest.Server, windowtest.Host{Token: "t"}.Client())
	if got, err := client.UploadWindow(t.Context(), req); err != nil || !proto.Equal(got, windowtest.Receipt) {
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
	got, etag, holds, err := client.GetState(t.Context(), "")
	if err != nil || !proto.Equal(got, paid) || etag != tag || holds != 90*time.Second {
		t.Errorf("the first read = %v, %q, %v, %v; want the state under ETag %s for 90s", got, etag, holds, err, tag)
	}
	if got, etag, holds, err := client.GetState(t.Context(), etag); err != nil || got != nil || etag != tag ||
		holds != time.Minute {
		t.Errorf("the second read = %v, %q, %v, %v; want it unchanged for a minute", got, etag, holds, err)
	}
	if got, _, _, err := client.GetState(t.Context(), etag); err == nil {
		t.Errorf("the third read = %v; want it failed", got)
	}
}

// Sent says when each read of the state and each upload reached the server, since start.
func TestSentSaysWhenEachReadAndUploadReachedTheServer(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		req := &apiv1.UploadWindowRequest{ChatKey: windowtest.ChatKey, WindowKey: "k"}
		answered, err1 := windowtest.Answer(req, windowtest.Receipt)
		state, err2 := windowtest.State("", windowtest.Paid(7), time.Minute)
		if err := errors.Join(err1, err2); err != nil {
			t.Fatal(err)
		}
		start := time.Now()
		stub := httpstub.New(t, answered, state)
		client := coresync.NewClient(stub.Transport, windowtest.Server, windowtest.Host{Token: "t"}.Client())
		_, err1 = client.UploadWindow(t.Context(), req)
		time.Sleep(time.Minute)
		_, _, _, err2 = client.GetState(t.Context(), "")
		if err := errors.Join(err1, err2); err != nil {
			t.Fatal(err)
		}
		reads, uploads, err := windowtest.Sent(stub, start)
		if err != nil || !slices.Equal(reads, []time.Duration{time.Minute}) || !slices.Equal(uploads, []time.Duration{0}) {
			t.Errorf("Sent = %v, %v, %v; want the read a minute after the upload, at once", reads, uploads, err)
		}
	})
}

// An answer's ETag is the same for the same answer, and changes with any change to it, as when a Space is renewed with
// no new version.
func TestAnETagChangesWithTheAnswer(t *testing.T) {
	t.Parallel()
	renewed := windowtest.Paid(7, windowtest.ChatKey)
	renewed.Spaces[0].Entitlement.Until = timestamppb.New(time.Date(2026, 12, 9, 0, 0, 0, 0, time.UTC))
	paid, err1 := windowtest.ETag(windowtest.Paid(7, windowtest.ChatKey))
	again, err2 := windowtest.ETag(windowtest.Paid(7, windowtest.ChatKey))
	changed, err3 := windowtest.ETag(renewed)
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
	unchanged, err := windowtest.State(`"7"`, nil, time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	failed := &logtest.T{TB: t}
	client := coresync.NewClient(httpstub.New(failed, unchanged).Transport, windowtest.Server,
		windowtest.Host{Token: "t"}.Client())
	if _, _, _, err := client.GetState(t.Context(), `"6"`); err == nil {
		t.Error("a read naming another ETag was answered")
	}
	if reported := strings.Join(failed.End(), "\n"); !strings.Contains(reported, `If-None-Match is "\"6\"", want "\"7\""`) {
		t.Errorf("the stub reported %q; want the ETag it wants named", reported)
	}
}
