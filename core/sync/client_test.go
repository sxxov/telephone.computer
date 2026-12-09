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

	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/backend"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/window"
)

// newClient returns the server client of memory windows over a core.sqlite of their own, as the core builds it, over
// transport, as the device signed in as h.
func newClient(t *testing.T, transport http.RoundTripper, h app.Host) *Client {
	return newSync(coreSQLite.Open(t), transport, h).client
}

// listBearers lists the Authorization each request the stub was sent carried.
func listBearers(stubbed *http.Client) []string {
	var out []string
	for _, sent := range stub.ListSent(stubbed) {
		out = append(out, sent.Authorization)
	}
	return out
}

func TestTheClientCallsWithTheSessionWithinItsDeadline(t *testing.T) {
	t.Parallel()
	// A live window in the foreground, which may wait for its summary.
	req := buildLiveUpload("3EB0A1")
	req.WaitMs = uint32(liveWait / time.Millisecond)
	acknowledged, err := backend.AnswerUpload(req, backend.Receipt)
	if err != nil {
		t.Fatal(err)
	}
	for name, tc := range map[string]struct {
		host      app.Host
		exchanges []stub.Exchange
		want      error         // nil: the receipt
		bearers   []string      // the Authorization each request carried
		took      time.Duration // how long the call took, to the second
	}{
		"an upload carries the session and the window, and reads the receipt": {
			host: app.Host{Token: "session-" + sink.Sentinel}, exchanges: []stub.Exchange{acknowledged},
			bearers: []string{"Bearer session-" + sink.Sentinel},
		},
		"signed out, nothing is sent": {host: app.Host{}, want: ErrSignedOut},
		"a keychain that cannot be read fails the call, and is not signed out": {
			host: app.Host{Token: "t", Locked: true}, want: app.ErrLocked,
		},
		"an answer with no outcome fails the call, and is not signed out": {
			host: app.Host{Token: "t", Unset: true}, want: errNoOutcome,
		},
		"a server that does not answer is given up at the deadline": {
			host: app.Host{Token: "t"}, exchanges: []stub.Exchange{stub.Hold(acknowledged)}, want: errDeadline,
			bearers: []string{"Bearer t"}, took: callOverhead + liveWait,
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				stubbed := stub.New(t, tc.exchanges...)
				client := newClient(t, stubbed.Transport, tc.host)
				start := time.Now()
				got, err := client.UploadWindow(t.Context(), req)
				switch {
				case tc.want == nil && (err != nil || !proto.Equal(got, backend.Receipt)):
					t.Errorf("UploadWindow = %v, %v; want the receipt", got, err)
				case tc.want != nil && !errors.Is(err, tc.want):
					t.Errorf("UploadWindow = %v, %v; want %v", got, err, tc.want)
				}
				if took := time.Since(start).Truncate(time.Second); took != tc.took {
					t.Errorf("the call took %v, want %v", took, tc.took)
				}
				if got := listBearers(stubbed); !slices.Equal(got, tc.bearers) {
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
	stubbed := stub.New(t, stub.Exchange{
		Request: stub.Request{Method: http.MethodPost, URL: backend.Server + apiv1connect.AuthServiceSignInProcedure,
			Body: body},
		Response: stub.Response{Status: http.StatusOK, Header: http.Header{"Content-Type": {"application/proto"}},
			Body: answer},
	})
	auth := apiv1connect.NewAuthServiceClient(stubbed, backend.Server,
		connect.WithInterceptors((&Client{}).authorizeSession(app.Host{}.Serve())))
	if _, err := auth.SignIn(t.Context(), req); err != nil {
		t.Fatalf("SignIn signed out = %v; want it sent", err)
	}
	if got := listBearers(stubbed); !slices.Equal(got, []string{""}) {
		t.Errorf("SignIn carried %q; want no Authorization", got)
	}
}

// A live upload in the foreground waits for its summary no longer than the API lets a call wait.
func TestALiveUploadWaitsWithinTheAPIsBound(t *testing.T) {
	t.Parallel()
	if liveWait > window.WaitMax {
		t.Errorf("a live upload waits %v, longer than the API's bound, %v", liveWait, window.WaitMax)
	}
}

func TestTheClientReadsNoAnswerOverItsBound(t *testing.T) {
	t.Parallel()
	req := buildLiveUpload("3EB0A1")
	// Bytes no answer decodes from, so a client that read them would fail otherwise.
	long, err := backend.BuildUploadExchange(req, stub.Response{Status: http.StatusOK,
		Header: http.Header{"Content-Type": {"application/proto"}}, Body: make([]byte, answerBytesMax+1)})
	if err != nil {
		t.Fatal(err)
	}
	client := newClient(t, stub.New(t, long).Transport, app.Host{Token: "t"})
	if _, err := client.UploadWindow(t.Context(), req); connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Errorf("an answer of %d bytes = %v; want it unread, as resource exhausted", answerBytesMax+1, err)
	}
}

func TestTheClientFollowsNoRedirect(t *testing.T) {
	t.Parallel()
	req := buildLiveUpload("3EB0A1")
	for _, status := range []int{http.StatusFound, http.StatusTemporaryRedirect, http.StatusPermanentRedirect} {
		// The server's own host over plain http, to which Go would send the Authorization a redirect carried.
		moved, err := backend.BuildUploadExchange(req, stub.Response{Status: status,
			Header: http.Header{"Location": {"http://api.telephone.test/api.v1.ChatService/UploadWindow"}}})
		if err != nil {
			t.Fatal(err)
		}
		stubbed := stub.New(t, moved)
		client := newClient(t, stubbed.Transport, app.Host{Token: "t"})
		if got, err := client.UploadWindow(t.Context(), req); err == nil {
			t.Errorf("an upload answered %d = %v; want an error", status, got)
		}
		if sent := len(stub.ListSent(stubbed)); sent != 1 {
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
		"the server's":              {values: []string{"private, max-age=90"}, want: 90 * time.Second},
		"0":                         {values: []string{"private, max-age=0"}},
		"none":                      {},
		"no max-age":                {values: []string{"no-store"}},
		"no number":                 {values: []string{"max-age=soon"}},
		"a negative":                {values: []string{"max-age=-5"}},
		"in capitals, among others": {values: []string{"public, MAX-AGE=5, must-revalidate"}, want: 5 * time.Second},
		"in a second field":         {values: []string{"private", "max-age=30"}, want: 30 * time.Second},
		"past the most a cache counts": {values: []string{"max-age=99999999999999999999"},
			want: deltaSecondsMax * time.Second},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			if got := parseMaxAge(http.Header{"Cache-Control": tc.values}); got != tc.want {
				t.Errorf("maxAge(%q) = %v; want %v", tc.values, got, tc.want)
			}
		})
	}
}

// A call our server refuses with the SignedOut detail fails with errSessionRefused, whatever its code, and keeps the
// server's error, whose code still decides how the call's caller handles it; a refusal without it is only the
// server's error.
func TestOnlyTheSignedOutDetailMarksARefusedSession(t *testing.T) {
	t.Parallel()
	detail, err := connect.NewErrorDetail(&apiv1.SignedOut{})
	if err != nil {
		t.Fatal(err)
	}
	req := buildLiveUpload("3EB0A1")
	for name, tc := range map[string]struct {
		code      connect.Code
		signedOut bool
	}{
		"Unauthenticated with the detail": {code: connect.CodeUnauthenticated, signedOut: true},
		"Unauthenticated alone":           {code: connect.CodeUnauthenticated},
		"another code with the detail":    {code: connect.CodePermissionDenied, signedOut: true},
		"another code alone":              {code: connect.CodePermissionDenied},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			refused := connect.NewError(tc.code, errors.New("refused"))
			if tc.signedOut {
				refused.AddDetail(detail)
			}
			res, err1 := stub.AnswerConnectError(refused)
			exchange, err2 := backend.BuildUploadExchange(req, res)
			if err := errors.Join(err1, err2); err != nil {
				t.Fatal(err)
			}
			client := newClient(t, stub.New(t, exchange).Transport, app.Host{Token: "t"})
			_, err := client.UploadWindow(t.Context(), req)
			if errors.Is(err, errSessionRefused) != tc.signedOut || connect.CodeOf(err) != tc.code {
				t.Errorf("UploadWindow = %v; want refused as signed out %t, with %v", err, tc.signedOut, tc.code)
			}
		})
	}
}

