package llm

import (
	"context"
	"encoding/json"
	"strings"

	"telephone.computer/shared/sensitive"
)

// generate_suggestion (C104, SU-1): one target message and its context in, up to ReplyOptionsMax reply options
// out, each a different approach. Ported from v1's server/common/llm/suggestions.ts. A call may offer search_memories
// (search.go), and its answer is then either the options or the searches the model wants first: the caller runs them
// and calls again with every round so far, so the model reads the Space's memories as its searches show them.

// ReplyOptionsInput is one generate_suggestion call's input: v1's fields, the offer of search_memories and the answer's
// searches so far. The caller quotes each message and memory as data, so its text cannot read as an instruction: a
// message as <message sender="…" time="…">text</message> and a memory as <memory speaker="…" time="…">text</memory>,
// the speaker a label for where it was stated and the time when.
type ReplyOptionsInput struct {
	// ReplyLanguage names the language the options are written in.
	ReplyLanguage string
	// Target is the message the options reply to.
	Target sensitive.Text
	// RecentMessages are the chat's messages just before the target, oldest first.
	RecentMessages []sensitive.Text
	// ObservedReplies are the replies the target already has, which no option repeats.
	ObservedReplies []sensitive.Text
	// Memories are what the options may draw on before any search, each quoted as the type's doc says.
	Memories []sensitive.Text
	// Ask is what the user asked these options to do, in their own words, quoted as <ask>text</ask>; zero for a
	// plain generation.
	Ask sensitive.Text
	// Search is whether the call offers search_memories; Rounds are the answer's searches before it, oldest first,
	// which only a call that lists the tool carries.
	Search SearchOffer
	Rounds []SearchRound
}

// ReplyOption is one reply as the model wrote it, trimmed: the model's text, which the cache keeps as it keeps a
// memory's, so it stays sensitive up to the row that keeps it (ingest.AddOption), and the refs of the memories it
// cites, each one the answer's searches showed, in the answer's order.
type ReplyOption struct {
	Text     sensitive.Text
	Memories []string
}

// ReplyAnswer is what one call answers: its options, or, when the call offered search_memories, the searches the
// model asked for instead, in the answer's order.
type ReplyAnswer struct {
	Options  []ReplyOption
	Searches []SearchCall
}

// WriteReplyOptions asks generate_suggestion for a target's reply options, in the answer's order, or for the searches
// the model wants first. Repeated options are folded away and the set is never padded, so it may hold fewer than
// ReplyOptionsMax. Each option keeps only the refs it cites that input's rounds showed, each once and at most
// ReplyOptionMemoriesMax: a ref the answer never showed names no memory the caller could look up, so it is dropped
// and the option stands, as admitMemories drops one memory and keeps the rest.
func (g *Gateway) WriteReplyOptions(ctx context.Context, call Call, input ReplyOptionsInput) (ReplyAnswer, error) {
	user, err := encodeReplyOptions(input)
	if err != nil {
		return ReplyAnswer{}, err
	}
	rounds, err := encodeSearchRounds(input.Rounds)
	if err != nil {
		return ReplyAnswer{}, err
	}
	var answer ReplyAnswer
	err = g.askResponse(ctx, call, GenerateSuggestion, findPrompt(GenerateSuggestion).text, user, rounds, input.Search, func(output []json.RawMessage) error {
		searches, asked, err := readSearchCalls(output, input.Search)
		if err != nil || asked {
			answer.Searches = searches
			return err
		}
		text, err := readResponsesText(output)
		if err != nil {
			return err
		}
		var ok bool
		if answer.Options, ok = parseReplyOptionsAnswer(text, listShownRefs(input.Rounds)); !ok {
			return buildFailure(InvalidOutput, true, "schema")
		}
		return nil
	})
	if err != nil {
		return ReplyAnswer{}, err
	}
	return answer, nil
}

// listShownRefs is every ref rounds showed the model, a memory shown again by its ref alone included.
func listShownRefs(rounds []SearchRound) map[string]bool {
	shown := map[string]bool{}
	for _, round := range rounds {
		for _, result := range round.Results {
			for _, m := range result.Memories {
				shown[m.Ref] = true
			}
		}
	}
	return shown
}

// foldReplyOption is what two options that are the same reply share: their text with case and white space folded.
func foldReplyOption(text string) string {
	return strings.Join(strings.Fields(strings.ToLower(text)), " ")
}

// HasReplyMarker says whether a reply's text holds marker, both folded as two same replies are, which is how the evals
// find a fact or an injected instruction in an option. It answers a fact, not the folded text: a function the package
// exports may not hand back what an answer held.
func HasReplyMarker(text sensitive.Text, marker string) bool {
	return strings.Contains(foldReplyOption(sensitive.RevealText(text)), foldReplyOption(marker))
}
