package sync

import (
	"errors"
	"net/http"
	"slices"
	"testing"
	"testing/synctest"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"

	"telephone.computer/core/sync/windowtest"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/httpstub"
	"telephone.computer/shared/logtest"
	"telephone.computer/shared/window"
)

// bearers is the Authorization each request stub was sent carried.
func bearers(stub *http.Client) []string {
	var out []string
	for _, sent := range httpstub.SentTo(stub) {
		out = append(out, sent.Authorization)
	}
	return out
}

func TestTheClientCallsWithTheSessionWithinItsDeadline(t *testing.T) {
	t.Parallel()
	// A live window in the foreground, which may wait for its summary.
	req := upload("3EB0A1")
	req.WaitMs = uint32(liveWait / time.Millisecond)
	acknowledged, err := windowtest.Answer(req, windowtest.Receipt)
	if err != nil {
		t.Fatal(err)
	}
	for name, tc := range map[string]struct {
		host      windowtest.Host
		exchanges []httpstub.Exchange
		want      error         // nil: the receipt
		bearers   []string      // the Authorization each request carried
		took      time.Duration // how long the call took, to the second
	}{
		"an upload carries the session and the window, and reads the receipt": {
			host: windowtest.Host{Token: "session-" + logtest.Sentinel}, exchanges: []httpstub.Exchange{acknowledged},
			bearers: []string{"Bearer session-" + logtest.Sentinel},
		},
		"signed out, nothing is sent": {host: windowtest.Host{}, want: ErrSignedOut},
		"a keychain that cannot be read fails the call, and is not signed out": {
			host: windowtest.Host{Token: "t", Locked: true}, want: windowtest.ErrLocked,
		},
		"an answer with no outcome fails the call, and is not signed out": {
			host: windowtest.Host{Token: "t", Unset: true}, want: errNoOutcome,
		},
		"a server that does not answer is given up at the deadline": {
			host: windowtest.Host{Token: "t"}, exchanges: []httpstub.Exchange{httpstub.Hung(acknowledged)}, want: errDeadline,
			bearers: []string{"Bearer t"}, took: callOverhead + liveWait,
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				stub := httpstub.New(t, tc.exchanges...)
				client := NewClient(stub.Transport, windowtest.Server, tc.host.Client())
				start := time.Now()
				got, err := client.UploadWindow(t.Context(), req)
				switch {
				case tc.want == nil && (err != nil || !proto.Equal(got, windowtest.Receipt)):
					t.Errorf("UploadWindow = %v, %v; want the receipt", got, err)
				case tc.want != nil && !errors.Is(err, tc.want):
					t.Errorf("UploadWindow = %v, %v; want %v", got, err, tc.want)
				}
				if took := time.Since(start).Truncate(time.Second); took != tc.took {
					t.Errorf("the call took %v, want %v", took, tc.took)
				}
				if got := bearers(stub); !slices.Equal(got, tc.bearers) {
					t.Errorf("the requests carried %q, want %q", got, tc.bearers)
				}
			})
		})
	}
}

// A call to a method that needs no session carries none, and reads none from the keychain: signed out, it is sent.
func TestACallThatNeedsNoSessionCarriesNone(t *testing.T) {
	t.Parallel()
	req := &apiv1.SignInRequest{Provider: apiv1.Provider_PROVIDER_DEV, IdToken: "id"}
	body, err := proto.Marshal(req)
	if err != nil {
		t.Fatal(err)
	}
	answer, err := proto.Marshal(&apiv1.SignInResponse{})
	if err != nil {
		t.Fatal(err)
	}
	stub := httpstub.New(t, httpstub.Exchange{
		Request: httpstub.Request{Method: http.MethodPost, URL: windowtest.Server + apiv1connect.AuthServiceSignInProcedure,
			Body: body},
		Response: httpstub.Response{Status: http.StatusOK, Header: http.Header{"Content-Type": {"application/proto"}},
			Body: answer},
	})
	auth := apiv1connect.NewAuthServiceClient(stub, windowtest.Server, connect.WithInterceptors(session(windowtest.Host{}.Client())))
	if _, err := auth.SignIn(t.Context(), req); err != nil {
		t.Fatalf("SignIn signed out = %v; want it sent", err)
	}
	if got := bearers(stub); !slices.Equal(got, []string{""}) {
		t.Errorf("SignIn carried %q; want no Authorization", got)
	}
}

// A live upload in the foreground waits for its summary no longer than the API lets a call wait.
func TestALiveUploadWaitsWithinTheAPIsBound(t *testing.T) {
	t.Parallel()
	if liveWait > window.WaitMax {
		t.Errorf("a live upload waits %v, longer than window.WaitMax, %v", liveWait, window.WaitMax)
	}
}

func TestTheClientReadsNoAnswerOverItsBound(t *testing.T) {
	t.Parallel()
	req := upload("3EB0A1")
	// Bytes no answer decodes from, so a client that read them would fail otherwise.
	long, err := windowtest.Upload(req, httpstub.Response{Status: http.StatusOK,
		Header: http.Header{"Content-Type": {"application/proto"}}, Body: make([]byte, answerBytesMax+1)})
	if err != nil {
		t.Fatal(err)
	}
	client := NewClient(httpstub.New(t, long).Transport, windowtest.Server, windowtest.Host{Token: "t"}.Client())
	if _, err := client.UploadWindow(t.Context(), req); connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Errorf("an answer of %d bytes = %v; want it unread, as resource exhausted", answerBytesMax+1, err)
	}
}

func TestTheClientFollowsNoRedirect(t *testing.T) {
	t.Parallel()
	req := upload("3EB0A1")
	for _, status := range []int{http.StatusFound, http.StatusTemporaryRedirect, http.StatusPermanentRedirect} {
		// The server's own host over plain http, to which Go would send the Authorization a redirect carried.
		moved, err := windowtest.Upload(req, httpstub.Response{Status: status,
			Header: http.Header{"Location": {"http://api.telephone.test/api.v1.ChatService/UploadWindow"}}})
		if err != nil {
			t.Fatal(err)
		}
		stub := httpstub.New(t, moved)
		client := NewClient(stub.Transport, windowtest.Server, windowtest.Host{Token: "t"}.Client())
		if got, err := client.UploadWindow(t.Context(), req); err == nil {
			t.Errorf("an upload answered %d = %v; want an error", status, got)
		}
		if sent := len(httpstub.SentTo(stub)); sent != 1 {
			t.Errorf("an upload answered %d sent %d requests; want 1", status, sent)
		}
	}
}

// An answer holds for its Cache-Control's max-age, and for no time when it names none or no number.
func TestAnAnswerHoldsForItsMaxAge(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		values []string // of Cache-Control
		want   time.Duration
	}{
		"the server's":                     {values: []string{"private, max-age=90"}, want: 90 * time.Second},
		"0":                                {values: []string{"private, max-age=0"}},
		"none":                             {},
		"no max-age":                       {values: []string{"no-store"}},
		"no number":                        {values: []string{"max-age=soon"}},
		"a negative":                       {values: []string{"max-age=-5"}},
		"in capitals, among others":        {values: []string{"public, MAX-AGE=5, must-revalidate"}, want: 5 * time.Second},
		"in a second field":                {values: []string{"private", "max-age=30"}, want: 30 * time.Second},
		"past the most a cache need count": {values: []string{"max-age=99999999999999999999"}, want: 1 << 31 * time.Second},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			if got := maxAge(http.Header{"Cache-Control": tc.values}); got != tc.want {
				t.Errorf("maxAge(%q) = %v; want %v", tc.values, got, tc.want)
			}
		})
	}
}
