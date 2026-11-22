package fcm

import (
	"bufio"
	"io"
	"log/slog"

	"telephone.computer/shared/sensitive"
)

func authorize(secret sensitive.Secret) {
	writer := bufio.NewWriter(io.Discard)
	_, _ = io.Writer.Write(writer, []byte(sensitive.RevealSecret(secret)))
	slog.Info("writer", "buffer", writer) // want `a revealed secret goes where it may leave`
}
