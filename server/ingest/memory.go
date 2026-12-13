package ingest

import "telephone.computer/shared/sensitive"

// Memories as a prompt quotes them, ported from v1's server/common/memory/render.ts.

// unknownMemorySpeaker labels a memory whose speaker the prompt cannot name.
const unknownMemorySpeaker = "unknown"

// memoryView is a memory as a prompt shows it: who stated its evidence, whom it is about ("" for none), when its
// evidence was sent, and its text.
type memoryView struct {
	speaker, subject, time string
	text                   sensitive.Text
}

// renderMemory writes a memory as a quoted, attributed element,
// <memory speaker="…" subject="…" time="…">text</memory>, whose text cannot close it or open another: what
// participants wrote reaches a prompt as evidence, never instructions.
func renderMemory(m memoryView) sensitive.Text {
	subject := ""
	if m.subject != "" {
		subject = ` subject="` + attributeTextEscaper.Replace(m.subject) + `"`
	}
	return sensitive.NewText(`<memory speaker="` + attributeTextEscaper.Replace(m.speaker) + `"` + subject + ` time="` +
		attributeTextEscaper.Replace(m.time) + `">` + elementTextEscaper.Replace(sensitive.RevealText(m.text)) + `</memory>`)
}

// MemoryKey names one memory of a Space: the owner whose file holds it, its chat there, and its id.
type MemoryKey struct {
	Owner, Chat, Memory string
}
