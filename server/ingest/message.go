package ingest

import "telephone.computer/shared/sensitive"

// renderMessage writes a message before a suggestion's target as a quoted, attributed element,
// <message sender="…" time="…">text</message>, as v1's server/common/memory/render.ts did: what participants wrote
// reaches the prompt as data, so neither the sender's name nor the text can close the element or open another.
func renderMessage(sender sensitive.Text, time string, text sensitive.Text) sensitive.Text {
	return sensitive.NewText(`<message sender="` + attributeTextEscaper.Replace(sensitive.RevealText(sender)) +
		`" time="` + attributeTextEscaper.Replace(time) + `">` + elementTextEscaper.Replace(sensitive.RevealText(text)) +
		`</message>`)
}
