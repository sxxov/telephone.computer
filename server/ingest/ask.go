package ingest

import "telephone.computer/shared/sensitive"

// renderAsk writes Ask's words, what the user asked a target's options to do, as a quoted element, <ask>text</ask>:
// the prompt follows the request within its rules, and its text can neither close the element nor open another, as a
// message's cannot.
func renderAsk(words sensitive.Text) sensitive.Text {
	return sensitive.NewText(`<ask>` + elementTextEscaper.Replace(sensitive.RevealText(words)) + `</ask>`)
}
