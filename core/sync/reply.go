package sync

import (
	"context"
	"errors"
	"time"

	"connectrpc.com/connect"

	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// replyWindow is a window of a chat's timeline that a screen observes, as its ObserveTimeline names it: the chat,
// the row it opened around ("" for the newest rows) and how many rows it shows.
type replyWindow struct {
	chatKey, anchorKey string
	limit              int64
}

// ObserveReplies holds the window of a chat's timeline that a screen observes until the caller calls release, and asks
// our server for the flags and options of its incoming messages, as the chat opens (fetchReplies), returning what
// that ask failed with. A foreground (RefreshReplies) and our server's doorbell (RingReplies) ask again for every
// window held; nothing else does, so the core never polls (C92). A failed ask leaves what the phone holds. A core that
// names no server holds nothing, and asks nothing.
func (s *Sync) ObserveReplies(ctx context.Context, chatKey, anchorKey string, limit int64) (release func(), err error) {
	if s.client == nil {
		return func() {}, nil
	}
	w := &replyWindow{chatKey: chatKey, anchorKey: anchorKey, limit: limit}
	windows := <-s.observed
	windows[w] = struct{}{}
	s.observed <- windows
	return func() {
		windows := <-s.observed
		delete(windows, w)
		s.observed <- windows
	}, s.fetchReplies(ctx, w)
}

// RefreshReplies asks our server for the flags and options of every window a screen observes (ObserveReplies), on the
// state the device holds, as the app comes to the foreground. It fails as the first ask that failed did, after it has
// asked for every window.
func (s *Sync) RefreshReplies(ctx context.Context) error {
	if s.client == nil {
		return nil
	}
	windows := <-s.observed
	held := make([]*replyWindow, 0, len(windows))
	for w := range windows {
		held = append(held, w)
	}
	s.observed <- windows
	var errs []error
	for _, w := range held {
		errs = append(errs, s.fetchReplies(ctx, w))
	}
	return errors.Join(errs...)
}

// RingReplies answers our server's doorbell, which rings for a change of its own (RFC §7.8): it reads the server's
// state again, which drops the options of what the state no longer lists (RefreshState), and then asks for the flags
// and options of every window a screen observes (RefreshReplies).
func (s *Sync) RingReplies(ctx context.Context) error {
	if s.client == nil {
		return nil
	}
	if _, err := s.RefreshState(ctx); err != nil {
		return err
	}
	return s.RefreshReplies(ctx)
}

// fetchReplies asks our server's SuggestionService.Get about the incoming messages w shows, for All's Space: the first
// Space holding the chat that the held state shows paid for (store.Spaces.FindAllViewSpace). It asks nothing about a
// chat no paid Space holds, so an unpaid Space, never paid or lapsed, is never asked about and keeps what the phone
// holds of it (C153, BI-6). The answer is kept (store.KeepReplies) in writeReplies' guarded write. A refusal of the
// chat (PermissionDenied) reads the state again, which drops only what the new state no longer lists: the held state
// may be behind the server's, and a refusal alone is no proof of an unassign. Any other failure keeps what the phone
// holds.
func (s *Sync) fetchReplies(ctx context.Context, w *replyWindow) error {
	session := s.session.Load()
	held, _, err := s.readHeldState(ctx)
	if err != nil {
		return err
	}
	space, paid := store.NewSpaces(held).FindAllViewSpace(w.chatKey, time.Now())
	if !paid {
		return nil
	}
	asked, err := s.store.ListReplyTargets(ctx, w.chatKey, w.anchorKey, w.limit)
	if err != nil || len(asked) == 0 {
		return err
	}
	ids := make([]string, len(asked))
	for i, target := range asked {
		ids[i] = target.ID
	}
	answered, err := s.client.Get(ctx, &apiv1.SuggestionServiceGetRequest{SpaceId: space.Key, ChatKey: w.chatKey,
		MessageIds: ids})
	switch {
	case connect.CodeOf(err) == connect.CodePermissionDenied:
		_, err := s.RefreshState(ctx)
		return err
	case err != nil:
		return err
	}
	return s.writeReplies(ctx, session, space.Key, w.chatKey, func(q *coredb.Queries) (bool, error) {
		return store.KeepReplies(ctx, q, w.chatKey, space.Key, asked, answered.GetMessages())
	})
}

// writeReplies commits keep, a change to what the phone holds of a chat's suggestions in a Space that reports whether
// it dropped or replaced held options, in a write that erases when it did (Store.WriteOrErase). The write first checks
// that session, the one the server was asked in, still stands, and that the held state still lists the chat in the
// Space; otherwise it changes nothing. So a state read while the ask was in flight, which dropped the Space's options
// of the chat, is never undone by an answer from before it (C12).
func (s *Sync) writeReplies(ctx context.Context, session uint64, spaceKey, chatKey string,
	keep func(*coredb.Queries) (bool, error),
) error {
	return s.store.WriteOrErase(ctx, func(q *coredb.Queries) (bool, error) {
		// endSession moves the session on before its forget, which this write commits before or reads after.
		if s.session.Load() != session {
			return false, errSessionEnded
		}
		state, _, err := store.ReadHeldState(ctx, q)
		if err != nil || !store.NewSpaces(state).HoldsChat(spaceKey, chatKey) {
			return false, err
		}
		return keep(q)
	})
}
