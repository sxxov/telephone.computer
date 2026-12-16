package ingest

import (
	"testing"
	"time"

	"telephone.computer/server/llm"
	"telephone.computer/shared/sensitive"
)

// A memory spans its cited messages' send times as the call showed them, in UTC to the millisecond, end exclusive.
func TestAMemorySpansItsSources(t *testing.T) {
	t.Parallel()
	kl := time.FixedZone("+08:00", 8*60*60)
	p := plan{participants: newParticipantRefs(Window{}, nil), messages: map[string]foldedMessage{
		"s1": {id: "m1", sentAt: time.Date(2026, 10, 3, 17, 30, 0, 123456, kl)},
		"s2": {id: "m2", sentAt: time.Date(2026, 10, 3, 9, 32, 0, 0, time.UTC)},
	}}
	got := p.resolveMemory(llm.ExtractMemory{Content: sensitive.NewText("c"), SourceRefIDs: []string{"s2", "s1"}})
	start, end := time.Date(2026, 10, 3, 9, 30, 0, 0, time.UTC), time.Date(2026, 10, 3, 9, 32, 0, 1e6, time.UTC)
	if got.SourceStart != start || got.SourceEnd != end {
		t.Errorf("resolveMemory spans %v to %v, want %v to %v", got.SourceStart, got.SourceEnd, start, end)
	}
}
