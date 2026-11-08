package windowtest_test

import (
	"errors"
	"net/http"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"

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
// fields, a state under its version's ETag, and Not Modified to a read naming that ETag.
func TestTheClientReadsTheServersAnswers(t *testing.T) {
	t.Parallel()
	req := &apiv1.UploadWindowRequest{ChatKey: windowtest.ChatKey, WindowKey: "k"}
	answered, err1 := windowtest.Answer(req, windowtest.Receipt)
	pending, err2 := windowtest.Answer(req, windowtest.PendingAfter(time.Minute))
	refused, err3 := windowtest.Refuse(req, connect.CodeResourceExhausted, http.Header{"Retry-After": {"120"}})
	state, err4 := windowtest.State("", windowtest.Paid(7, windowtest.ChatKey))
	unchanged, err5 := windowtest.State(`"7"`, nil)
	if err := errors.Join(err1, err2, err3, err4, err5); err != nil {
		t.Fatal(err)
	}
	stub := httpstub.New(t, answered, pending, refused, state, unchanged)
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
	got, etag, err := client.GetState(t.Context(), "")
	if err != nil || !proto.Equal(got, windowtest.Paid(7, windowtest.ChatKey)) || etag != `"7"` {
		t.Errorf("the first read = %v, %q, %v; want the state under ETag \"7\"", got, etag, err)
	}
	if got, etag, err := client.GetState(t.Context(), etag); err != nil || got != nil || etag != `"7"` {
		t.Errorf("the second read = %v, %q, %v; want it unchanged", got, etag, err)
	}
}

// A read of the state that names another ETag is no exchange's: the stub fails the test with the ETag it wants.
func TestAStateIsAnsweredOnlyToTheETagItNames(t *testing.T) {
	t.Parallel()
	unchanged, err := windowtest.State(`"7"`, nil)
	if err != nil {
		t.Fatal(err)
	}
	failed := &logtest.T{TB: t}
	client := coresync.NewClient(httpstub.New(failed, unchanged).Transport, windowtest.Server,
		windowtest.Host{Token: "t"}.Client())
	if _, _, err := client.GetState(t.Context(), `"6"`); err == nil {
		t.Error("a read naming another ETag was answered")
	}
	if reported := strings.Join(failed.End(), "\n"); !strings.Contains(reported, `If-None-Match is "\"6\"", want "\"7\""`) {
		t.Errorf("the stub reported %q; want the ETag it wants named", reported)
	}
}
