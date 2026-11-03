package ingest

import (
	"fmt"
	"strings"

	"telephone.computer/shared/sensitive"
)

// Fold joins texts into a new sensitive value: every revealed value goes back into one.
func Fold(texts []sensitive.Text) sensitive.Text {
	var kept []string
	for _, text := range texts {
		kept = append(kept, sensitive.RevealText(text))
	}
	return sensitive.NewText(strings.Join(kept, "\n"))
}

func Quote(text sensitive.Text) sensitive.Text {
	return sensitive.NewText(fmt.Sprintf("%q", sensitive.RevealText(text))) // want `a revealed value goes where it may leave`
}
