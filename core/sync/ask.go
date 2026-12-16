package sync

import (
	"context"
	"time"

	"google.golang.org/protobuf/types/known/timestamppb"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/store"
	"telephone.computer/shared/refusal"
)

// Ask asks our server for options for the message req names from the user's own words, in the Space the chat is viewed
// in (store.Spaces.FindViewSpace), and answers them to the caller alone (C104): nothing of the answer is written to
// core.sqlite or reaches a timeline row. It asks nothing, and answers why, for a view whose Space no longer holds the
// chat, or that the held state shows unpaid (SP-8, C153). A message the chat no longer holds as its row was drawn is
// sent nothing and answered with no options, as the server answers a change that raced it. The server's quota refusal
// (ResourceExhausted, with the time to the period's end in Retry-After) answers MonthSpent with that end, so the sheet
// reads no error. It asks once, and any other failure is its error, which never carries the words.
func (s *Sync) Ask(ctx context.Context, req *corev1.AskRequest) (*corev1.AskResponse, error) {
	if s.client == nil {
		return nil, ErrNoServer
	}
	held, _, err := s.readHeldState(ctx)
	if err != nil {
		return nil, err
	}
	space := store.NewSpaces(held).FindViewSpace(req.SpaceKey, req.ChatKey, time.Now())
	switch {
	case !space.Holds:
		return &corev1.AskResponse{Answer: &corev1.AskResponse_Unshared_{Unshared: &corev1.AskResponse_Unshared{}}}, nil
	case !space.Paid:
		return &corev1.AskResponse{Answer: &corev1.AskResponse_Unpaid_{Unpaid: &corev1.AskResponse_Unpaid{}}}, nil
	}
	target, found, err := s.store.FindReplyTarget(ctx, req.ChatKey, req.MessageKey)
	if err != nil || !found {
		return &corev1.AskResponse{Answer: &corev1.AskResponse_Options_{Options: &corev1.AskResponse_Options{}}}, err
	}
	return s.askOptions(ctx, space.SpaceRef, req.ChatKey, target, req.Words)
}

// askOptions sends Ask target, a message of the chat keyed chatKey, with words, for space (Client.AskOptions), and
// answers its options with the Space's name, or MonthSpent for the server's quota refusal: ResourceExhausted that names
// in Retry-After when the period ends. A ResourceExhausted that names no end, and any other refusal, is its error.
func (s *Sync) askOptions(ctx context.Context, space store.SpaceRef, chatKey string, target store.ReplyTarget,
	words string,
) (*corev1.AskResponse, error) {
	options, _, err := s.client.AskOptions(ctx, space.Key, chatKey, target, words)
	if after, spent := refusal.FindExhaustedRetry(err); spent {
		return &corev1.AskResponse{Answer: &corev1.AskResponse_MonthSpent_{MonthSpent: &corev1.AskResponse_MonthSpent{
			PeriodEndsAt: timestamppb.New(time.Now().Add(after))}}}, nil
	}
	if err != nil {
		return nil, err
	}
	answer := &corev1.AskResponse_Options{}
	for _, option := range options {
		answer.Options = append(answer.Options, &corev1.ReplyOption{Text: option.GetText(),
			MemoryCount: uint32(len(option.GetMemoryIds())), SpaceName: space.Name})
	}
	return &corev1.AskResponse{Answer: &corev1.AskResponse_Options_{Options: answer}}, nil
}
