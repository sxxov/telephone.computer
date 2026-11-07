// Package logging is the server's one logger (RFC §7.4): JSON lines whose attributes are only those the methods of
// Attr make. Each method takes a type that cannot hold raw content, a request, a URL or a query string, and writes it
// under its own key. Any other attribute is dropped, key and value alike, since a key can be a value passed in the
// wrong place, and so is one Attr made whose key was renamed; the line says how many it dropped. A shared/sensitive value prints [redacted] wherever it is.
//
// Messages are not filtered: they are constant strings. Errors are the one free text logged (Attr.Err), which holds
// because errors are built without content: content travels in shared/sensitive values, and the generated
// handlers' codecs fix their decode errors.
//
// net/http logs through HTTPErrors, never the standard logger, and a panic anywhere is logged as frames: functions and
// lines, without the arguments Go prints beside them. What other code logs through log/slog's default logger or the
// log package becomes one constant message (SetDefault).
//
// A logger NewReporting makes also hands each line at Error or above to a Reporter, as a Report: the line reduced to
// what an error report may carry (NF-12), each Attr method saying where its value goes, if anywhere.
package logging

import (
	"context"
	"io"
	"log/slog"
	"slices"
	"strconv"
	"strings"
)

// New returns a logger that writes JSON lines to w.
func New(w io.Writer) *slog.Logger { return NewReporting(w, nil) }

// NewReporting returns a logger that writes JSON lines to w and hands each line at Error or above to reports, unless
// reports is nil.
func NewReporting(w io.Writer, reports Reporter) *slog.Logger {
	return slog.New(handler{inner: slog.NewJSONHandler(w, nil), reports: reports})
}

// handler keeps only the attributes Attr made, and none under a group.
type handler struct {
	inner slog.Handler
	// grouped is set under a group: Attr makes no groups, so everything logged there is dropped.
	grouped bool
	reports Reporter
	// with are the attributes With added, as Attr made them, which each report adds again.
	with []made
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
			rep.add(m)
		}
	}
	dropped := 0
	r.Attrs(func(a slog.Attr) bool {
		if m, ok := h.allow(a); ok {
			out.AddAttrs(slog.Attr{Key: m.key, Value: m.value})
			rep.add(m)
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
func (h handler) allow(a slog.Attr) (made, bool) {
	if h.grouped || a.Value.Kind() != slog.KindAny {
		return made{}, false
	}
	m, ok := a.Value.Any().(made)
	return m, ok && a.Key == m.key
}

// SetDefault sends what other code logs, through log/slog's default logger or the log package, to logger as one
// constant message per record, at its level, without its text: that text is free, and a dependency's may hold anything
// it was handed. Its attributes are dropped, since Attr made none. log/slog routes the log package through the default
// logger's handler, so neither needs the log package here. The server's own code logs through the *slog.Logger it is
// given, never the default.
func SetDefault(logger *slog.Logger) { slog.SetDefault(slog.New(other{logger.Handler()})) }

// otherMessage replaces the text of every record other code logs.
const otherMessage = "other code logged; its text is dropped"

// other handles a record other code logged.
type other struct{ inner slog.Handler }

func (o other) Enabled(ctx context.Context, level slog.Level) bool {
	return o.inner.Enabled(ctx, level)
}

func (o other) Handle(ctx context.Context, r slog.Record) error {
	out := slog.NewRecord(r.Time, r.Level, otherMessage, r.PC)
	r.Attrs(func(a slog.Attr) bool {
		out.AddAttrs(a)
		return true
	})
	return o.inner.Handle(ctx, out)
}

func (o other) WithAttrs(attrs []slog.Attr) slog.Handler { return other{o.inner.WithAttrs(attrs)} }

func (o other) WithGroup(name string) slog.Handler { return other{o.inner.WithGroup(name)} }

// Panicked is the message of a line that logs a recovered panic: a call's (server/api), a plain route's (HTTPErrors),
// and the restore drill's forced one.
const Panicked = "panic"

// HTTPErrors handles net/http's messages, for http.Server.ErrorLog through slog.NewLogLogger, which hands it each
// message as a record's text. net/http recovers a panic in a handler and logs it with its value and a stack whose
// frames show argument words; here it becomes a Panicked line with the frames alone. Its other messages carry code
// locations, counts and header values, never a URL, and are logged under "line".
func HTTPErrors(logger *slog.Logger) slog.Handler { return httpErrors{logger} }

type httpErrors struct{ logger *slog.Logger }

// panicPrefixes start net/http's message for a recovered panic, "http: panic serving <addr>: <value>\n<stack>", and
// its HTTP/2 server's, which says http2.
var panicPrefixes = []string{"http: panic serving ", "http2: panic serving "}

func (h httpErrors) Enabled(context.Context, slog.Level) bool { return true }

func (h httpErrors) Handle(ctx context.Context, r slog.Record) error {
	if slices.ContainsFunc(panicPrefixes, func(prefix string) bool { return strings.HasPrefix(r.Message, prefix) }) {
		h.logger.ErrorContext(ctx, Panicked, attr("frames", slog.AnyValue(frames([]byte(r.Message))), asFrames))
	} else {
		h.logger.ErrorContext(ctx, "net/http", attr("line", slog.StringValue(strings.TrimSpace(r.Message)), unreported))
	}
	return nil
}

func (h httpErrors) WithAttrs([]slog.Attr) slog.Handler { return h }

func (h httpErrors) WithGroup(string) slog.Handler { return h }

// frames returns a goroutine traceback's frames, without the argument words Go prints beside each function or the pc
// offset beside each line. Everything before the traceback's last goroutine header is dropped: net/http and the
// runtime print the panic's value there, and a value could carry a header and frames of its own.
func frames(traceback []byte) []Frame {
	text := "\n" + string(traceback)
	start := strings.LastIndex(text, "\ngoroutine ")
	if start < 0 {
		return nil
	}
	lines := strings.Split(text[start+1:], "\n")[1:] // after the header
	var out []Frame
	for i := 0; i+1 < len(lines) && strings.HasPrefix(lines[i+1], "\t"); i += 2 {
		f := Frame{Function: lines[i], File: strings.TrimPrefix(lines[i+1], "\t")}
		if open := strings.LastIndexByte(f.Function, '('); open > 0 && strings.HasSuffix(f.Function, ")") {
			f.Function = f.Function[:open]
		}
		if offset := strings.LastIndex(f.File, " +0x"); offset >= 0 {
			f.File = f.File[:offset]
		}
		if colon := strings.LastIndexByte(f.File, ':'); colon >= 0 {
			if line, err := strconv.Atoi(f.File[colon+1:]); err == nil && line > 0 {
				f.File, f.Line = f.File[:colon], line
			}
		}
		out = append(out, f)
	}
	return out
}
