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
	acknowledged, err := answer(req, receipt)
	if err != nil {
		t.Fatal(err)
	}
	for name, tc := range map[string]struct {
		host      host
		exchanges []httpstub.Exchange
		want      error         // nil: the receipt
		bearers   []string      // the Authorization each request carried
		took      time.Duration // how long the call took, to the second
	}{
		"an upload carries the session and the window, and reads the receipt": {
			host: host{token: "session-" + logtest.Sentinel}, exchanges: []httpstub.Exchange{acknowledged},
			bearers: []string{"Bearer session-" + logtest.Sentinel},
		},
		"signed out, nothing is sent": {host: host{}, want: ErrSignedOut},
		"a keychain that cannot be read fails the call, and is not signed out": {
			host: host{token: "t", locked: true}, want: errLocked,
		},
		"an answer with no outcome fails the call, and is not signed out": {
			host: host{token: "t", unset: true}, want: errNoOutcome,
		},
		"a server that does not answer is given up at the deadline": {
			host: host{token: "t"}, exchanges: []httpstub.Exchange{httpstub.Hung(acknowledged)}, want: errDeadline,
			bearers: []string{"Bearer t"}, took: callOverhead + liveWait,
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				stub := httpstub.New(t, tc.exchanges...)
				client, err := NewClient(stub.Transport, server, tc.host.client())
				if err != nil {
					t.Fatal(err)
				}
				start := time.Now()
				got, err := client.UploadWindow(t.Context(), req)
				switch {
				case tc.want == nil && (err != nil || !proto.Equal(got, receipt)):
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
		Request: httpstub.Request{Method: http.MethodPost, URL: server + apiv1connect.AuthServiceSignInProcedure,
			Body: body},
		Response: httpstub.Response{Status: http.StatusOK, Header: http.Header{"Content-Type": {"application/proto"}},
			Body: answer},
	})
	auth := apiv1connect.NewAuthServiceClient(stub, server, connect.WithInterceptors(session(host{}.client())))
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

func TestTheClientCallsAServerOverTLSAloneButADevBuildsOnItsHost(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		url          string
		release, dev bool // whether a release build, and a dev build (servable's dev), call the server at url
	}{
		{url: "https://api.telephone.test", release: true, dev: true},
		{url: "https://127.0.0.1:8443/api", release: true, dev: true},
		{url: "http://localhost:8080", dev: true},
		{url: "http://127.0.0.1:8080", dev: true},
		{url: "http://[::1]:8080", dev: true},
		// The Android emulator's alias for its host's loopback.
		{url: "http://10.0.2.2:8080", dev: true},
		{url: "http://api.telephone.test"},
		{url: "http://192.168.1.22:8080"},
		{url: "http://10.0.2.3:8080"},
		{url: "http://localhost.telephone.test"},
		{url: "ws://localhost:8080"},
		{url: "https://"},
		{url: "api.telephone.test"},
		{url: ""},
	} {
		for dev, want := range map[bool]bool{false: tc.release, true: tc.dev} {
			if err := servable(tc.url, dev); (err == nil) != want {
				t.Errorf("servable(%q, dev %v) = %v; want the server called: %v", tc.url, dev, err, want)
			}
		}
	}
	// This build is a dev build only under the devserver tag.
	_, err := NewClient(httpstub.New(t).Transport, "http://localhost:8080", host{}.client())
	if (err == nil) != devServer {
		t.Errorf("NewClient over plain http to localhost = %v; want it built only in a dev build (%v)", err, devServer)
	}
}

func TestTheClientReadsNoAnswerOverItsBound(t *testing.T) {
	t.Parallel()
	req := upload("3EB0A1")
	// Bytes no answer decodes from, so a client that read them would fail otherwise.
	long, err := exchange(req, httpstub.Response{Status: http.StatusOK,
		Header: http.Header{"Content-Type": {"application/proto"}}, Body: make([]byte, answerBytesMax+1)})
	if err != nil {
		t.Fatal(err)
	}
	client, err := NewClient(httpstub.New(t, long).Transport, server, host{token: "t"}.client())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := client.UploadWindow(t.Context(), req); connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Errorf("an answer of %d bytes = %v; want it unread, as resource exhausted", answerBytesMax+1, err)
	}
}

func TestTheClientFollowsNoRedirect(t *testing.T) {
	t.Parallel()
	req := upload("3EB0A1")
	for _, status := range []int{http.StatusFound, http.StatusTemporaryRedirect, http.StatusPermanentRedirect} {
		// The server's own host over plain http, to which Go would send the Authorization a redirect carried.
		moved, err := exchange(req, httpstub.Response{Status: status,
			Header: http.Header{"Location": {"http://api.telephone.test/api.v1.ChatService/UploadWindow"}}})
		if err != nil {
			t.Fatal(err)
		}
		stub := httpstub.New(t, moved)
		client, err := NewClient(stub.Transport, server, host{token: "t"}.client())
		if err != nil {
			t.Fatal(err)
		}
		if got, err := client.UploadWindow(t.Context(), req); err == nil {
			t.Errorf("an upload answered %d = %v; want an error", status, got)
		}
		if sent := len(httpstub.SentTo(stub)); sent != 1 {
			t.Errorf("an upload answered %d sent %d requests; want 1", status, sent)
		}
	}
}
