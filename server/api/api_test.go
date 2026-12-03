package api_test

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"connectrpc.com/connect"

	"telephone.computer/server/api"
	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/harness/endpoint"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/sensitive"
)

// signIn serves api.v1.AuthService through its generated handler: SignIn calls the function, and SignOut succeeds.
type signIn func(context.Context, apiv1server.SignInRequest) (*apiv1.SignInResponse, error)

func (s signIn) SignIn(ctx context.Context, req apiv1server.SignInRequest) (*apiv1.SignInResponse, error) {
	return s(ctx, req)
}

func (signIn) SignOut(context.Context, apiv1server.SignOutRequest) (*apiv1.SignOutResponse, error) {
	return &apiv1.SignOutResponse{}, nil
}

func (signIn) DeleteAccount(context.Context, apiv1server.DeleteAccountRequest) (*apiv1.DeleteAccountResponse, error) {
	return &apiv1.DeleteAccountResponse{}, nil
}

// A request that breaks the schema's rules is refused before its handler, through the generated handler, and neither
// the refusal nor the log quotes it: SignIn's nonce is too short, and its token holds the sentinel.
func TestABadRequestIsRefusedAtTheInterceptor(t *testing.T) {
	t.Parallel()
	log := sink.New(t)
	reached := 0
	mux := api.NewMux(logging.New(log), endpoint.Open)
	api.Mount(mux, apiv1server.NewAuthServiceHandler, apiv1server.AuthServer(signIn(func(context.Context,
		apiv1server.SignInRequest,
	) (*apiv1.SignInResponse, error) {
		reached++
		return &apiv1.SignInResponse{}, nil
	})))
	ts := endpoint.Serve(mux, logging.New(log))
	client := apiv1connect.NewAuthServiceClient(ts.Client(), ts.URL)
	request := func(nonce string) *apiv1.SignInRequest {
		return &apiv1.SignInRequest{Provider: apiv1.Provider_PROVIDER_GOOGLE, IdToken: sink.Sentinel, Nonce: nonce,
			Device: &apiv1.DeviceDescription{Platform: apiv1.Platform_PLATFORM_IOS, Model: "iPhone18,1"}}
	}
	_, refused := client.SignIn(t.Context(), request("short"))
	_, admitted := client.SignIn(t.Context(), request(rand.Text()))
	ts.Close()

	if connect.CodeOf(refused) != connect.CodeInvalidArgument || !strings.Contains(refused.Error(), "nonce: ") {
		t.Fatalf("the bad request answered %v, want InvalidArgument naming the nonce", refused)
	}
	if form, holds := sink.FindSentinel(refused.Error()); holds {
		t.Errorf("the refusal quotes the request, %s: %v", form, refused)
	}
	if admitted != nil || reached != 1 {
		t.Fatalf("a good request answered %v, and requests reached the handler %d times; want once", admitted, reached)
	}
	sink.Clean(t, log, `"msg":"call refused","procedure":"`+apiv1connect.AuthServiceSignInProcedure+`"`,
		`"code":"invalid_argument"}`)
}

// caller is the key under which the tests' gate puts who it admitted.
type caller struct{}

// unread is a request body that fails the test if the server reads it.
type unread struct{ t *testing.T }

func (u unread) Read([]byte) (int, error) {
	u.t.Error("the server read the body of a call its gate refused")
	return 0, io.EOF
}

