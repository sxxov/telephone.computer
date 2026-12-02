// Package logging stands for shared/logging: the attributes, and the handler that passes on what its logger logged.
package logging

import (
	"context"
	"log/slog"

	"connectrpc.com/connect"
)

type Name string

type Attrs struct{}

var Attr Attrs

func (Attrs) LogErr(error) slog.Attr              { return slog.Attr{} }
func (Attrs) LogErrClass(error) slog.Attr         { return slog.Attr{} }
func (Attrs) LogKind(Name) slog.Attr              { return slog.Attr{} }
func (Attrs) LogSet(Name) slog.Attr               { return slog.Attr{} }
func (Attrs) LogProcedure(connect.Spec) slog.Attr { return slog.Attr{} }

type handler struct{ inner slog.Handler }

func (h handler) Enabled(context.Context, slog.Level) bool { return true }
func (h handler) WithAttrs([]slog.Attr) slog.Handler       { return h }
func (h handler) WithGroup(string) slog.Handler            { return h }

// Handle passes on a record its logger made, whose message is a constant where the record was made.
func (h handler) Handle(ctx context.Context, r slog.Record) error {
	return h.inner.Handle(ctx, slog.NewRecord(r.Time, r.Level, r.Message, r.PC))
}

func New(inner slog.Handler) *slog.Logger { return slog.New(handler{inner}) }

func SetDefault(logger *slog.Logger) { slog.SetDefault(slog.New(handler{logger.Handler()})) }

func WrapHTTPErrors(logger *slog.Logger) slog.Handler { return handler{logger.Handler()} }

// Errs logs an error by its text, which shared/logging, whose own tests check LogErr, alone of shared/ may: its
// Attrs hold LogErr, and it hands them on as it likes.
func Errs(logger *slog.Logger, err error) {
	logger.Error("failed", Attr.LogErr(err))
	var anything any = Attr
	_ = anything
}

// Own makes a record from text no record held: here too, a message is a constant.
func Own(r slog.Record, text string) slog.Record {
	return slog.NewRecord(r.Time, r.Level, text, r.PC) // want `a record's message is a constant`
}
