package ingest

import (
	"context"
	"strconv"

	"telephone.computer/server/llm"
	"telephone.computer/shared/sensitive"
)

// Writing a target's reply options (RFC §7.5, "Space memories"), ported from v1's server/common/suggest/generate.ts:
// the target and its bundle (D5) in, generate_suggestion's options out, while the model searches the Space's memories
// through search_memories as often as it needs, at most searchesMax times an answer (SU-4). Like RunPipeline,
// WriteOptions is a pure function of its arguments: its SearchFn is its one way to the Space's memories, so ingest
// imports no search, store or authz.

// WrittenOptions is what an answer wrote: its options, every memory it showed the model, cited or not, in the order
// its refs number them, and how many searches it ran, which count one message each (BI-4).
type WrittenOptions struct {
	Options  []WrittenOption
	Shown    []MemoryKey
	Searches int
}

// WrittenOption is one option: the model's text, and the memories it cites, each one the answer showed, which an
// option's memory ids name (SU-3) and the Sources sheet reads.
type WrittenOption struct {
	Text     sensitive.Text
	Memories []MemoryKey
}

// WriteOptions writes t's reply options, as ask asks when it is not blank (C104's Ask), or as a plain generation. The
// first call requires the model to search, so the Space's memories reach every answer; each later call offers
// search_memories until the answer has run searchesMax searches. Each search embeds the model's query and asks search
// with it, and its memories go back to the model numbered across the answer. A round's searches past the last are
// answered that they are spent, and the call after offers none, so an answer makes 2 to searchesMax+1 calls and ends
// in options. A failed call or search ends the answer with its error, still returning the
// searches it ran, which count, and the memories they showed, but no option.
func WriteOptions(ctx context.Context, models *llm.Gateway, t Target, search SearchFn, ask sensitive.Text) (
	WrittenOptions, error,
) {
	input := quoteTarget(t)
	if !isBlankText(ask) {
		input.Ask = renderAsk(ask)
	}
	var w WrittenOptions
	refs := map[MemoryKey]string{}
	for n := 1; ; n++ {
		switch {
		case n == 1:
			input.Search = llm.SearchRequired
		case w.Searches == searchesMax:
			input.Search = llm.SearchSpent
		default:
			input.Search = llm.SearchOffered
		}
		answer, err := models.WriteReplyOptions(ctx, identifyCall(t.Tenant, t.Key, "options."+strconv.Itoa(n)), input)
		if err != nil {
			return w, err
		}
		if len(answer.Searches) == 0 {
			w.Options = mapCitedRefs(answer.Options, refs)
			return w, nil
		}
		round := llm.SearchRound{Calls: answer.Searches}
		for _, c := range answer.Searches {
			if w.Searches == searchesMax {
				round.Results = append(round.Results, llm.SearchResult{Spent: true})
				continue
			}
			w.Searches++
			found, err := runSearch(ctx, models, t, search, w.Searches, c.Query)
			if err != nil {
				return w, err
			}
			round.Results = append(round.Results, quoteSearchResult(found, refs, &w.Shown))
		}
		input.Rounds = append(input.Rounds, round)
	}
}

// mapCitedRefs names each option's cited refs by the memories refs numbered them for: the gateway admitted only refs
// the answer showed, so each has its memory.
func mapCitedRefs(options []llm.ReplyOption, refs map[MemoryKey]string) []WrittenOption {
	keys := make(map[string]MemoryKey, len(refs))
	for key, ref := range refs {
		keys[ref] = key
	}
	out := make([]WrittenOption, len(options))
	for i, o := range options {
		out[i].Text = o.Text
		for _, ref := range o.Memories {
			out[i].Memories = append(out[i].Memories, keys[ref])
		}
	}
	return out
}
