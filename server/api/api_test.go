package api_test

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/encoding/protojson"

	"telephone.computer/server/api"
	"telephone.computer/server/api/apitest"
	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/logging"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/logtest"
	"telephone.computer/shared/sensitive"
	"telephone.computer/shared/window"
)

// signIn serves api.v1.AuthService through its generated handler: SignIn calls the function, and SignOut succeeds.
type signIn func(context.Context, apiv1server.SignInRequest) (*apiv1.SignInResponse, error)

func (s signIn) SignIn(ctx context.Context, req apiv1server.SignInRequest) (*apiv1.SignInResponse, error) {
	return s(ctx, req)
}

func (signIn) SignOut(context.Context, apiv1server.SignOutRequest) (*apiv1.SignOutResponse, error) {
	return &apiv1.SignOutResponse{}, nil
}

// A request that breaks the schema's rules is refused before its handler, through the generated handler, and neither
// the refusal nor the log quotes it: SignIn's nonce is too short, and its token holds the sentinel.
func TestABadRequestIsRefusedAtTheInterceptor(t *testing.T) {
	t.Parallel()
	log := logtest.New(t)
	reached := 0
	mux := api.NewMux(logging.New(log), apitest.Open)
	api.Mount(mux, apiv1server.NewAuthServiceHandler, apiv1server.AuthServer(signIn(func(context.Context,
		apiv1server.SignInRequest,
	) (*apiv1.SignInResponse, error) {
		reached++
		return &apiv1.SignInResponse{}, nil
	})))
	ts := apitest.Serve(mux, logging.New(log))
	client := apiv1connect.NewAuthServiceClient(ts.Client(), ts.URL)
	request := func(nonce string) *apiv1.SignInRequest {
		return &apiv1.SignInRequest{Provider: apiv1.Provider_PROVIDER_GOOGLE, IdToken: logtest.Sentinel, Nonce: nonce,
			Device: &apiv1.DeviceDescription{Platform: apiv1.Platform_PLATFORM_IOS, Model: "iPhone18,1"}}
	}
	_, refused := client.SignIn(t.Context(), request("short"))
	_, admitted := client.SignIn(t.Context(), request(rand.Text()))
	ts.Close()

	if connect.CodeOf(refused) != connect.CodeInvalidArgument || !strings.Contains(refused.Error(), "nonce: ") {
		t.Fatalf("the bad request answered %v, want InvalidArgument naming the nonce", refused)
	}
	if form, holds := logtest.Holds(refused.Error()); holds {
		t.Errorf("the refusal quotes the request, %s: %v", form, refused)
	}
	if admitted != nil || reached != 1 {
		t.Fatalf("a good request answered %v, and requests reached the handler %d times; want once", admitted, reached)
	}
	logtest.Clean(t, log, `"msg":"call refused","procedure":"`+apiv1connect.AuthServiceSignInProcedure+`"`,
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
		"a stale session": {"Bearer " + logtest.Sentinel, http.StatusUnauthorized, `"code":"unauthenticated"`, `"code":"unauthenticated"}`},
		"the gate fails": {"Bearer broken", http.StatusInternalServerError, `"message":"internal error"`,
			`"msg":"call failed","procedure":"` + apiv1connect.StateServiceGetStateProcedure + `"`},
		"a live session": {"Bearer good", http.StatusOK, `"stateVersion":"7"`, `"msg":"call","procedure":"`},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			log := logtest.New(t)
			mux := api.NewMux(logging.New(log), gate)
			api.Mount(mux, apiv1server.NewStateServiceHandler, apiv1server.StateServer(apitest.State(func(ctx context.Context) (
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
			logtest.Clean(t, log, tc.log)
			if tc.status == http.StatusInternalServerError && !strings.Contains(log.String(), "database is locked") {
				t.Errorf("the log lost the gate's error:\n%s", log)
			}
		})
	}
}

func TestAPanicInACallIsLoggedWithoutItsValue(t *testing.T) {
	t.Parallel()
	log := logtest.New(t)
	ts, client := apitest.ServeState(logging.New(log), func(context.Context) (*apiv1.GetStateResponse, error) {
		panic(errors.New(logtest.Sentinel))
	})
	_, err := client.GetState(t.Context(), &apiv1.GetStateRequest{})
	ts.Close()

	if connect.CodeOf(err) != connect.CodeInternal || err.Error() != "internal: internal error" {
		t.Fatalf("the call answered %v, want Internal with a fixed message", err)
	}
	procedure := `"procedure":"` + apiv1connect.StateServiceGetStateProcedure + `"`
	logtest.Clean(t, log,
		`"msg":"`+logging.Panicked+`",`+procedure+`,"panic":"*errors.errorString","frames":[`,
		// tests build without -trimpath, and a frame's file is still its import path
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
			fmt.Errorf("upstream answered %v", sensitive.NewText(logtest.Sentinel)), "unknown: internal error",
			`"code":"unknown","err":"upstream answered [redacted]"}`,
		},
		"a refusal": {
			connect.NewError(connect.CodeNotFound, errors.New("no such chat")), "not_found: no such chat",
			`"msg":"call refused"`,
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			log := logtest.New(t)
			ts, client := apitest.ServeState(logging.New(log), func(context.Context) (*apiv1.GetStateResponse, error) {
				return nil, tc.err
			})
			_, err := client.GetState(t.Context(), &apiv1.GetStateRequest{})
			ts.Close()
			if err == nil || err.Error() != tc.want {
				t.Fatalf("the client got %v, want %q", err, tc.want)
			}
			logtest.Clean(t, log, tc.log)
		})
	}
}

