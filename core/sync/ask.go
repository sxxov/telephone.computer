package sync

import (
	"context"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/types/known/timestamppb"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/store"
	"telephone.computer/shared/refusal"
)

// Ask asks our server for options for the message req names from the user's own words, in the Space the chat is viewed
// in (store.Spaces.FindViewSpace), and answers them to the caller alone (C104): nothing of the answer is written to
// core.sqlite or reaches a timeline row. It asks nothing, and answers why, for a view whose Space no longer holds the
// chat, or that the held state shows unpaid (SP-8, C153). A message the server could make no options for is sent
// nothing and answered with none, as the server answers a change that raced it: one deleted or answered by the user
// since its row was drawn, and one the server never flagged as needing a reply (store.Store.FindReplyTarget). The
// server's quota refusal (ResourceExhausted, with the time to the period's end in Retry-After) answers MonthSpent with
// that end, so the sheet reads no error. A refusal of the chat (PermissionDenied) reads the state again and answers
// Unshared once it no longer holds the chat (refreshViewHolds). It asks once, and any other failure is its error, which
// never carries the words.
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
	res, err := s.askOptions(ctx, space.SpaceRef, req.ChatKey, target, req.Words)
	if connect.CodeOf(err) == connect.CodePermissionDenied {
		holds, refreshed := s.refreshViewHolds(ctx, req.SpaceKey, req.ChatKey)
		switch {
		case refreshed != nil:
			return nil, refreshed
		case !holds:
			return &corev1.AskResponse{Answer: &corev1.AskResponse_Unshared_{Unshared: &corev1.AskResponse_Unshared{}}},
				nil
		}
	}
	return res, err
}

// refreshViewHolds reads the state again and reports whether its view keyed viewKey still holds the chat keyed chatKey
// (store.Spaces.FindViewSpace). Ask asks it once our server refused the chat (PermissionDenied), as Get's refusal reads
// the state again (fetchWindowReplies): the held state may be behind the server's, and a refusal alone is no proof of
// an unassign, so only a new state that no longer holds the chat makes Ask answer Unshared and the sheet end (C12). It
// fails as the read does, which Ask then answers in the refusal's place.
func (s *Sync) refreshViewHolds(ctx context.Context, viewKey, chatKey string) (bool, error) {
	if _, err := s.RefreshState(ctx); err != nil {
		return false, err
	}
	held, _, err := s.readHeldState(ctx)
	if err != nil {
		return false, err
	}
	return store.NewSpaces(held).FindViewSpace(viewKey, chatKey, time.Now()).Holds, nil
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
	answer := &corev1.AskResponse_Options{Options: make([]*corev1.ReplyOption, len(options))}
	for i, option := range options {
		answer.Options[i] = store.BuildReplyOption(option.GetText(), option.GetMemoryIds(), space.Name)
	}
	return &corev1.AskResponse{Answer: &corev1.AskResponse_Options_{Options: answer}}, nil
}