// The gate admits a call from its headers before Connect reads the body, and the call runs in the context it returns.
// A refusal never reads the body, and is logged and answered as the call log would: a refusal as the gate wrote it,
// an error the server caused as "internal error" alone, its text only in the log.
func TestTheGateDecidesBeforeTheBodyIsRead(t *testing.T) {
	t.Parallel()
	gate := func(ctx context.Context, _ connect.Spec, _ connect.Peer, header http.Header) (context.Context, error) {
		switch header.Get("Authorization") {
		case "Bearer good":
			return context.WithValue(ctx, caller{}, "user-1"), nil
		case "Bearer broken":
			return nil, errors.New("select from devices: database is locked")
		}
		return nil, connect.NewError(connect.CodeUnauthenticated, errors.New("sign in first"))
	}
	for name, tc := range map[string]struct {
		authorization string
		status        int
		body          string // in the answer
		log           string
	}{
		"no session":      {"", http.StatusUnauthorized, `"message":"sign in first"`, `"code":"unauthenticated"}`},
		"a stale session": {"Bearer " + sink.Sentinel, http.StatusUnauthorized, `"code":"unauthenticated"`, `"code":"unauthenticated"}`},
		"the gate fails": {"Bearer broken", http.StatusInternalServerError, `"message":"internal error"`,
			`"msg":"call failed","procedure":"` + apiv1connect.StateServiceGetStateProcedure + `"`},
		"a live session": {"Bearer good", http.StatusOK, `"stateVersion":"7"`, `"msg":"call","procedure":"`},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			log := sink.New(t)
			mux := api.NewMux(logging.New(log), gate)
			api.Mount(mux, apiv1server.NewStateServiceHandler, apiv1server.StateServer(endpoint.State(func(ctx context.Context) (
				*apiv1.GetStateResponse, error,
			) {
				if who := ctx.Value(caller{}); who != "user-1" {
					t.Errorf("the call ran as %v, want the gate's user-1", who)
				}
				return &apiv1.GetStateResponse{StateVersion: 7}, nil
			})))
			var body io.Reader = unread{t}
			if tc.status == http.StatusOK {
				body = strings.NewReader("{}")
			}
			req := httptest.NewRequest(http.MethodPost, apiv1connect.StateServiceGetStateProcedure, body)
			req.Header.Set("Content-Type", "application/json")
			if tc.authorization != "" {
				req.Header.Set("Authorization", tc.authorization)
			}
			rec := httptest.NewRecorder()
			mux.ServeHTTP(rec, req)
			if rec.Code != tc.status || !strings.Contains(rec.Body.String(), tc.body) {
				t.Errorf("the call answered %d %s, want %d holding %s", rec.Code, rec.Body, tc.status, tc.body)
			}
			if strings.Contains(rec.Body.String(), "database is locked") {
				t.Errorf("the answer holds the server's own error: %s", rec.Body)
			}
			if !strings.Contains(log.String(), tc.log) {
				t.Fatalf("the log lacks %s:\n%s", tc.log, log)
			}
			sink.Clean(t, log, tc.log)
			if tc.status == http.StatusInternalServerError && !strings.Contains(log.String(), "database is locked") {
				t.Errorf("the log lost the gate's error:\n%s", log)
			}
		})
	}
}

func TestAPanicInACallIsLoggedWithoutItsValue(t *testing.T) {
	t.Parallel()
	log := sink.New(t)
	ts, client := endpoint.ServeState(logging.New(log), func(context.Context) (*apiv1.GetStateResponse, error) {
		panic(errors.New(sink.Sentinel))
	})
	_, err := client.GetState(t.Context(), &apiv1.GetStateRequest{})
	ts.Close()

	if connect.CodeOf(err) != connect.CodeInternal || err.Error() != "internal: internal error" {
		t.Fatalf("the call answered %v, want Internal with a fixed message", err)
	}
	procedure := `"procedure":"` + apiv1connect.StateServiceGetStateProcedure + `"`
	sink.Clean(t, log,
		`"msg":"`+logging.Panicked+`",`+procedure+`,"panic":"*errors.errorString","frames":[`,
		// mise's GOFLAGS passes -trimpath, so a frame's file is its import path
		`"telephone.computer/server/api_test.TestAPanicInACallIsLoggedWithoutItsValue.func1 `+
			`telephone.computer/server/api/api_test.go:`,
		`"msg":"call failed",`+procedure,
		`"code":"internal","err":"internal: internal error"}`)
	if strings.Contains(log.String(), "0x") {
		t.Errorf("the log holds argument words:\n%s", log)
	}
}

