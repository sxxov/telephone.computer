package ingest

import (
	"context"
	"strconv"

	"telephone.computer/server/llm"
)

// Writing a target's reply options (RFC §7.5, "Space memories"), ported from v1's server/common/suggest/generate.ts:
// the target and its bundle (D5) in, generate_suggestion's options out, while the model searches the Space's memories
// through search_memories as often as it needs, at most searchesMax times an answer (SU-4). Like RunPipeline,
// WriteOptions is a pure function of its arguments: its SearchFn is its one way to the Space's memories, so ingest
// imports no search, store or authz.

// WrittenOptions is what an answer wrote: its options, every memory it showed the model, cited or not, in the order
// its refs number them, and how many searches it ran, which count one message each (BI-4).
type WrittenOptions struct {
	Options  []ReplyOption
	Shown    []MemoryKey
	Searches int
}

// ReplyOption is one option as the model wrote it, which the cache keeps as it keeps a memory's content.
type ReplyOption struct {
	Text string
}

// WriteOptions writes t's reply options. Each call offers the model search_memories until the answer has run
// searchesMax searches; each search embeds the model's query and asks search with it, and its memories go back to the
// model numbered across the answer. A round's searches past the last are answered that they are spent, and the call
// after offers none, so an answer makes at most searchesMax+1 calls and ends in options. A failed call or search ends
// the answer with its error, still returning the searches it ran, which count, and the memories they showed, but no
// option.
func WriteOptions(ctx context.Context, models *llm.Gateway, t Target, search SearchFn) (WrittenOptions, error) {
	input := quoteTarget(t)
	var w WrittenOptions
	refs := map[MemoryKey]string{}
	for n := 1; ; n++ {
		input.Search = llm.SearchOffered
		if w.Searches == searchesMax {
			input.Search = llm.SearchSpent
		}
		answer, err := models.WriteReplyOptions(ctx, identifyCall(t.Tenant, t.Key, "options."+strconv.Itoa(n)), input)
		if err != nil {
			return w, err
		}
		if len(answer.Searches) == 0 {
			for _, o := range answer.Options {
				w.Options = append(w.Options, ReplyOption{Text: o.Text})
			}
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