// SignOutToken carries the token it is given, reading no keychain, and a server that does not answer is given up at
// callOverhead.
func TestSignOutTokenCarriesItsTokenWithinItsDeadline(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		body, err := proto.Marshal(&apiv1.SignOutRequest{})
		if err != nil {
			t.Fatal(err)
		}
		stubbed := stub.New(t, stub.Hold(stub.Exchange{Request: stub.Request{Method: http.MethodPost,
			URL: backend.Server + apiv1connect.AuthServiceSignOutProcedure, Body: body}}))
		client := newClient(t, stubbed.Transport, app.Host{Token: "t", Locked: true})
		start := time.Now()
		if _, err := client.SignOutToken(t.Context(), "leftover-"+sink.Sentinel); !errors.Is(err, errDeadline) {
			t.Errorf("SignOutToken = %v; want %v", err, errDeadline)
		}
		if took := time.Since(start); took != callOverhead {
			t.Errorf("SignOutToken took %v; want %v", took, callOverhead)
		}
		if got, want := listBearers(stubbed), []string{"Bearer leftover-" + sink.Sentinel}; !slices.Equal(got, want) {
			t.Errorf("SignOutToken carried %q; want %q", got, want)
		}
	})
}

// SignOut carries the session, and a server that does not answer is given up at callOverhead.
func TestSignOutCarriesTheSessionWithinItsDeadline(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		body, err := proto.Marshal(&apiv1.SignOutRequest{})
		if err != nil {
			t.Fatal(err)
		}
		stubbed := stub.New(t, stub.Hold(stub.Exchange{Request: stub.Request{Method: http.MethodPost,
			URL: backend.Server + apiv1connect.AuthServiceSignOutProcedure, Body: body}}))
		client := newClient(t, stubbed.Transport, app.Host{Token: "session-" + sink.Sentinel})
		start := time.Now()
		if _, err := client.SignOut(t.Context()); !errors.Is(err, errDeadline) {
			t.Errorf("SignOut = %v; want %v", err, errDeadline)
		}
		if took := time.Since(start); took != callOverhead {
			t.Errorf("SignOut took %v; want %v", took, callOverhead)
		}
		if got, want := listBearers(stubbed), []string{"Bearer session-" + sink.Sentinel}; !slices.Equal(got, want) {
			t.Errorf("SignOut carried %q; want %q", got, want)
		}
	})
}
