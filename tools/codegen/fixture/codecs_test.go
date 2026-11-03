package fixture

import (
	"context"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"

	"telephone.computer/shared/logtest"
	"telephone.computer/tools/codegen/fixture/gen/fixture/v1/fixturev1connect"
	"telephone.computer/tools/codegen/fixture/gen/fixture/v1/fixturev1server"
)

// quotingJSON is a caller's own JSON codec, as Connect's is: its errors are protojson's, which quote the request.
type quotingJSON struct{}

func (quotingJSON) Name() string                    { return "json" }
func (quotingJSON) Marshal(m any) ([]byte, error)   { return protojson.Marshal(m.(proto.Message)) }
func (quotingJSON) Unmarshal(b []byte, m any) error { return protojson.Unmarshal(b, m.(proto.Message)) }

// served is a running handler, its ErrorLog, and how many calls reached its interceptors.
type served struct {
	*httptest.Server
	errorLog    *logtest.Writer
	intercepted atomic.Int32
}

// serve runs a handler with opts, then an interceptor that counts the calls reaching it, over TLS.
func serve(t *testing.T, handler func(...connect.HandlerOption) (string, http.Handler),
	opts ...connect.HandlerOption) *served {
	t.Helper()
	s := &served{errorLog: &logtest.Writer{}}
	count := connect.UnaryInterceptorFunc(func(next connect.UnaryFunc) connect.UnaryFunc {
		return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
			s.intercepted.Add(1)
			return next(ctx, req)
		}
	})
	mux := http.NewServeMux()
	mux.Handle(handler(append(opts, connect.WithInterceptors(count))...))
	s.Server = httptest.NewUnstartedServer(mux)
	s.Config.ErrorLog = log.New(s.errorLog, "", 0)
	s.StartTLS()
	t.Cleanup(s.Close)
	return s
}

// handshakeError is the line the server writes to its ErrorLog when a client speaks plain HTTP to it: the generated
// handler writes none, so this one proves the ErrorLog is the server's.
const handshakeError = "http: TLS handshake error"

// misdial speaks plain HTTP to the server, which answers 400 and writes handshakeError.
func misdial(t *testing.T, srv *served) {
	t.Helper()
	res, err := srv.Client().Get("http://" + srv.Listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	if err := res.Body.Close(); err != nil {
		t.Error(err)
	}
}

func generated(opts ...connect.HandlerOption) (string, http.Handler) {
	return fixturev1server.NewEchoServiceHandler(echo{}, opts...)
}

// post sends body as contentType to Echo and returns everything the response holds: status, headers and body.
func post(t *testing.T, srv *served, contentType, body string) (int, string) {
	t.Helper()
	res, err := srv.Client().Post(srv.URL+fixturev1connect.EchoServiceEchoProcedure, contentType, strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if err := res.Body.Close(); err != nil {
			t.Error(err)
		}
	}()
	b, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatal(err)
	}
	var headers strings.Builder
	if err := res.Header.Write(&headers); err != nil {
		t.Fatal(err)
	}
	return res.StatusCode, res.Status + "\n" + headers.String() + "\n" + string(b)
}

// A request that does not decode fails with one fixed error, whatever the codec, and the sentinel it carries reaches
// neither the response nor the ErrorLog. The codec is the only gate: decoding fails before any interceptor runs, and a
// caller's own JSON codec, passed as an option, does not replace the generated one. Connect's own codecs, served
// without the generated handler, quote the sentinel from JSON.
func TestARequestThatDoesNotDecodeFailsWithoutQuotingIt(t *testing.T) {
	t.Parallel()
	connects := func(opts ...connect.HandlerOption) (string, http.Handler) {
		return fixturev1connect.NewEchoServiceHandler(fixturev1connect.UnimplementedEchoServiceHandler{}, opts...)
	}
	const fixed = `{"code":"invalid_argument","message":"unmarshal message: the request does not decode"}`
	for name, tc := range map[string]struct {
		contentType, body string
		connectQuotes     bool
	}{
		"a bare word in JSON":      {"application/json", `{"text": ` + logtest.Sentinel + `}`, true},
		"a string for a number":    {"application/json; charset=utf-8", `{"limit": "` + logtest.Sentinel + `"}`, true},
		"bytes that are no base64": {"application/json", `{"media": "` + logtest.Sentinel + `!"}`, true},
		"protobuf that ends early": {"application/proto", "\x0a\x7f" + logtest.Sentinel, false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			srv := serve(t, generated, connect.WithCodec(quotingJSON{}))
			status, got := post(t, srv, tc.contentType, tc.body)
			if status != http.StatusBadRequest || !strings.HasSuffix(got, "\n"+fixed) {
				t.Errorf("got %d\n%s\nwant %d with the body %s", status, got, http.StatusBadRequest, fixed)
			}
			if form, holds := logtest.Holds(got); holds {
				t.Errorf("the response holds the sentinel, %s:\n%s", form, got)
			}
			misdial(t, srv)
			srv.Close() // returns once every request has, so nothing writes to the ErrorLog after Clean
			logtest.Clean(t, srv.errorLog, handshakeError)
			if n := srv.intercepted.Load(); n != 0 {
				t.Errorf("%d calls reached the interceptors, want none", n)
			}
			_, quoted := post(t, serve(t, connects), tc.contentType, tc.body)
			if _, holds := logtest.Holds(quoted); holds != tc.connectQuotes {
				t.Errorf("Connect's own codecs quote the sentinel: %t, want %t:\n%s", !tc.connectQuotes,
					tc.connectQuotes, quoted)
			}
		})
	}
}

// JSON decodes as Connect's own codec decodes it, with or without a charset, even with a caller's own JSON codec
// passed: a field the schema lacks is dropped, where the caller's codec would refuse it. Each call reaches the
// interceptors.
func TestJSONDecodesAsConnectsOwnCodecDoes(t *testing.T) {
	t.Parallel()
	srv := serve(t, generated, connect.WithCodec(quotingJSON{}))
	contentTypes := []string{"application/json", "application/json; charset=utf-8"}
	for _, contentType := range contentTypes {
		status, got := post(t, srv, contentType, `{"limit": 7, "notAField": 1}`)
		if status != http.StatusOK || !strings.Contains(got, "Limit:7") {
			t.Errorf("%s: got %d\n%s\nwant 200 with Limit:7", contentType, status, got)
		}
	}
	if n := srv.intercepted.Load(); n != int32(len(contentTypes)) {
		t.Errorf("%d calls reached the interceptors, want %d", n, len(contentTypes))
	}
}
