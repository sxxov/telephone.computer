package ingest

import (
	"fmt"
	"strings"

	"telephone.computer/server/llm"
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

// The other content-path package follows no parameter of its exported functions.
func Handed(text sensitive.Text) error {
	return llm.Made(sensitive.RevealText(text)) // want `a revealed value goes where it may leave`
}

var probeCache = map[string]bool{}

var probeLast string

// N12 content as a key of a package-level map, which every request shares (T4), and as a package variable.
func probeT4(t sensitive.Text) {
	probeCache[sensitive.RevealText(t)] = true // want `a revealed value goes where it may leave`
	probeLast = sensitive.RevealText(t)        // want `a revealed value goes where it may leave`
}
