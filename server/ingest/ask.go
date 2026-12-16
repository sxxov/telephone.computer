package ingest

import (
	"telephone.computer/shared/digest"
	"telephone.computer/shared/sensitive"
)

// renderAsk writes Ask's words, what the user asked a target's options to do, as a quoted element, <ask>text</ask>:
// the prompt follows the request within its rules, and its text can neither close the element nor open another, as a
// message's cannot.
func renderAsk(words sensitive.Text) sensitive.Text {
	return sensitive.NewText(`<ask>` + elementTextEscaper.Replace(sensitive.RevealText(words)) + `</ask>`)
}

// HashAsk returns the digest of Ask's words, which an Ask's single-flight joins a retry by, in memory alone: short
// words hash back from a guess, so it is content, and goes to no log, error, metric or disk.
func HashAsk(words sensitive.Text) string {
	return digest.Sum(digest.AskWords, sensitive.RevealText(words))
}
