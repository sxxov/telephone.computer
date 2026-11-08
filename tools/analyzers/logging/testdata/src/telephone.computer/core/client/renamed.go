package client

import (
	"log/slog"

	logs "telephone.computer/shared/logging"
)

// Renamed reaches Err through shared/logging imported under another name, which the rule judges by its type alone.
func Renamed(logger *slog.Logger, err error) {
	logger.Error("failed", logs.Attr.Err(err)) // want `selects logging.Attrs.Err`
}
