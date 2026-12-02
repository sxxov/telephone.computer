// Package notes is the server's code: what its log lines carry is text it wrote.
package notes

import (
	"context"
	"errors"
	"fmt"
	"log/slog"

	"telephone.computer/shared/logging"
)

// Lags is a named message, as alert's are.
const Lags = "replica lags"

type quiet string

const Quiet quiet = "a typed constant"

var errLate = errors.New("late")

// Messages logs constant messages, and others.
func Messages(ctx context.Context, logger *slog.Logger, err error, id string) {
	logger.Info("call")
	logger.Error(Lags, logging.Attr.LogErr(err))
	logger.Warn("a " + "joined " + "constant")
	logger.InfoContext(ctx, string(Quiet))
	logger.Log(ctx, slog.LevelWarn, Lags)
	logger.LogAttrs(ctx, slog.LevelInfo, "attrs")
	logger.With(logging.Attr.LogErr(err)).Debug("with")

	logger.Error(err.Error())                         // want `the message Error logs is no constant`
	logger.Warn(fmt.Sprintf("refused %s", id))        // want `the message Warn logs is no constant`
	logger.InfoContext(ctx, "call "+id)               // want `the message InfoContext logs is no constant`
	logger.Log(ctx, slog.LevelError, errLate.Error()) // want `the message Log logs is no constant`
	logger.LogAttrs(ctx, slog.LevelInfo, id)          // want `the message LogAttrs logs is no constant`
	(logger.Debug)(id)                                // want `the message Debug logs is no constant`
	slog.New(logger.Handler()).ErrorContext(ctx, id)  // want `the message ErrorContext logs is no constant`
}

// warn wraps the logger, so its message is a parameter, which is no constant.
func warn(logger *slog.Logger, msg string) {
	logger.Warn(msg) // want `the message Warn logs is no constant`
}

// Values takes the logger's methods as values, whose calls no rule sees.
func Values(logger *slog.Logger, id string) {
	info := logger.Info // want `Info taken as a value`
	info(id)
	call := (*slog.Logger).Error // want `Error taken as a value`
	call(logger, id)
	(*slog.Logger).Warn(logger, "constant")  // want `Warn taken as a value`
	_ = []func(string, ...any){logger.Debug} // want `Debug taken as a value`
	defer logger.Info("deferred")
	go logger.Info("started")
	warn(logger, "constant")
}

// warner holds a *slog.Logger as an interface whose method is the logger's.
type warner interface {
	Warn(msg string, args ...any)
}

type service struct{ *slog.Logger }

// Interfaces logs through an interface and an embedded logger.
func Interfaces(logger *slog.Logger, w warner, s service, id string, err error) {
	var held warner = logger
	held.Warn("constant")
	held.Warn(id) // want `the message Warn logs is no constant`
	w.Warn(id)    // want `the message Warn logs is no constant`
	s.Info(id)    // want `the message Info logs is no constant`
	s.Info("constant")
	_ = err.Error() // an error's Error is no logger's
}

// Generic logs through a type parameter whose constraint has the logger's method.
func Generic[W warner](w W, id string) {
	w.Warn("constant")
	w.Warn(id) // want `the message Warn logs is no constant`
}
