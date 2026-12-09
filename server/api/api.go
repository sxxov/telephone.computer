// Package api is the server's HTTP surface (RFC §7.9): the Connect services, each mounted through its generated server
// package with the options every service shares, and the plain routes. Every call passes, outermost first:
//   - the gate, which admits the call from its headers alone, before Connect reads its body: Connect reads up to
//     its service's read limit of body before any interceptor runs, so a call without a live session costs only its
//     headers.
//     A refusal is logged and answered as the call log does, since the call never reaches it;
//   - the call log, which reads only the call's metadata (its procedure, outcome and duration), never the message,
//     the URL or the query, and answers an error the server caused with its code and a fixed message;
//   - panic recovery, which logs the procedure, the value's type and the frames without their arguments, never the
//     value, and answers Internal with a fixed message;
//   - protovalidate, the one place the schema's rules run (RFC §8.3), which refuses a bad request with
//     InvalidArgument before its handler sees it. A CONTENT field's rules bound only its size (tools/cmd/sensitivity),
//     so a refusal never quotes content.
//
// A plain route that panics is recovered by net/http, whose message logging.WrapHTTPErrors reduces to the frames.
package api

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"reflect"
	"time"

	"connectrpc.com/connect"
	"connectrpc.com/validate"

	"telephone.computer/shared/logging"
	"telephone.computer/shared/window"
)

// RequestBytesMax bounds one request body: a window's media (window.MediaBytesMax), which the server holds only in
// memory, as JSON carries it, base64-encoded and so a third larger, and a mebibyte for its text, participants and
// framing. Connect has one read limit for every codec, so a binary protobuf body, whose media is not encoded, gets
// about 5 MiB more room than it needs; once decoded, the schema's size rules bound each field exactly. Connect drains
// and discards the rest of an over-limit body: memory is bounded, bandwidth is not. The restore drill probes that Fly's
// proxy passes it.
var RequestBytesMax = base64.StdEncoding.EncodedLen(window.MediaBytesMax) + 1<<20

// uploadBitsMin is the slowest upload, in bits a second, over which a client still sends the largest body within
// ReadTimeout.
const uploadBitsMin = 1_500_000

// ReadTimeout bounds reading a whole request, its body included, so a client that sends slowly holds a connection's
// goroutine and buffer for no longer: the largest body, RequestBytesMax, arrives within it at uploadBitsMin. A handler
// that runs longer is not cut off, since net/http clears the deadline once the body is read.
var ReadTimeout = time.Duration(RequestBytesMax) * 8 * time.Second / uploadBitsMin

// HeaderBytesMax bounds a request's header block. The session gate hashes the whole Authorization header, and net/http
// reads up to this plus 4 KiB before it refuses the request with 431.
const HeaderBytesMax = 16 << 10

// ReadHeaderTimeout bounds reading a request's header block, so a client that sends its headers slowly holds a
// connection's goroutine for no longer. The largest block, HeaderBytesMax, arrives in about a tenth of a second at
// uploadBitsMin; the rest is room for a slow network.
const ReadHeaderTimeout = 5 * time.Second

// errInternal is all a call answers that panicked or failed on the server's side.
var errInternal = errors.New("internal error")

// RefuseUnserved gives each unserved call its own Connect error because its metadata is mutable.
func RefuseUnserved() error {
	return connect.NewError(connect.CodeUnimplemented, errors.ErrUnsupported)
}

// Mux routes every request: the Connect services and the plain routes.
type Mux struct {
	mux    *http.ServeMux
	opts   []connect.HandlerOption
	logger *slog.Logger
}

// NewMux returns a Mux with no routes, whose services admit each call through gate, such as session.Gate,
// and log through logger. The context gate returns is the one the call runs in.
func NewMux(logger *slog.Logger, gate connect.RequestGateFunc) *Mux {
	return &Mux{mux: http.NewServeMux(), logger: logger, opts: []connect.HandlerOption{
		connect.WithRequestGate(wrapGate(logger, gate)),
		connect.WithInterceptors(logCalls(logger)),
		connect.WithRecover(logPanic(logger)),
		connect.WithInterceptors(validate.NewInterceptor()),
		connect.WithReadMaxBytes(RequestBytesMax),
	}}
}

// Mount serves a Connect service with the options every service shares, and no others: Connect's options are
// last-wins, so one of a service's own could replace the gate or lift the read limit, which 0 makes unlimited, and a
// call's own limit is its schema's. newHandler is the constructor in the service's generated server package, such as
// apiv1server.NewStateServiceHandler, which installs the codecs whose decode errors quote nothing and, for each call
// whose schema bounds its request, that schema's read limit (apiv1server.ReadBytesMax), which no option replaces; srv
// implements the service.
func Mount[S any](m *Mux, newHandler func(S, ...connect.HandlerOption) (string, http.Handler), srv S) {
	m.mux.Handle(newHandler(srv, m.opts...))
}

// RouteWithoutBody serves a plain route that reads no body, such as GET /healthz. h is handed an empty body whatever
// the request sends, since only RouteWithBody caps what a handler reads.
func (m *Mux) RouteWithoutBody(pattern string, h http.Handler) {
	m.mux.Handle(pattern, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r.Body = http.NoBody
		h.ServeHTTP(w, r)
	}))
}

// RouteWithBody serves a plain route that a request without a session reaches with a body, such as a chat app's web
// push or a store's webhook: h reads at most bodyBytesMax bytes of it, and each request is logged by pattern, never by
// its URL, whose path may carry a secret, as a web push endpoint's does. pattern is the code's own constant, which h's
// PathValue reads from.
func (m *Mux) RouteWithBody(pattern logging.Name, bodyBytesMax int64, h http.Handler) {
	m.mux.Handle(string(pattern), http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		r.Body = http.MaxBytesReader(w, r.Body, bodyBytesMax)
		answered := &statusRecorder{ResponseWriter: w, code: http.StatusOK}
		h.ServeHTTP(answered, r)
		m.logger.InfoContext(r.Context(), "route", logging.Attr.LogRoute(pattern),
			logging.Attr.LogStatus(answered.code), logging.Attr.LogElapsed(time.Since(start)))
	}))
}