// Not Modified is no failure: the 304 a GET asked for reaches the client with the handler's ETag, unlike an error the
// server caused, which Connect also gives CodeUnknown.
func TestNotModifiedReachesAGetAsA304(t *testing.T) {
	t.Parallel()
	log := logtest.New(t)
	ts, get := apitest.ServeState(logging.New(log), func(context.Context) (*apiv1.GetStateResponse, error) {
		return nil, connect.NewNotModifiedError(http.Header{"Etag": {`"7"`}})
	}, connect.WithHTTPGet())
	ctx, call := connect.NewClientContext(t.Context())
	_, err := get.GetState(ctx, &apiv1.GetStateRequest{})
	ts.Close()
	if !connect.IsNotModifiedError(err) || call.ResponseHeader().Get("Etag") != `"7"` {
		t.Fatalf("the GET got %v, ETag %q; want Not Modified with the handler's", err,
			call.ResponseHeader().Get("Etag"))
	}
	logtest.Clean(t, log, `"msg":"call not modified","procedure":"`+apiv1connect.StateServiceGetStateProcedure+`"`)
}

// A plain route is not Connect's: net/http recovers its panic, and logging.HTTPErrors keeps only the frames, so the
// value, the client's address and the URL never reach the log.
func TestAPanicInAPlainRouteIsLoggedWithoutItsValueOrURL(t *testing.T) {
	t.Parallel()
	log := logtest.New(t)
	mux := api.NewMux(logging.New(log), apitest.Open)
	mux.Handle("GET /boom/{secret}", http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		panic(logtest.Sentinel + r.PathValue("secret"))
	}))
	ts := apitest.Serve(mux, logging.New(log))
	res, err := ts.Client().Get(ts.URL + "/boom/" + logtest.Sentinel + "?q=" + logtest.Sentinel)
	if err == nil {
		t.Errorf("the panicking route answered %s, want the connection closed", res.Status)
		_ = res.Body.Close()
	}
	ts.Close()

	logtest.Clean(t, log, `"msg":"`+logging.Panicked+`","frames":[`,
		`"telephone.computer/server/api_test.TestAPanicInAPlainRouteIsLoggedWithoutItsValueOrURL.func1 `+
			`telephone.computer/server/api/api_test.go:`)
	if out := log.String(); strings.Contains(out, "127.0.0.1") || strings.Contains(out, "0x") {
		t.Errorf("the log holds the client's address or argument words:\n%s", out)
	}
}

// revoke serves api.v1.DeviceService, whose Revoke calls the function. Revoke's request bounds no length (its device
// id's uuid format is no bound tools/codegen counts), so the call has no read limit of its own and reads what every
// service shares. The other calls answer empty.
type revoke func(context.Context) (*apiv1.DeviceServiceRevokeResponse, error)

func (r revoke) Revoke(ctx context.Context, _ apiv1server.DeviceServiceRevokeRequest) (*apiv1.DeviceServiceRevokeResponse,
	error,
) {
	return r(ctx)
}

func (revoke) List(context.Context, apiv1server.DeviceServiceListRequest) (*apiv1.DeviceServiceListResponse, error) {
	return &apiv1.DeviceServiceListResponse{}, nil
}

func (revoke) SetPushRegistration(context.Context, apiv1server.SetPushRegistrationRequest) (
	*apiv1.SetPushRegistrationResponse, error,
) {
	return &apiv1.SetPushRegistrationResponse{}, nil
}

