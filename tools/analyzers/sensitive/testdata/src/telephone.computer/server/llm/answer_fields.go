package llm

import (
	"context"

	"telephone.computer/shared/sensitive"
)

type fieldAnswer struct {
	Items map[string][]*fieldAnswerItem
	Mixed [1]fieldAnswerMixed
}

type fieldAnswerItem struct{ Text string }
type fieldAnswerMixed struct{ Text string }

type fieldAnswerWrapper struct{ Item fieldAnswerItem }

type fieldAnswerScratch struct{ Text string }

func (*Gateway) Classify() (fieldAnswer, error) { return fieldAnswer{}, nil }

func answerFieldStores(g *Gateway, ctx context.Context, text sensitive.Text) {
	answer, _, _ := g.send(ctx, exchange{})
	value := string(answer)
	var wrapper fieldAnswerWrapper
	var item fieldAnswerItem
	item.Text = value
	wrapper.Item = item
	var mixed fieldAnswerMixed
	mixed.Text = revealed(text)         // want `a revealed value goes where it may leave`
	mixed.Text = value + revealed(text) // want `a revealed value goes where it may leave`
	var scratch fieldAnswerScratch
	scratch.Text = value // want `a revealed value goes where it may leave`
}
