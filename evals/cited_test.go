package main

import (
	"testing"

	"telephone.computer/server/ingest"
)

// An option stating the recall fact counts as citing it only when it cites the remembered memory; an option that
// cites another memory, or none, does not; and an option that states no recall fact counts for neither.
func TestARecallFactIsCitedOnlyByItsOwnMemory(t *testing.T) {
	t.Parallel()
	c := decodeSuggestionCase(t)
	remembered := ingest.MemoryKey{Owner: poolOwner, Chat: poolChat, Memory: "p1"}
	other := ingest.MemoryKey{Owner: poolOwner, Chat: poolChat, Memory: "p0"}
	got := countCited(c, []ingest.WrittenOption{
		{Text: "Bring water.", Memories: []ingest.MemoryKey{other, remembered}},
		{Text: "Bring WATER", Memories: []ingest.MemoryKey{other}},
		{Text: "bring  water"},
		{Text: "See you", Memories: []ingest.MemoryKey{remembered}},
	}, remembered)
	if *got != (citedCount{stating: 3, citing: 1}) {
		t.Errorf("cited %+v; want three stating the fact, one citing its memory", *got)
	}
}
