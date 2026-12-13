package ingest

import (
	"context"
	"strconv"

	"telephone.computer/server/llm"
	"telephone.computer/shared/sensitive"
)

// The model's searches of the Space's memories while it writes options: each one embedded here, run by the caller's
// SearchFn, and quoted back with refs numbered across the answer.

const (
	// searchesMax is the owner's bound on an answer's searches (SU-4, 2026-12-09), which bounds its count and its
	// time.
	searchesMax = 20
	// searchBytesMax bounds the memories one search shows, in a request body's bytes, best first: about a dozen of
	// average length, so twenty searches stay far inside the model's context. Those past it are not shown, and so
	// never become a dependency of the answer.
	searchBytesMax = 16 << 10
	// The speaker labels the prompt reads: a memory of a copy of the target's chat, or of another chat a member
	// shares.
	searchSameChatSpeaker  = "a participant in this chat"
	searchOtherChatSpeaker = "a participant in another chat"
)

// SearchFn searches the Space's memories for query, the model's words, whose embedding is vector, and returns what it
// found, best first. Its error ends the answer.
type SearchFn func(ctx context.Context, query sensitive.Text, vector []float32) ([]Evidence, error)

// runSearch embeds query, the answer's n'th search, and runs it.
func runSearch(ctx context.Context, models *llm.Gateway, t Target, search SearchFn, n int, query sensitive.Text) (
	[]Evidence, error,
) {
	vectors, err := models.Embed(ctx, identifyTargetCall(t, "search."+strconv.Itoa(n)), []sensitive.Text{query})
	if err != nil {
		return nil, sensitive.WrapErr(err)
	}
	found, err := search(ctx, query, vectors[0])
	return found, sensitive.WrapErr(err)
}

// quoteSearchResult is what one search shows the model of found: each memory the answer has not shown yet, quoted with
// the next ref, best first while the result fits searchBytesMax, and each it has, named by its first ref alone. It
// records the new ones' refs in refs and appends them to shown.
func quoteSearchResult(found []Evidence, refs map[MemoryKey]string, shown *[]MemoryKey) llm.SearchResult {
	var result llm.SearchResult
	listed := map[MemoryKey]bool{}
	bytes := 0
	for _, e := range found {
		if listed[e.MemoryKey] {
			continue
		}
		m := llm.SearchMemory{Ref: refs[e.MemoryKey]}
		if m.Ref == "" {
			m.Ref = "m" + strconv.Itoa(len(refs)+1)
			speaker := searchOtherChatSpeaker
			if e.SameChat {
				speaker = searchSameChatSpeaker
			}
			m.Memory = renderMemory(memoryView{speaker: speaker, time: formatInstant(e.SourceStart), text: e.Content})
		}
		if bytes += llm.MeasureBody(m); bytes > searchBytesMax {
			break
		}
		if refs[e.MemoryKey] == "" {
			refs[e.MemoryKey] = m.Ref
			*shown = append(*shown, e.MemoryKey)
		}
		listed[e.MemoryKey] = true
		result.Memories = append(result.Memories, m)
	}
	return result
}
