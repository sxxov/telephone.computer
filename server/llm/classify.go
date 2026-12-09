package llm

import "context"

// classify_replyability (SU-1, C47): one call classifies every incoming message of a window that ingest lists as a
// target, with the window's messages as context. Ported from v1's server/common/llm/replyability.ts.

// ClassifyInput is one classify_replyability call's input, named by refs as an extraction's is.
type ClassifyInput struct {
	Participants []ExtractParticipant
	Messages     []ExtractMessage
	// Targets are the refs of the incoming messages to classify; the other messages are context.
	Targets []string
}

// ClassifyAnswers is what one classify_replyability answer says of its call's targets: only answers for refs the call
// listed as targets are kept, once each, and the rest are counted.
type ClassifyAnswers struct {
	// Replyable is each answered target's first answer, by ref. A target the answer leaves out has none.
	Replyable map[string]bool
	// Foreign counts answers naming no target: an outgoing or context message, or an invented id. Duplicate counts
	// repeated answers for one target; Unanswered, targets with none.
	Foreign, Duplicate, Unanswered int
}

// classifyEntry is one entry of an answer, by the ref the model wrote.
type classifyEntry struct {
	id        string
	replyable bool
}

// Classify asks classify_replyability which targets deserve a reply.
func (g *Gateway) Classify(ctx context.Context, call Call, input ClassifyInput) (ClassifyAnswers, error) {
	user, err := encodeClassify(input)
	if err != nil {
		return ClassifyAnswers{}, err
	}
	var answer []classifyEntry
	err = g.askStructuredResponse(ctx, call, ClassifyReplyability, findPrompt(ClassifyReplyability).text, user, func(raw []byte) bool {
		var ok bool
		answer, ok = parseClassifyAnswer(raw)
		return ok
	})
	if err != nil {
		return ClassifyAnswers{}, err
	}
	return checkClassifyAnswers(answer, input.Targets), nil
}

// checkClassifyAnswers keeps answer's entries for targets, once each, and counts the rest.
func checkClassifyAnswers(answer []classifyEntry, targets []string) ClassifyAnswers {
	answers := ClassifyAnswers{Replyable: map[string]bool{}}
	asked := map[string]bool{}
	for _, ref := range targets {
		asked[ref] = true
	}
	for _, entry := range answer {
		_, answered := answers.Replyable[entry.id]
		switch {
		case !asked[entry.id]:
			answers.Foreign++
		case answered:
			answers.Duplicate++
		default:
			answers.Replyable[entry.id] = entry.replyable
		}
	}
	answers.Unanswered = len(asked) - len(answers.Replyable)
	return answers
}
