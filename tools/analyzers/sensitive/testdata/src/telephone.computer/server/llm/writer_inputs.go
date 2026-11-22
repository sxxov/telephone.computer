package llm

import (
	"bufio"
	"io"
	"log/slog"

	"telephone.computer/shared/sensitive"
)

func encodeForm(text sensitive.Text) {
	writer := bufio.NewWriter(io.Discard)
	_, _ = io.WriteString(writer, revealed(text))
	alias := writer
	slog.Info("writer", "buffer", alias) // want `a revealed value goes where it may leave`
}
