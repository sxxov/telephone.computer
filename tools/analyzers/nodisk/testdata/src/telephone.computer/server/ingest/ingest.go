package ingest

// The pipeline imports only packages on the list, the gateway among them.

import (
	"strings"

	"telephone.computer/server/llm"
	"telephone.computer/shared/sensitive"
)

func Prompt(text sensitive.Text) ([]byte, error) {
	return llm.Form(strings.TrimSpace(sensitive.RevealText(text)))
}
