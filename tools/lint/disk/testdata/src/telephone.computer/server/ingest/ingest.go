package ingest

// The pipeline writes nothing to disk, and nor does the gateway it calls.

import (
	"strings"

	"telephone.computer/server/llm"
	"telephone.computer/shared/sensitive"
)

func Prompt(text sensitive.Text) ([]byte, error) {
	return llm.Form(strings.TrimSpace(sensitive.RevealText(text)))
}
