// Package logging is the one logger of the server and of the core (RFC §7.4): JSON lines whose attributes are only
// those the methods of Attr make, one list of keys for both. Each method takes a type that cannot hold raw content, a
// request, a URL or a query string, and writes it under its own key. Any other attribute is dropped, key and value
// alike, since a key can be a value passed in the wrong place, and so is one Attr made whose key was renamed; the line
// says how many it dropped. A shared/sensitive value prints [redacted] wherever it is.
//
// Messages are not filtered: they are constant strings, as tools/lint/logging holds them, with the Names and the
// procedures Attr logs, and the logger kept from dependencies. Errors are the one free text logged (Attr.LogErr), which
// holds because errors are built without content: content travels in shared/sensitive values, and the generated
// handlers' codecs fix their decode errors.
//
// net/http logs through WrapHTTPErrors, never the standard logger, and a panic anywhere is logged as frames: functions
// and lines, without the arguments Go prints beside them. So is a crash, whose output Crash reads. What other code logs
// through log/slog's default logger or the log package becomes one constant message (SetDefault).
//
// A logger MakeReporting makes also hands each line at Error or above to a Reporter, as a Report: the line reduced to
// what an error report may carry (NF-12), each Attr method saying where its value goes, if anywhere.
package logging

import (
	"context"
	"io"
	"log/slog"
	"slices"
	"strings"
)

// New returns a logger that writes JSON lines to w.
func New(w io.Writer) *slog.Logger { return MakeReporting(w, nil) }

// MakeReporting returns a logger that writes JSON lines to w and hands each line at Error or above to reports, unless
// reports is nil.
func MakeReporting(w io.Writer, reports Reporter) *slog.Logger {
	return slog.New(handler{inner: slog.NewJSONHandler(w, nil), reports: reports})
}

// handler keeps only the attributes Attr made, and none under a group.
type handler struct {
	inner slog.Handler
	// grouped is set under a group: Attr makes no groups, so everything logged there is dropped.
	grouped bool
	reports Reporter
	// with are the attributes With added, as Attr made them, which each report adds again.
	with []madeAttr
}

func (h handler) Enabled(ctx context.Context, level slog.Level) bool {
	return h.inner.Enabled(ctx, level)
}

func (h handler) Handle(ctx context.Context, r slog.Record) error {
	out := slog.NewRecord(r.Time, r.Level, r.Message, r.PC)
	report := h.reports != nil && r.Level >= slog.LevelError
	var rep Report
	if report {
		rep = Report{time: r.Time, message: r.Message}
		for _, m := range h.with {
			rep.addAttr(m)
		}
	}
	dropped := 0
	r.Attrs(func(a slog.Attr) bool {
		if m, ok := h.allow(a); ok {
			out.AddAttrs(slog.Attr{Key: m.key, Value: m.value})
			rep.addAttr(m)
		} else {
			dropped++
		}
		return true
	})
	if dropped > 0 {
		out.AddAttrs(slog.Int("dropped", dropped))
	}
	err := h.inner.Handle(ctx, out)
	if report {
		h.reports.Report(rep)
	}
	return err
}

func (h handler) WithAttrs(attrs []slog.Attr) slog.Handler {
	var kept []slog.Attr
	with := slices.Clone(h.with)
	for _, a := range attrs {
		if m, ok := h.allow(a); ok {
			kept = append(kept, slog.Attr{Key: m.key, Value: m.value})
			with = append(with, m)
		}
	}
	return handler{inner: h.inner.WithAttrs(kept), grouped: h.grouped, reports: h.reports, with: with}
}

func (h handler) WithGroup(string) slog.Handler {
	return handler{inner: h.inner, grouped: true, reports: h.reports, with: h.with}
}

// allow unwraps an attribute Attr made, still under the key it was made with, and refuses any other, a renamed one
// included: its new key could be a value passed in the wrong place.
func (h handler) allow(a slog.Attr) (madeAttr, bool) {
	if h.grouped || a.Value.Kind() != slog.KindAny {
		return madeAttr{}, false
	}
	m, ok := a.Value.Any().(madeAttr)
	return m, ok && a.Key == m.key
}

