package ingest

import (
	"time"

	"telephone.computer/shared/sensitive"
)

// Evidence is a memory a search found for the model: which memory, its content, when its first cited message was sent,
// and whether its chat is a copy of the target's. The caller decides SameChat from canonical ids, since two members'
// copies of one group have different chat keys.
type Evidence struct {
	MemoryKey
	Content     sensitive.Text
	SourceStart time.Time
	SameChat    bool
}