// An error the server caused reaches the client as its code and "internal error" alone, never its text, which may be
// SQL or a tenant file's path; the log keeps it, holding content only in a sensitive value, redacted. A refusal
// reaches the client as the handler wrote it.
func TestAServerErrorReachesTheClientOnlyAsInternalError(t *testing.T) {
	t.Parallel()
	const file = "tenants/5f0c9a3e.db" // the server's own, which the client must not learn
	for name, tc := range map[string]struct {
		err  error
		want string // the client's error
		log  string // the log's line, which keeps what the client did not get
	}{
		"a plain error, which Connect makes Unknown": {
			fmt.Errorf("select from %s: %w", file, errors.New("disk I/O error")), "unknown: internal error",
			`"code":"unknown","err":"select from ` + file + `: disk I/O error"}`,
		},
		"internal": {
			connect.NewError(connect.CodeInternal, errors.New(file)), "internal: internal error",
			`"code":"internal","err":"internal: ` + file + `"}`,
		},
		"data loss": {
			connect.NewError(connect.CodeDataLoss, errors.New(file)), "data_loss: internal error",
			`"code":"data_loss","err":"data_loss: ` + file + `"}`,
		},
		"content in a sensitive value": {
			fmt.Errorf("upstream answered %v", sensitive.NewText(sink.Sentinel)), "unknown: internal error",
			`"code":"unknown","err":"upstream answered [redacted]"}`,
		},
		"a refusal": {
			connect.NewError(connect.CodeNotFound, errors.New("no such chat")), "not_found: no such chat",
			`"msg":"call refused"`,
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			log := sink.New(t)
			ts, client := endpoint.ServeState(logging.New(log), func(context.Context) (*apiv1.GetStateResponse, error) {
				return nil, tc.err
			})
			_, err := client.GetState(t.Context(), &apiv1.GetStateRequest{})
			ts.Close()
			if err == nil || err.Error() != tc.want {
				t.Fatalf("the client got %v, want %q", err, tc.want)
			}
			sink.Clean(t, log, tc.log)
		})
	}
}

// Not Modified is no failure: the 304 a GET asked for reaches the client with the handler's ETag, unlike an error
// the server caused, which Connect also gives CodeUnknown.
func TestNotModifiedReachesAGetAsA304(t *testing.T) {
	t.Parallel()
	log := sink.New(t)
	ts, get := endpoint.ServeState(logging.New(log), func(context.Context) (*apiv1.GetStateResponse, error) {
		return nil, connect.NewNotModifiedError(http.Header{"Etag": {`"7"`}})
	}, connect.WithHTTPGet())
	ctx, call := connect.NewClientContext(t.Context())
	_, err := get.GetState(ctx, &apiv1.GetStateRequest{})
	ts.Close()
	if !connect.IsNotModifiedError(err) || call.ResponseHeader().Get("Etag") != `"7"` {
		t.Fatalf("the GET got %v, ETag %q; want Not Modified with the handler's", err,
			call.ResponseHeader().Get("Etag"))
	}
	sink.Clean(t, log, `"msg":"call not modified","procedure":"`+apiv1connect.StateServiceGetStateProcedure+`"`)
}

// A plain route is not Connect's: net/http recovers its panic, and logging.WrapHTTPErrors keeps only the frames, so the
// value, the client's address and the URL never reach the log.
func TestAPanicInAPlainRouteIsLoggedWithoutItsValueOrURL(t *testing.T) {
	t.Parallel()
	log := sink.New(t)
	mux := api.NewMux(logging.New(log), endpoint.Open)
	mux.RouteWithoutBody("GET /boom/{secret}", http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		panic(sink.Sentinel + r.PathValue("secret"))
	}))
	ts := endpoint.Serve(mux, logging.New(log))
	res, err := ts.Client().Get(ts.URL + "/boom/" + sink.Sentinel + "?q=" + sink.Sentinel)
	if err == nil {
		t.Errorf("the panicking route answered %s, want the connection closed", res.Status)
		_ = res.Body.Close()
	}
	ts.Close()

	sink.Clean(t, log, `"msg":"`+logging.Panicked+`","frames":[`,
		`"telephone.computer/server/api_test.TestAPanicInAPlainRouteIsLoggedWithoutItsValueOrURL.func1 `+
			`telephone.computer/server/api/api_test.go:`)
	if out := log.String(); strings.Contains(out, "127.0.0.1") || strings.Contains(out, "0x") {
		t.Errorf("the log holds the client's address or argument words:\n%s", out)
	}
}

