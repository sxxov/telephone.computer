package apiv1server

import "telephone.computer/shared/sensitive"

// A hand-written file named as a server file is no generated one.
func readMemory(text sensitive.Text) string {
	return sensitive.RevealText(text) // want `RevealText reveals raw content: only server/ingest and server/llm may`
}
