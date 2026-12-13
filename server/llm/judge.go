package llm

import (
	"context"
)

// judge_suggestions: the evals' judge, ported from v1's eval task of the same name. It scores a set of reply options
// against a case's reference notes. Its prompt is the evals', which pass it in, so the bytes they measure by stay
// theirs; the call runs here so that it is made, priced and ledgered as every other call is.

// A judge score runs from JudgeScoreMin, unusable, to JudgeScoreMax, send as written.
const (
	JudgeScoreMin = 1
	JudgeScoreMax = 5
)

// JudgeScores is the judge's reading of one set of options.
type JudgeScores struct {
	// Options holds a score per option, in the options' order.
	Options      []int
	Distinctness int
}

// JudgeReplyOptions asks judge_suggestions, with the evals' instructions, to score options written for input against
// a case's notes. An answer with more scores than options, or a score out of range, is unusable; one with fewer is
// the caller's to grade.
func (g *Gateway) JudgeReplyOptions(ctx context.Context, call Call, instructions string, input ReplyOptionsInput,
	notes string, options []ReplyOption,
) (JudgeScores, error) {
	user, err := encodeJudge(input, notes, options)
	if err != nil {
		return JudgeScores{}, err
	}
	var scores JudgeScores
	err = g.askStructuredResponse(ctx, call, JudgeSuggestions, instructions, user, func(raw []byte) bool {
		var ok bool
		scores, ok = parseJudgeAnswer(raw)
		return ok && len(scores.Options) <= len(options)
	})
	return scores, err
}
