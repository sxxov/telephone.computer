package llm

import (
	"strings"

	"telephone.computer/shared/sensitive"
)

// The memory contract, ported from v1's MemoryExtractionCandidate (common/contracts/memory.ts): what a memory must be
// beyond its schema before anything else is checked. The schema shapes and bounds each field, and
// parseExtractAnswer decoded the answer against it; the contract adds that content is not blank and fits in bytes,
// ids are unique, and the memory's JSON fits the commit.

// memoryJSONMax bounds a memory's JSON as the answer wrote it, in bytes: the window's commit carries each memory.
const memoryJSONMax = 64 << 10

func meetsContract(m writtenAnswer) bool {
	content := sensitive.RevealText(m.Content)
	return strings.TrimSpace(content) != "" && len(content) <= MemoryBytesMax && isUnique(m.SourceRefIDs) &&
		isUnique(m.SupersedesIDs) && m.bytes <= memoryJSONMax
}

func isUnique(ids []string) bool {
	seen := make(map[string]bool, len(ids))
	for _, id := range ids {
		if seen[id] {
			return false
		}
		seen[id] = true
	}
	return true
}
