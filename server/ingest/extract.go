package ingest

import (
	"context"
	"strconv"

	"telephone.computer/server/llm"
	"telephone.computer/shared/sensitive"
)

// Extraction (RFC §7.5 steps 3 to 5), ported from v1's pipeline/extract.ts and embed.ts.

func extractMemories(ctx context.Context, models *llm.Gateway, w Window, messages []foldedMessage, recall ContextFn,
	result *Result) error {
	var texts []sensitive.Text
	for _, m := range messages {
		if !m.context && !isBlankText(m.text) {
			texts = append(texts, m.text)
		}
	}
	if len(texts) == 0 {
		return nil
	}
	priors, err := recallPriors(ctx, models, w, texts, recall)
	if err != nil {
		return err
	}
	p := planExtraction(w, messages, priors)
	result.Counts.TextTruncated = p.truncated
	var out llm.ExtractOutput
	err = retryCall(func(attempt int) error {
		var err error
		out, err = models.Extract(ctx, identifyCall(w.Tenant, w.Key, "extract."+strconv.Itoa(attempt)), p.input)
		return err
	})
	if err != nil {
		return err
	}
	for _, dropped := range out.Dropped {
		result.Counts.Rejected[dropped.Reason]++
	}
	if len(out.Memories) == 0 {
		return nil
	}
	contents := make([]sensitive.Text, len(out.Memories))
	for i, m := range out.Memories {
		contents[i] = sensitive.NewText(m.Content)
	}
	vectors, err := models.Embed(ctx, identifyCall(w.Tenant, w.Key, "embed"), contents)
	if err != nil {
		return err
	}
	for i, m := range out.Memories {
		memory := p.resolveMemory(m)
		memory.Vector = vectors[i]
		result.Memories = append(result.Memories, memory)
	}
	return nil
}

// recallPriors returns the chat's prior memories nearest the window's text: its query embedding is the mean of its
// chunks' embeddings, from one call, and only the vector reaches the caller.
func recallPriors(ctx context.Context, models *llm.Gateway, w Window, texts []sensitive.Text, recall ContextFn) ([]Prior,
	error) {
	vectors, err := models.Embed(ctx, identifyCall(w.Tenant, w.Key, "query"), splitTextChunks(texts))
	if err != nil {
		return nil, err
	}
	_, dims := models.DescribeEmbedding()
	query := make([]float32, dims)
	for _, vector := range vectors {
		for i, value := range vector {
			query[i] += value / float32(len(vectors))
		}
	}
	priors, failed := recall(ctx, query)
	return priors, sensitive.WrapErr(failed)
}
