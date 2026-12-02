// Package dep is a dependency that logs through what it is given, with text of its own.
package dep

import (
	"log"
	"log/slog"
)

type Client struct{}

func New(*slog.Logger) *Client { return nil }

func Use(slog.Handler) {}

type Config struct {
	Logger  *slog.Logger
	Handler slog.Handler
	Std     *log.Logger
	Name    string
}

func Run(Config) {}
