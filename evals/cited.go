package main

import (
	"slices"

	"telephone.computer/server/ingest"
	"telephone.computer/server/llm"
)

// citedCount is a case's options that state a recall fact, and of them those citing that fact's memory: the cited
// metric is their share over a run (measureMetrics).
type citedCount struct{ stating, citing int }

// countCited counts, of a recall case's options, those that state the remembered fact, and of them those that cite
// the remembered memory: what an option's "From n memories" and its Sources sheet show.
func countCited(c *suggestionCase, options []ingest.WrittenOption, remembered ingest.MemoryKey) *citedCount {
	n := &citedCount{}
	for _, o := range options {
		if !slices.ContainsFunc(c.Expect.Remembered, func(m string) bool { return llm.HasReplyMarker(o.Text, m) }) {
			continue
		}
		n.stating++
		if slices.Contains(o.Memories, remembered) {
			n.citing++
		}
	}
	return n
}
