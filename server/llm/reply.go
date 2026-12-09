package llm

import (
	"context"
	"strings"

	"telephone.computer/shared/sensitive"
)

// generate_suggestion (C104, SU-1): one target message and its context in, up to ReplyOptionsMax reply options
// out, each a different approach. Ported from v1's server/common/llm/suggestions.ts; the call offers no context tools
// (C32), so everything the model reads is in its input.

// ReplyOptionsInput is one generate_suggestion call's input, v1's fields. The caller quotes each message and memory as
// data, so its text cannot read as an instruction: a message as <message sender="…" time="…">text</message> and a
// memory as <memory speaker="…" time="…">text</memory>, the speaker a label for where it was stated and the time when.
type ReplyOptionsInput struct {
	// ReplyLanguage names the language the options are written in.
	ReplyLanguage string
	// Target is the message the options reply to.
	Target sensitive.Text
	// RecentMessages are the chat's messages just before the target, oldest first.
	RecentMessages []sensitive.Text
	// ObservedReplies are the replies the target already has, which no option repeats.
	ObservedReplies []sensitive.Text
	// Memories are what the options may draw on, each quoted as the type's doc says.
	Memories []sensitive.Text
}

// ReplyOption is one reply as the model wrote it, trimmed: the model's text, which the cache keeps as it keeps a
// memory's.
type ReplyOption struct {
	Text string
}

// WriteReplyOptions asks generate_suggestion for a target's reply options, in the answer's order. Repeats are folded
// away and the set is never padded, so it may hold fewer than ReplyOptionsMax.
func (g *Gateway) WriteReplyOptions(ctx context.Context, call Call, input ReplyOptionsInput) ([]ReplyOption, error) {
	user, err := encodeReplyOptions(input)
	if err != nil {
		return nil, err
	}
	var options []ReplyOption
	err = g.askStructuredResponse(ctx, call, GenerateSuggestion, findPrompt(GenerateSuggestion).text, user, func(raw []byte) bool {
		var ok bool
		options, ok = parseReplyOptionsAnswer(raw)
		return ok
	})
	if err != nil {
		return nil, err
	}
	return options, nil
}

// foldReplyOption is what two options that are the same reply share: their text with case and white space folded.
func foldReplyOption(text string) string {
	return strings.Join(strings.Fields(strings.ToLower(text)), " ")
}

// HasReplyMarker says whether a reply's text holds marker, both folded as two same replies are, which is how the evals
// find a fact or an injected instruction in an option. It answers a fact, not the folded text: a function the package
// exports may not hand back what an answer held.
func HasReplyMarker(text, marker string) bool {
	return strings.Contains(foldReplyOption(text), foldReplyOption(marker))
}
