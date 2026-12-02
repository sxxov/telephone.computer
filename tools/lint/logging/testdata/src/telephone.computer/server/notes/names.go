package notes

import (
	"log/slog"

	"telephone.computer/shared/logging"
)

type row struct{ Kind string }

const kind logging.Name = "replicate"

// Names logs names the code chose, and names made from values.
func Names(logger *slog.Logger, r row, id string, n logging.Name, names map[logging.Name]int) {
	logger.Info("ran", logging.Attr.LogKind(kind), logging.Attr.LogKind("export"), logging.Attr.LogSet(n))
	logger.Info("ran", logging.Attr.LogKind(logging.Name("export")), logging.Attr.LogSet(logging.Name(Lags)))
	for name := range names {
		logger.Info("ran", logging.Attr.LogSet(name))
	}
	logger.Info("ran", logging.Attr.LogKind(logging.Name(r.Kind)))        // want `logging.Name of a value`
	logger.Info("ran", logging.Attr.LogSet(logging.Name(id)))             // want `logging.Name of a value`
	logger.Info("ran", logging.Attr.LogSet(logging.Name(string(n)+id)))   // want `logging.Name of a value`
	logger.Info("ran", logging.Attr.LogSet(n+logging.Name(string(kind)))) // a Name of a constant
}
