package llm

import "context"

// classify_replyability (SU-1, C47): one call classifies every incoming message of a window that ingest lists as a
// target, with the window's messages as context. Ported from v1's server/common/llm/replyability.ts.

// ClassifyInput is one classify_replyability call's input, named by refs as an extraction's is.
type ClassifyInput struct {
	Participants []Participant
	Messages     []Message
	// Targets are the refs of the incoming messages to classify; the other messages are context.
	Targets []string
}

// ClassifyOutput is the model's answer: one entry per target, by the ref the input gave it. Ingest keeps the answers
// for its own targets, once each.
type ClassifyOutput struct {
	Targets []Classified
}

// Classified is one answer.
type Classified struct {
	ID        string
	Replyable bool
}

// Classify asks classify_replyability which targets deserve a reply.
func (g *Gateway) Classify(ctx context.Context, call Call, input ClassifyInput) (ClassifyOutput, error) {
	user, err := wireClassify(input)
	if err != nil {
		return ClassifyOutput{}, err
	}
	var out ClassifyOutput
	err = g.structured(ctx, call, ClassifyReplyability, user, func(answer []byte) bool {
		var ok bool
		out, ok = parseClassify(answer)
		return ok
	})
	return out, err
}

// Answers is what one classify_replyability answer says of its call's targets.
type Answers struct {
	// Replyable is each answered target's first answer, by ref.
	Replyable map[string]bool
	// Foreign counts answers naming no target: an outgoing or context message, or an invented id. Duplicate counts
	// repeated answers for one target; Unanswered, targets with none.
	Foreign, Duplicate, Unanswered int
}

// CheckReplyability keeps out's answers for targets, once each, and counts the rest.
func CheckReplyability(out ClassifyOutput, targets []string) Answers {
	answers := Answers{Replyable: map[string]bool{}}
	asked := map[string]bool{}
	for _, ref := range targets {
		asked[ref] = true
	}
	for _, answer := range out.Targets {
		_, answered := answers.Replyable[answer.ID]
		switch {
		case !asked[answer.ID]:
			answers.Foreign++
		case answered:
			answers.Duplicate++
		default:
			answers.Replyable[answer.ID] = answer.Replyable
		}
	}
	answers.Unanswered = len(asked) - len(answers.Replyable)
	return answers
}
