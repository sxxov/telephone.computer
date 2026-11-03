package ingest

import "telephone.computer/shared/sensitive"

// Prompt may read raw content: ingest is one of the two readers.
func Prompt(text sensitive.Text) sensitive.Text { return sensitive.NewText(sensitive.RevealText(text) + "?") }