// A client that sends its body slowly holds the connection's goroutine for ReadTimeout at most, counted from the
// request's start: then the handler's read fails. A body whose last byte arrives in time is read whole.
func TestASlowBodyIsCutOffAtTheReadTimeout(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		type result struct {
			body string
			err  error
		}
		read := make(chan result)
		mux := api.NewMux(logging.New(io.Discard), endpoint.Open)
		mux.RouteWithBody("POST /upload", 1<<10, http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
			body, err := io.ReadAll(r.Body)
			read <- result{string(body), err}
		}))
		ts := endpoint.ServeInMemory(t, mux, logging.New(io.Discard))
		client := ts.Client()

		var clients sync.WaitGroup
		for _, tc := range []struct {
			pause time.Duration // between the body's halves
			want  string        // the body read, if it is read whole
		}{{api.ReadTimeout - time.Second, "halves"}, {api.ReadTimeout + time.Second, ""}} {
			body, send := io.Pipe()
			req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, ts.URL+"/upload", body)
			if err != nil {
				t.Fatal(err)
			}
			start := time.Now()
			clients.Go(func() { // a write to the pipe waits for the client's read, or fails once it has given up
				_, _ = io.WriteString(send, "hal")
				time.Sleep(tc.pause)
				_, _ = io.WriteString(send, "ves")
				_ = send.Close()
			})
			clients.Go(func() {
				if res, err := client.Do(req); err == nil {
					_ = res.Body.Close()
				}
			})
			got := <-read
			if tc.want != "" && (got.err != nil || got.body != tc.want) {
				t.Errorf("a body sent over %v read %q, %v; want %q", tc.pause, got.body, got.err, tc.want)
			}
			if tc.want == "" && (got.err == nil || time.Since(start) != api.ReadTimeout) {
				t.Errorf("a body sent over %v read %q, %v after %v; want it cut off at %v", tc.pause, got.body, got.err,
					time.Since(start), api.ReadTimeout)
			}
		}
		clients.Wait()
	})
}

// A route that reads no body hands its handler none, whatever the request sends, so no read there goes uncapped.
func TestARouteWithoutBodyReadsNothingOfASentBody(t *testing.T) {
	t.Parallel()
	read := make(chan []byte, 1)
	mux := api.NewMux(logging.New(io.Discard), endpoint.Open)
	mux.RouteWithoutBody("POST /", http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		read <- body
	}))
	ts := endpoint.Serve(mux, logging.New(io.Discard))
	defer ts.Close()
	res, err := ts.Client().Post(ts.URL, "text/plain", strings.NewReader("unread"))
	if err != nil {
		t.Fatal(err)
	}
	if err := res.Body.Close(); err != nil {
		t.Fatal(err)
	}
	if body := <-read; len(body) != 0 {
		t.Errorf("the handler read %d bytes of the body, want none", len(body))
	}
}

// A header block well over HeaderBytesMax is refused before any handler runs, where net/http's default lets a
// mebibyte through: a session gate hashes the whole Authorization header.
func TestAHeaderBlockOverTheLimitIsRefused(t *testing.T) {
	t.Parallel()
	reached := 0
	mux := api.NewMux(logging.New(io.Discard), endpoint.Open)
	mux.RouteWithoutBody("GET /", http.HandlerFunc(func(http.ResponseWriter, *http.Request) { reached++ }))
	ts := endpoint.Serve(mux, logging.New(io.Discard))
	defer ts.Close()
	for _, tc := range []struct {
		size   int
		status int
	}{{api.HeaderBytesMax, http.StatusOK}, {2 * api.HeaderBytesMax, http.StatusRequestHeaderFieldsTooLarge}} {
		req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, ts.URL, nil)
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Authorization", "Bearer "+strings.Repeat("a", tc.size))
		res, err := ts.Client().Do(req)
		if err != nil {
			t.Fatal(err)
		}
		if err := res.Body.Close(); err != nil {
			t.Fatal(err)
		}
		if res.StatusCode != tc.status {
			t.Errorf("an Authorization header of %d bytes answered %s, want %d", tc.size, res.Status, tc.status)
		}
	}
	if reached != 1 {
		t.Errorf("the handler ran %d times, want once: for the header within the limit", reached)
	}
}