type statusRecorder struct {
	http.ResponseWriter
	code int
}

func (s *statusRecorder) WriteHeader(code int) {
	s.code = code
	s.ResponseWriter.WriteHeader(code)
}

func (m *Mux) ServeHTTP(w http.ResponseWriter, r *http.Request) { m.mux.ServeHTTP(w, r) }

// NewServer returns the HTTP server for handler, which reads a request's headers within ReadHeaderTimeout and the
// whole request within ReadTimeout, and refuses a header block over HeaderBytesMax. net/http's own messages, a
// recovered panic among them, go through logging.WrapHTTPErrors.
func NewServer(handler http.Handler, logger *slog.Logger) *http.Server {
	return &http.Server{
		Handler:           handler,
		ReadHeaderTimeout: ReadHeaderTimeout,
		ReadTimeout:       ReadTimeout,
		MaxHeaderBytes:    HeaderBytesMax,
		ErrorLog:          slog.NewLogLogger(logging.WrapHTTPErrors(logger), slog.LevelError),
	}
}

// logCalls logs each call's procedure, outcome and duration. An error the server caused (Internal, Unknown, DataLoss;
// Connect gives a handler's plain error Unknown) is logged whole, and the client gets only its code and errInternal:
// its text may be SQL or a tenant file's path. An upstream body, which may echo input, is a sensitive value inside it
// (RFC §7.4), so the log shows it as [redacted]. A refusal is logged by its code alone, since its message describes
// the request, and reaches the client as the handler wrote it. connect.NewNotModifiedError, which Connect gives
// CodeUnknown, is no failure: it reaches the client as the 304 a GET asked for.
func logCalls(logger *slog.Logger) connect.UnaryInterceptorFunc {
	return func(next connect.UnaryFunc) connect.UnaryFunc {
		return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
			start := time.Now()
			res, err := next(ctx, req)
			if err := logOutcome(ctx, logger, req.Spec(), start, err); err != nil {
				return nil, err
			}
			return res, nil
		}
	}
}

// wrapGate runs gate before a call's body is read. A call it refuses reaches no interceptor, so its refusal is logged
// here, as the call log would log it.
func wrapGate(logger *slog.Logger, gate connect.RequestGateFunc) connect.RequestGateFunc {
	return func(ctx context.Context, spec connect.Spec, peer connect.Peer, header http.Header) (context.Context, error) {
		start := time.Now()
		admitted, err := gate(ctx, spec, peer, header)
		if err != nil {
			return nil, logOutcome(ctx, logger, spec, start, err)
		}
		return admitted, nil
	}
}

// logOutcome logs a call's outcome and returns the error its client gets, nil when it succeeded.
func logOutcome(ctx context.Context, logger *slog.Logger, spec connect.Spec, start time.Time, err error) error {
	attrs := []any{logging.Attr.LogProcedure(spec), logging.Attr.LogElapsed(time.Since(start))}
	switch code := connect.CodeOf(err); {
	case err == nil:
		logger.InfoContext(ctx, "call", attrs...)
		return nil
	case connect.IsNotModifiedError(err):
		logger.InfoContext(ctx, "call not modified", attrs...)
		return err
	case code == connect.CodeInternal || code == connect.CodeUnknown || code == connect.CodeDataLoss:
		logger.ErrorContext(ctx, "call failed", append(attrs, logging.Attr.LogCode(code), logging.Attr.LogErr(err))...)
		return connect.NewError(code, errInternal)
	default:
		logger.InfoContext(ctx, "call refused", append(attrs, logging.Attr.LogCode(code))...)
		return err
	}
}

// logPanic logs a panic in a handler and answers errInternal. It runs while the panic unwinds, so the stack it logs
// holds the frames that panicked.
func logPanic(logger *slog.Logger) func(context.Context, connect.Spec, http.Header, any) error {
	return func(ctx context.Context, spec connect.Spec, _ http.Header, value any) error {
		logger.ErrorContext(ctx, logging.Panicked, logging.Attr.LogProcedure(spec),
			logging.Attr.LogPanic(reflect.TypeOf(value)), logging.Attr.LogStack())
		return connect.NewError(connect.CodeInternal, errInternal)
	}
}

// ServeHealthz serves GET /healthz, which Fly's check and the external uptime check read, and anyone may: the volume
// marker, read from the volume on every request, then the boot time, so a deploy that lost or swapped the volume shows
// a new id, then replicated's lines: how far the replica has copied, its lag. It shows no count of users or files. A
// marker that cannot be read answers 503; a replica that lags does not, since failing the check would take the one
// machine out of service (alerting watches the lag instead). It reads no database: an idle server's one query
// per deferred.Interval is the deferred ticker's.
func ServeHealthz(marker func() ([]byte, error), boot time.Time, replicated func() string, logger *slog.Logger,
) http.Handler {
	booted := fmt.Sprintf("booted %s\n", boot.UTC().Format(time.RFC3339))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, err := marker()
		if err != nil {
			logger.ErrorContext(r.Context(), "healthz cannot read the volume marker", logging.Attr.LogErr(err))
			http.Error(w, "volume unreadable", http.StatusServiceUnavailable)
			return
		}
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		if _, err := w.Write(append(append(b, booted...), replicated()...)); err != nil {
			logger.InfoContext(r.Context(), "healthz client went away", logging.Attr.LogErr(err))
		}
	})
}
