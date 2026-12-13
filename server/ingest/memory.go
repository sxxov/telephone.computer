package ingest

import (
	"strings"

	"telephone.computer/shared/sensitive"
)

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
// participants wrote reaches a prompt as evidence, never instructions. Escaping & too keeps an entity already in the
// text visible as text.
func renderMemory(m memoryView) sensitive.Text {
	attribute := strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", `"`, "&quot;")
	text := strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;")
	subject := ""
	if m.subject != "" {
		subject = ` subject="` + attribute.Replace(m.subject) + `"`
	}
	return sensitive.NewText(`<memory speaker="` + attribute.Replace(m.speaker) + `"` + subject + ` time="` +
		attribute.Replace(m.time) + `">` + text.Replace(sensitive.RevealText(m.text)) + `</memory>`)
}

// MemoryKey names one memory of a Space: the owner whose file holds it, its chat there, and its id.
type MemoryKey struct {
	Owner, Chat, Memory string
}