// A call's own read limit, which its handler applies last, only ever narrows the limit every service shares: a call
// whose schema allows more than that is held to it by no option.
func TestNoCallReadsMoreThanEveryServiceShares(t *testing.T) {
	t.Parallel()
	bounded := 0
	for procedure, n := range apiv1server.BoundedCalls() {
		bounded++
		if n > api.RequestBytesMax {
			t.Errorf("%s reads %d bytes, over the %d every service shares", procedure, n, api.RequestBytesMax)
		}
	}
	if bounded == 0 {
		t.Error("no call has a read limit of its own, want the bounded ones to")
	}
}

// A plain route a request without a session reaches reads at most its body limit, refusing a larger body as the
// handler reads it, and is logged by its pattern, its status and its duration: never its path or query, which carry
// the sentinel here as a web push endpoint's carries its secret.
func TestAPlainRouteReadsItsLimitAndIsLoggedByItsPattern(t *testing.T) {
	t.Parallel()
	log := sink.New(t)
	mux := api.NewMux(logging.New(log), endpoint.Open)
	const limit = 16
	mux.RouteWithBody("POST /drop/{secret}", limit, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if _, err := io.Copy(io.Discard, r.Body); err != nil {
			w.WriteHeader(http.StatusRequestEntityTooLarge)
			return
		}
		w.WriteHeader(http.StatusCreated)
	}))
	ts := endpoint.Serve(mux, logging.New(log))
	for body, want := range map[string]int{
		strings.Repeat("a", limit): http.StatusCreated, strings.Repeat("a", limit+1): http.StatusRequestEntityTooLarge,
	} {
		res, err := ts.Client().Post(ts.URL+"/drop/"+sink.Sentinel+"?q="+sink.Sentinel, "text/plain",
			strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		if err := res.Body.Close(); err != nil || res.StatusCode != want {
			t.Errorf("a body of %d bytes answered %s, %v; want %d", len(body), res.Status, err, want)
		}
	}
	ts.Close()
	sink.Clean(t, log, `"msg":"route","route":"POST /drop/{secret}","status":201,"ms":`,
		`"msg":"route","route":"POST /drop/{secret}","status":413,"ms":`)
}

func TestHealthzServesTheMarkerFromTheVolume(t *testing.T) {
	t.Parallel()
	boot := time.Date(2026, 11, 4, 9, 0, 0, 0, time.UTC)
	var out strings.Builder
	marker := []byte("volume ABC created 2026-11-03T12:24:22Z\n")
	var markerErr error
	mux := api.NewMux(logging.New(&out), endpoint.Open)
	replicated := "replicated control.db through never\n"
	mux.RouteWithoutBody("GET /healthz", api.ServeHealthz(func() ([]byte, error) { return marker, markerErr }, boot,
		func() string { return replicated }, logging.New(&out)))

	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if want := string(marker) + "booted 2026-11-04T09:00:00Z\n" + replicated; rec.Code != http.StatusOK ||
		rec.Body.String() != want {
		t.Fatalf("healthz answered %d %q, want 200 %q", rec.Code, rec.Body.String(), want)
	}
	markerErr = errors.New("open /data/volume-marker: no such file or directory")
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if rec.Code != http.StatusServiceUnavailable || !strings.Contains(out.String(), "healthz cannot read") {
		t.Fatalf("healthz answered %d without its volume, want 503 and a log line:\n%s", rec.Code, out.String())
	}

	markerErr = nil
	mux.ServeHTTP(gone{httptest.NewRecorder()}, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if !strings.Contains(out.String(),
		sink.FormatLine(slog.LevelInfo, "healthz client went away")+`,"err":"connection reset"`) {
		t.Errorf("a client gone before the answer is not logged at the handler's level:\n%s", out.String())
	}
}

// gone is a response writer whose client has gone away: every write fails.
type gone struct{ http.ResponseWriter }

func (gone) Write([]byte) (int, error) { return 0, errors.New("connection reset") }