func (revoke) ReportSetup(context.Context, apiv1server.ReportSetupRequest) (*apiv1.ReportSetupResponse, error) {
	return &apiv1.ReportSetupResponse{}, nil
}

// JSON carries a window's media base64-encoded, a third larger than the bytes. A JSON body holding a full window's
// media, padded to the limit every service shares, reaches the handler of a call with no limit of its own; one byte
// more is refused before the handler runs.
func TestAFullWindowFitsAsJSONAndOneByteMoreIsRefused(t *testing.T) {
	t.Parallel()
	if n, ok := apiv1server.ReadBytesMax(apiv1connect.DeviceServiceRevokeProcedure); ok {
		t.Fatalf("Revoke has a read limit of its own, %d: serve this test through a call that has none", n)
	}
	reached := 0
	mux := api.NewMux(logging.New(io.Discard), apitest.Open)
	api.Mount(mux, apiv1server.NewDeviceServiceHandler, apiv1server.DeviceServer(revoke(func(context.Context) (
		*apiv1.DeviceServiceRevokeResponse, error,
	) {
		reached++
		return &apiv1.DeviceServiceRevokeResponse{}, nil
	})))
	ts := apitest.Serve(mux, logging.New(io.Discard))
	defer ts.Close()
	known, err := protojson.Marshal(&apiv1.DeviceServiceRevokeRequest{
		DeviceId: "00000000-0000-4000-8000-000000000001", // a device id its rules pass
	})
	if err != nil {
		t.Fatal(err)
	}
	media := base64.StdEncoding.EncodeToString(make([]byte, window.MediaBytesMax))
	// Beside it, fields Revoke lacks, which JSON decoding drops.
	frame := string(known[:len(known)-1]) + `,"media":"` + media + `","text":""}`
	if len(frame) > api.RequestBytesMax {
		t.Fatalf("a window's media as JSON is %d bytes, over the read limit of %d", len(frame), api.RequestBytesMax)
	}
	for _, tc := range []struct {
		size   int
		status int
	}{{api.RequestBytesMax, http.StatusOK}, {api.RequestBytesMax + 1, http.StatusTooManyRequests}} {
		body := frame[:len(frame)-2] + strings.Repeat("a", tc.size-len(frame)) + `"}`
		res, err := ts.Client().Post(ts.URL+apiv1connect.DeviceServiceRevokeProcedure, "application/json",
			strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		if err := res.Body.Close(); err != nil {
			t.Fatal(err)
		}
		if res.StatusCode != tc.status {
			t.Errorf("a %d-byte body answered %s, want %d", len(body), res.Status, tc.status)
		}
	}
	if reached != 1 {
		t.Errorf("the handler ran %d times, want once: for the body at the limit", reached)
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
		mux := api.NewMux(logging.New(io.Discard), apitest.Open)
		mux.Handle("POST /upload", http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
			body, err := io.ReadAll(r.Body)
			read <- result{string(body), err}
		}))
		ts := httptest.NewTestServer(t, nil) // its in-memory network, on the bubble's clock; closed at the test's end
		ts.Config = api.NewServer(mux, logging.New(io.Discard))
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

// A header block well over HeaderBytesMax is refused before any handler runs, where net/http's default lets a
// mebibyte through: a session gate hashes the whole Authorization header.
func TestAHeaderBlockOverTheLimitIsRefused(t *testing.T) {
	t.Parallel()
	reached := 0
	mux := api.NewMux(logging.New(io.Discard), apitest.Open)
	mux.Handle("GET /", http.HandlerFunc(func(http.ResponseWriter, *http.Request) { reached++ }))
	ts := apitest.Serve(mux, logging.New(io.Discard))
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

func TestHealthzServesTheMarkerFromTheVolume(t *testing.T) {
	t.Parallel()
	boot := time.Date(2026, 11, 4, 9, 0, 0, 0, time.UTC)
	var out strings.Builder
	marker := []byte("volume ABC created 2026-11-03T12:24:22Z\n")
	var markerErr error
	mux := api.NewMux(logging.New(&out), apitest.Open)
	replicated := "replicated control.db through never\n"
	mux.Handle("GET /healthz", api.Healthz(func() ([]byte, error) { return marker, markerErr }, boot,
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
	if !strings.Contains(out.String(), `"level":"INFO","msg":"healthz client went away","err":"connection reset"`) {
		t.Errorf("a client gone before the answer is not logged at the handler's level:\n%s", out.String())
	}
}

// gone is a response writer whose client has gone away: every write fails.
type gone struct{ http.ResponseWriter }

func (gone) Write([]byte) (int, error) { return 0, errors.New("connection reset") }
