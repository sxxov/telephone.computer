package main

import (
	"context"
	"errors"
	"regexp"
	"strconv"
	"time"

	"telephone.computer/server/ingest"
	"telephone.computer/server/llm"
	"telephone.computer/server/vector"
	"telephone.computer/shared/sensitive"
)

// A case's memories as the product's search would find them: the model's searches (ingest.WriteOptions) are answered
// from the case's own memories, ranked by cosine between each query's embedding and each memory's, so a case's
// searches and cost vary as the product's do. Nothing is shown before a search, as in the product.

// memoryPool is one case's memories: each as the dataset quotes it, which the judge reads, and as the search finds it.
type memoryPool struct {
	quoted   []string
	evidence []ingest.Evidence
	vectors  [][]float32
	// shown is how many memories one search shows at most: the recall case's k, or every memory.
	shown int
}

// poolOwner and poolChat name a case's memories as a Space's: one owner's one chat.
const poolOwner, poolChat = "eval", "case"

// otherChatSpeaker is the dataset's label for a memory from another member's chat, as the product labels one.
const otherChatSpeaker = "a participant in another chat"

// quotedMemoryPartsRE splits a memory as v1's worker quoted it into its speaker, its time and its text.
var quotedMemoryPartsRE = regexp.MustCompile(`(?s)^<memory speaker="([^"<>]*)"(?: subject="[^"<>]*")? ` +
	`time="([^"<>]*)">(.*)</memory>$`)

// buildMemoryPool reads a case's memories: a recall case's search pool, or else its input's memories. A memory's
// chat is the target's unless the dataset says another chat's, so the product's label for it is the dataset's.
func buildMemoryPool(c *suggestionCase) (memoryPool, error) {
	p := memoryPool{quoted: c.Input.Memories, shown: len(c.Input.Memories)}
	if c.Search != nil {
		p.quoted, p.shown = c.Search.Memories, c.Search.K
	}
	for i, quoted := range p.quoted {
		parts := quotedMemoryPartsRE.FindStringSubmatch(quoted)
		if parts == nil {
			return memoryPool{}, errors.New("a memory is quoted as v1's worker quoted it")
		}
		at, err := time.Parse(llm.InstantLayout, parts[2])
		if err != nil {
			return memoryPool{}, err
		}
		p.evidence = append(p.evidence, ingest.Evidence{
			MemoryKey: ingest.MemoryKey{Owner: poolOwner, Chat: poolChat, Memory: "p" + strconv.Itoa(i)},
			Content:   sensitive.NewText(unescapeQuoted(parts[3])), SourceStart: at,
			SameChat: unescapeQuoted(parts[1]) != otherChatSpeaker,
		})
	}
	return p, nil
}

// embed embeds every memory's text in one call, as the product's memories carry their vectors.
func (p *memoryPool) embed(ctx context.Context, models *llm.Gateway, call llm.Call) error {
	if len(p.evidence) == 0 {
		return nil
	}
	texts := make([]sensitive.Text, len(p.evidence))
	for i, e := range p.evidence {
		texts[i] = e.Content
	}
	vectors, err := models.Embed(ctx, call, texts)
	p.vectors = vectors
	return err
}

// search is the case's ingest.SearchFn: the memories nearest the query's embedding, best first, at most p.shown.
func (p *memoryPool) search(_ context.Context, _ sensitive.Text, query []float32) ([]ingest.Evidence, error) {
	if len(p.vectors) == 0 {
		return nil, nil
	}
	var found []ingest.Evidence
	for _, i := range vector.RankNearest(query, p.vectors, p.shown) {
		found = append(found, p.evidence[i])
	}
	return found, nil
}

// findQuoted returns the dataset's quote of each memory in keys, in their order.
func (p *memoryPool) findQuoted(keys []ingest.MemoryKey) []string {
	var out []string
	for _, key := range keys {
		for i, e := range p.evidence {
			if e.MemoryKey == key {
				out = append(out, p.quoted[i])
			}
		}
	}
	return out
}