// SetDefault sends what other code logs, through log/slog's default logger or the log package, to logger as one
// constant message per record, at its level, without its text: that text is free, and a dependency's may hold anything
// it was handed. Its attributes are dropped, since Attr made none. log/slog routes the log package through the default
// logger's handler, so neither needs the log package here. The server's own code logs through the *slog.Logger it is
// given, never the default.
func SetDefault(logger *slog.Logger) { slog.SetDefault(slog.New(otherHandler{logger.Handler()})) }

// otherMessage replaces the text of every record other code logs.
const otherMessage = "other code logged; its text is dropped"

type otherHandler struct{ inner slog.Handler }

func (o otherHandler) Enabled(ctx context.Context, level slog.Level) bool {
	return o.inner.Enabled(ctx, level)
}

func (o otherHandler) Handle(ctx context.Context, r slog.Record) error {
	out := slog.NewRecord(r.Time, r.Level, otherMessage, r.PC)
	r.Attrs(func(a slog.Attr) bool {
		out.AddAttrs(a)
		return true
	})
	return o.inner.Handle(ctx, out)
}

func (o otherHandler) WithAttrs(attrs []slog.Attr) slog.Handler {
	return otherHandler{o.inner.WithAttrs(attrs)}
}

func (o otherHandler) WithGroup(name string) slog.Handler {
	return otherHandler{o.inner.WithGroup(name)}
}

// Panicked is the message of a line that logs a recovered panic: a call's (server/api), a plain route's
// (WrapHTTPErrors), and the restore drill's forced one.
const Panicked = "panic"

// WrapHTTPErrors handles net/http's messages, for http.Server.ErrorLog through slog.NewLogLogger, which hands it each
// message as a record's text. net/http recovers a panic in a handler and logs it with its value and a stack whose
// frames show argument words; here it becomes a Panicked line with the frames alone. Its other messages carry code
// locations, counts and header values, never a URL, and are logged under "line".
func WrapHTTPErrors(logger *slog.Logger) slog.Handler { return httpErrors{logger} }

type httpErrors struct{ logger *slog.Logger }

// panicPrefixes start net/http's message for a recovered panic, "http: panic serving <addr>: <value>\n<stack>", and
// its HTTP/2 server's, which says http2.
var panicPrefixes = []string{"http: panic serving ", "http2: panic serving "}

func (h httpErrors) Enabled(context.Context, slog.Level) bool { return true }

func (h httpErrors) Handle(ctx context.Context, r slog.Record) error {
	if slices.ContainsFunc(panicPrefixes, func(prefix string) bool { return strings.HasPrefix(r.Message, prefix) }) {
		h.logger.ErrorContext(ctx, Panicked, buildFramesAttr([]byte(r.Message)))
	} else {
		h.logger.ErrorContext(ctx, "net/http", buildAttr("line", slog.StringValue(strings.TrimSpace(r.Message)), unreported))
	}
	return nil
}

func (h httpErrors) WithAttrs([]slog.Attr) slog.Handler { return h }

func (h httpErrors) WithGroup(string) slog.Handler { return h }

// Crashed is the message of the line that reports the server's crash: a panic nothing recovered, a fatal error or a
// fatal signal, which the runtime prints as it ends the process, and server/cmd/server's monitor reads.
const Crashed = "crashed"

// CrashType is the panic type a Crashed line reports, the same for every crash: the runtime names a crash's cause only
// on its first line, beside a panic's value or a fatal error's text, which can carry an error's text.
const CrashType = "fatal"

// Crash logs output, what the runtime printed of a crash (runtime/debug.SetCrashOutput), as one Crashed line at Error:
// CrashType and the frames of the last goroutine output shows, and nothing else of it. That goroutine is the one that
// panicked when, as for a panic, the runtime prints it alone; for a fatal error or signal it prints every goroutine,
// and the last is any of them.
func Crash(logger *slog.Logger, output []byte) {
	logger.Error(Crashed, buildExceptionAttr(CrashType), buildFramesAttr(output))
}

// Name is a name the code chooses from its own constants, such as a deferred row's kind: never a request's input, a
// user or a sender. tools/lint/logging refuses a Name converted from what is no constant.
type Name string

// A Reporter sends error reports, such as server/sentry's client: the logger hands it each line logged at Error or
// above, as a Report.
type Reporter interface {
	Report(Report)
}
