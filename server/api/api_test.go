package api_test

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"buf.build/gen/go/bufbuild/protovalidate-testing/protocolbuffers/go/buf/validate/conformance/cases"
	"connectrpc.com/connect"

	"telephone.computer/server/api"
	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/logging"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/logtest"
	"telephone.computer/shared/sensitive"
	"telephone.computer/shared/window"
)

// state serves api.v1.StateService through its generated handler: GetState calls the function.
type state func(context.Context) (*apiv1.GetStateResponse, error)

func (s state) GetState(ctx context.Context, _ apiv1server.GetStateRequest) (*apiv1.GetStateResponse, error) {
	return s(ctx)
}

// serveState starts the server NewServer configures over a mux serving getState as StateService, and returns a client
// for it. The test closes the server before reading the log it wrote.
func serveState(out io.Writer, getState state) (*httptest.Server, apiv1connect.StateServiceClient) {
	mux := api.NewMux(logging.New(out))
	api.Mount(mux, apiv1server.NewStateServiceHandler, apiv1server.StateServer(getState))
	ts := serve(mux, out)
	return ts, apiv1connect.NewStateServiceClient(ts.Client(), ts.URL)
}

// serve starts the server NewServer configures over mux; the test closes it before reading the log it wrote.
func serve(mux *api.Mux, out io.Writer) *httptest.Server {
	ts := httptest.NewUnstartedServer(nil)
	ts.Config = api.NewServer(mux, logging.New(out))
	ts.Start()
	return ts
}

// A request that breaks the schema's rules is refused before its handler, and neither the refusal nor the log quotes
// it. api.v1 has no rule yet, so protovalidate's conformance message (val at most 5 characters) stands in, passed to
// the interceptors directly; the first api.v1 rule brings the same proof through a generated handler. The calls are
// synchronous, so the bubble fails at once if the log never gets its line.
func TestABadRequestIsRefusedAtTheInterceptor(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := logtest.New(t)
		refused := api.Admit(logging.New(log), func(context.Context, connect.AnyRequest) (connect.AnyResponse, error) {
			t.Error("a request that breaks its rules reached the handler")
			return nil, nil
		})
		_, err := refused(t.Context(), connect.NewRequest(&cases.StringMaxLen{Val: logtest.Sentinel}))
		if connect.CodeOf(err) != connect.CodeInvalidArgument || !strings.Contains(err.Error(), "at most 5 characters") {
			t.Fatalf("the bad request answered %v, want InvalidArgument naming the bound", err)
		}
		if form, holds := logtest.Holds(err.Error()); holds {
			t.Errorf("the refusal quotes the request, %s: %v", form, err)
		}
		logtest.Clean(t, log, `"msg":"call refused"`, `"code":"invalid_argument"}`)

		reached := 0
		admitted := api.Admit(logging.New(log), func(context.Context, connect.AnyRequest) (connect.AnyResponse, error) {
			reached++
			return connect.NewResponse(&cases.StringMaxLen{}), nil
		})
		if _, err := admitted(t.Context(), connect.NewRequest(&cases.StringMaxLen{Val: "short"})); err != nil || reached != 1 {
			t.Fatalf("a good request answered %v and reached the handler %d times, want once", err, reached)
		}
	})
}

func TestAPanicInACallIsLoggedWithoutItsValue(t *testing.T) {
	t.Parallel()
	log := logtest.New(t)
	ts, client := serveState(log, func(context.Context) (*apiv1.GetStateResponse, error) {
		panic(errors.New(logtest.Sentinel))
	})
	_, err := client.GetState(t.Context(), &apiv1.GetStateRequest{})
	ts.Close()

	if connect.CodeOf(err) != connect.CodeInternal || err.Error() != "internal: internal error" {
		t.Fatalf("the call answered %v, want Internal with a fixed message", err)
	}
	procedure := `"procedure":"` + apiv1connect.StateServiceGetStateProcedure + `"`
	logtest.Clean(t, log,
		`"msg":"panic",`+procedure+`,"panic":"*errors.errorString","frames":[`,
		// tests build without -trimpath, so the file's path is absolute here
		`"telephone.computer/server/api_test.TestAPanicInACallIsLoggedWithoutItsValue.func1 /`,
		`/server/api/api_test.go:`,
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
			ts, client := serveState(log, func(context.Context) (*apiv1.GetStateResponse, error) {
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

// A plain route is not Connect's: net/http recovers its panic, and logging.HTTPErrors keeps only the frames, so the
// value, the client's address and the URL never reach the log.
func TestAPanicInAPlainRouteIsLoggedWithoutItsValueOrURL(t *testing.T) {
	t.Parallel()
	log := logtest.New(t)
	mux := api.NewMux(logging.New(log))
	mux.Handle("GET /boom/{secret}", http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		panic(logtest.Sentinel + r.PathValue("secret"))
	}))
	ts := serve(mux, log)
	res, err := ts.Client().Get(ts.URL + "/boom/" + logtest.Sentinel + "?q=" + logtest.Sentinel)
	if err == nil {
		t.Errorf("the panicking route answered %s, want the connection closed", res.Status)
		_ = res.Body.Close()
	}
	ts.Close()

	logtest.Clean(t, log, `"msg":"panic","frames":[`,
		`"telephone.computer/server/api_test.TestAPanicInAPlainRouteIsLoggedWithoutItsValueOrURL.func1 /`,
		`/server/api/api_test.go:`)
	if out := log.String(); strings.Contains(out, "127.0.0.1") || strings.Contains(out, "0x") {
		t.Errorf("the log holds the client's address or argument words:\n%s", out)
	}
}

// JSON carries a window's media base64-encoded, a third larger than the bytes. A JSON body holding a full window's
// media, padded to the read limit, reaches the handler; one byte more is refused before the handler runs.
func TestAFullWindowFitsAsJSONAndOneByteMoreIsRefused(t *testing.T) {
	t.Parallel()
	reached := 0
	ts, _ := serveState(io.Discard, func(context.Context) (*apiv1.GetStateResponse, error) {
		reached++
		return &apiv1.GetStateResponse{}, nil
	})
	defer ts.Close()
	media := base64.StdEncoding.EncodeToString(make([]byte, window.MediaBytesMax))
	frame := `{"media":"` + media + `","text":""}` // fields GetState lacks, which JSON decoding drops
	if len(frame) > api.RequestBytesMax {
		t.Fatalf("a window's media as JSON is %d bytes, over the read limit of %d", len(frame), api.RequestBytesMax)
	}
	for _, tc := range []struct {
		size   int
		status int
	}{{api.RequestBytesMax, http.StatusOK}, {api.RequestBytesMax + 1, http.StatusTooManyRequests}} {
		body := frame[:len(frame)-2] + strings.Repeat("a", tc.size-len(frame)) + `"}`
		res, err := ts.Client().Post(ts.URL+apiv1connect.StateServiceGetStateProcedure, "application/json",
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

func TestHealthzServesTheMarkerFromTheVolume(t *testing.T) {
	t.Parallel()
	boot := time.Date(2026, 11, 4, 9, 0, 0, 0, time.UTC)
	var out strings.Builder
	marker := []byte("volume ABC created 2026-11-03T12:24:22Z\n")
	var markerErr error
	mux := api.NewMux(logging.New(&out))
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
