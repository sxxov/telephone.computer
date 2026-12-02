package ingest

import (
	"context"
	"strconv"

	"telephone.computer/server/llm"
	"telephone.computer/shared/sensitive"
)

// Extraction (RFC §7.5 steps 3 to 5), ported from v1's pipeline/extract.ts and embed.ts.

// extract embeds the window, reads its prior memories, asks extract_window for its memories, counts those the
// gateway dropped, resolves the rest's refs and embeds them. A window without text makes no call.
func extract(ctx context.Context, models *llm.Gateway, w Window, messages []folded, recall ContextFn,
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
		out, err = models.Extract(ctx, call(w, "extract."+strconv.Itoa(attempt)), p.input)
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
	vectors, err := models.Embed(ctx, call(w, "embed"), contents)
	if err != nil {
		return err
	}
	for i, m := range out.Memories {
		memory := p.resolve(m)
		memory.Vector = vectors[i]
		result.Memories = append(result.Memories, memory)
	}
	return nil
}

// recallPriors returns the chat's prior memories nearest the window's text: its query embedding is the mean of its
// chunks' embeddings, from one call, and only the vector reaches the caller.
func recallPriors(ctx context.Context, models *llm.Gateway, w Window, texts []sensitive.Text, recall ContextFn) ([]Prior,
	error) {
	vectors, err := models.Embed(ctx, call(w, "query"), splitTextChunks(texts))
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

// resolve is a memory the gateway kept, under stored identities: messages at their revisions, senders as sender
// refs, prior memories and calendar entries by id. It spans its cited messages' send times as the call showed them,
// cut to llm.InstantUnit, and ends one InstantUnit after the last, exclusive.
func (p plan) resolve(a llm.ExtractMemory) Memory {
	source := func(ref string) Source {
		m := p.messages[ref]
		return Source{Message: m.id, Revision: m.revision}
	}
	memory := Memory{Content: a.Content, Speaker: p.participants.stored[a.SpeakerRef],
		Subject: p.participants.stored[a.SubjectRef]}
	for i, ref := range a.SourceRefIDs {
		memory.Sources = append(memory.Sources, source(ref))
		at := p.messages[ref].sentAt.UTC().Truncate(llm.InstantUnit)
		if i == 0 || at.Before(memory.SourceStart) {
			memory.SourceStart = at
		}
		if end := at.Add(llm.InstantUnit); i == 0 || end.After(memory.SourceEnd) {
			memory.SourceEnd = end
		}
	}
	for _, ref := range a.SupersedesIDs {
		memory.Supersedes = append(memory.Supersedes, p.memories[ref])
	}
	for _, e := range a.Calendar {
		entry := Entry{Kind: e.Kind, Previous: p.calendar[e.PreviousEntryID], FromDate: e.FromDate, ToDate: e.ToDate,
			FromAt: e.FromAt, ToAt: e.ToAt, TimeZone: e.TimeZone}
		if e.TimeZoneSourceRefID != "" {
			entry.TimeZoneSource = source(e.TimeZoneSourceRefID)
		}
		memory.Calendar = append(memory.Calendar, entry)
	}
	return memory
}
