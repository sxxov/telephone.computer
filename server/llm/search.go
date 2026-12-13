package llm

import (
	"encoding/json"
	"unicode/utf8"

	"telephone.computer/shared/sensitive"
)

// search_memories, generate_suggestion's one tool (RFC §7.5, "Space memories"): the model asks to search the Space's
// memories with a query of its own, the caller runs each search on the server and answers the memories it showed, and
// the model is called again with every search so far. The device is asked nothing (D5). Each call is a whole request:
// store is false, so the provider keeps no conversation between them.

const (
	searchToolName = "search_memories"
	// searchQueryMax bounds a query, in characters: the few words a memory would contain, never a passage.
	searchQueryMax = 200
	// searchSpentCode is what a call past the answer's last search is answered with.
	searchSpentCode = "searches_spent"
)

// SearchOffer is whether a generate_suggestion call offers search_memories.
type SearchOffer int

const (
	// SearchNone offers no tool: the model reads only its input.
	SearchNone SearchOffer = iota
	// SearchOffered lets the model answer with searches instead of options.
	SearchOffered
	// SearchRequired has the model answer with searches alone, so the Space's memories reach every answer: an answer's
	// first call, since a model left to choose often answered without searching (proposal 0047's amendment).
	SearchRequired
	// SearchSpent lists the tool, since earlier calls of the answer used it, but lets the model call it no more, so
	// it answers options.
	SearchSpent
)

// SearchCall is one search the model asked for: the call's id, which its result answers, and its query, which can
// echo the target, so it is content.
type SearchCall struct {
	ID    string
	Query sensitive.Text
}

// SearchMemory is one memory a search shows the model, by the ref the answer numbers it with, and quoted as
// ReplyOptionsInput's memories are. Memory is zero for one an earlier search of the answer showed: the result names it
// by its ref alone.
type SearchMemory struct {
	Ref    string
	Memory sensitive.Text
}

// SearchResult answers one SearchCall: the memories it showed, or that the answer's searches are spent.
type SearchResult struct {
	Memories []SearchMemory
	Spent    bool
}

// SearchRound is one answer's searches and what each was answered: Results[i] answers Calls[i].
type SearchRound struct {
	Calls   []SearchCall
	Results []SearchResult
}

// searchTool is a function tool as the Responses API declares one.
type searchTool struct {
	Type        string       `json:"type"`
	Name        string       `json:"name"`
	Description string       `json:"description"`
	Parameters  schemaObject `json:"parameters"`
	Strict      bool         `json:"strict"`
}

func buildSearchTools() []searchTool {
	return []searchTool{{
		Type: "function", Name: searchToolName,
		Description: "Searches the memories of the user's Space, from every chat its members share with it, for what " +
			"the query's words are about. Returns the matching memories as {id, memory}; a memory an earlier search " +
			"showed is listed by its id alone.",
		Parameters: buildClosedSchema(schemaObject{
			{"query", schemaObject{{"type", "string"}, {"minLength", 1}, {"maxLength", searchQueryMax}}},
		}),
		Strict: true,
	}}
}

// The rounds as the model reads them again: each search the model asked for, as a function call item, then each
// result, as its output.
type (
	wireSearchCall struct {
		Type      string `json:"type"`
		CallID    string `json:"call_id"`
		Name      string `json:"name"`
		Arguments string `json:"arguments"`
	}
	wireSearchOutput struct {
		Type   string `json:"type"`
		CallID string `json:"call_id"`
		Output string `json:"output"`
	}
	wireSearchArguments struct {
		Query string `json:"query"`
	}
	wireSearchFound struct {
		Memories []wireSearchMemory `json:"memories"`
	}
	wireSearchMemory struct {
		ID     string `json:"id"`
		Memory string `json:"memory,omitempty"`
	}
	wireSearchSpent struct {
		Error string `json:"error"`
	}
)

// encodeSearchRounds writes rounds as input items, each round's calls before their outputs.
func encodeSearchRounds(rounds []SearchRound) ([]any, error) {
	var items []any
	for _, round := range rounds {
		for _, c := range round.Calls {
			arguments, err := encode(wireSearchArguments{Query: sensitive.RevealText(c.Query)})
			if err != nil {
				return nil, err
			}
			items = append(items, wireSearchCall{Type: "function_call", CallID: c.ID, Name: searchToolName,
				Arguments: string(arguments)})
		}
		for i, result := range round.Results {
			output, err := encodeSearchResult(result)
			if err != nil {
				return nil, err
			}
			items = append(items, wireSearchOutput{Type: "function_call_output", CallID: round.Calls[i].ID,
				Output: string(output)})
		}
	}
	return items, nil
}

func encodeSearchResult(result SearchResult) ([]byte, error) {
	if result.Spent {
		return encode(wireSearchSpent{Error: searchSpentCode})
	}
	memories := make([]wireSearchMemory, len(result.Memories))
	for i, m := range result.Memories {
		memories[i] = wireSearchMemory{ID: m.Ref, Memory: sensitive.RevealText(m.Memory)}
	}
	return encode(wireSearchFound{Memories: memories})
}

// searchCallItem is a function call output item, as far as a search's is read.
type searchCallItem struct {
	Type      string `json:"type"`
	CallID    string `json:"call_id"`
	Name      string `json:"name"`
	Arguments string `json:"arguments"`
}

// readSearchCalls returns the searches an answer's output asks for, and whether it asks for any. An answer that calls
// a function the call did not offer, calls search_memories off its schema, or asks for no search when the call
// required one, is unusable.
func readSearchCalls(output []json.RawMessage, offer SearchOffer) ([]SearchCall, bool, error) {
	var calls []SearchCall
	for _, raw := range output {
		var item searchCallItem
		if json.Unmarshal(raw, &item) != nil {
			return nil, false, buildFailure(InvalidOutput, true, "output_item")
		}
		if item.Type != "function_call" {
			continue
		}
		c, ok := parseSearchCall(item)
		if offer != SearchOffered && offer != SearchRequired || !ok {
			return nil, false, buildFailure(InvalidOutput, true, "tool_call")
		}
		calls = append(calls, c)
	}
	if offer == SearchRequired && len(calls) == 0 {
		return nil, false, buildFailure(InvalidOutput, true, "tool_call")
	}
	return calls, len(calls) > 0, nil
}

// parseSearchCall reads one search an answer asks for: a call of search_memories with an id and a bounded query, and
// no other argument.
func parseSearchCall(item searchCallItem) (SearchCall, bool) {
	n := utf8.RuneCountInString(item.CallID)
	if item.Name != searchToolName || n == 0 || n > RefLengthMax {
		return SearchCall{}, false
	}
	m, ok := decodeAnswerMembers(json.RawMessage(item.Arguments), "query")
	if !ok {
		return SearchCall{}, false
	}
	query, ok := decodeAnswerText(m["query"], 1, searchQueryMax)
	if !ok {
		return SearchCall{}, false
	}
	return SearchCall{ID: item.CallID, Query: sensitive.NewText(query)}, true
}
