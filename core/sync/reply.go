package sync

import (
	"context"
	"errors"
	"maps"
	"slices"
	"time"

	"connectrpc.com/connect"

	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/logging"
)

// replyWindow is a window of a chat's timeline that a screen observes, as its ObserveTimeline names it: the chat,
// the row it opened around ("" for the newest rows) and how many rows it shows.
type replyWindow struct {
	chatKey, anchorKey string
	limit              int64
}

// chatGenerationsMax bounds the Generate calls in flight for one chat: every flagged message in view gets options, but
// a chat opened on many of them asks for a few at a time, newest first (owner, 2026-12-07).
const chatGenerationsMax = 2

// ObserveReplies holds the window of a chat's timeline that a screen observes until the caller calls release. As the
// chat opens, when no other window of it is held, it takes the chat's none marks (store.Store.ClearReplyNone); then it
// asks our server for the flags and options of the window's incoming messages (fetchWindowReplies), returning what that
// ask failed with, and asks for the options of each flagged message that has none (generateReplies), whatever Get
// answered: a flag the phone already held is a miss all the same, and a generation that fails marks it none. A
// foreground (RefreshReplies) and our server's doorbell (RingReplies) ask again for every window held; nothing else
// does, so the core never polls (C92). A failed ask leaves what the phone holds. A core that names no server holds
// nothing, and asks nothing.
func (s *Sync) ObserveReplies(ctx context.Context, chatKey, anchorKey string, limit int64) (release func(), err error) {
	if s.client == nil {
		return func() {}, nil
	}
	w := &replyWindow{chatKey: chatKey, anchorKey: anchorKey, limit: limit}
	windows := <-s.observed
	opened := !slices.ContainsFunc(slices.Collect(maps.Keys(windows)), func(held *replyWindow) bool {
		return held.chatKey == chatKey
	})
	windows[w] = struct{}{}
	s.observed <- windows
	release = func() {
		windows := <-s.observed
		delete(windows, w)
		s.observed <- windows
	}
	if opened {
		if err := s.store.ClearReplyNone(ctx, chatKey); err != nil {
			return release, err
		}
	}
	err = s.fetchWindowReplies(ctx, w)
	s.generateReplies(ctx, chatKey)
	return release, err
}

// RefreshReplies asks our server for the flags and options of every window a screen observes (ObserveReplies), on the
// state the device holds, as the app comes to the foreground, and for the options of each window's flagged messages
// that have none (generateReplies). It fails as the first ask that failed did, after it has asked for every window.
func (s *Sync) RefreshReplies(ctx context.Context) error {
	return s.refreshWindows(ctx, true)
}

// FetchReplies is RefreshReplies away from the foreground: it asks for the flags and options alone, and generates
// none, since no flagged message is in view there, and a generation the OS suspends would fail.
func (s *Sync) FetchReplies(ctx context.Context) error {
	return s.refreshWindows(ctx, false)
}

// refreshWindows asks our server for the flags and options of every window a screen observes, and, when generate is
// set, for the options of each window's flagged messages that have none once its ask has ended, whatever it answered.
func (s *Sync) refreshWindows(ctx context.Context, generate bool) error {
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
		errs = append(errs, s.fetchWindowReplies(ctx, w))
		if generate {
			s.generateReplies(ctx, w.chatKey)
		}
	}
	return errors.Join(errs...)
}

// RingReplies answers our server's doorbell in the foreground, which rings for a change of its own (RFC §7.8): it
// reads the server's state again, which drops the options of what the state no longer lists (RefreshState), and then
// asks for the flags and options of every window a screen observes, and generates the missing ones (RefreshReplies).
func (s *Sync) RingReplies(ctx context.Context) error {
	if s.client == nil {
		return nil
	}
	if _, err := s.RefreshState(ctx); err != nil {
		return err
	}
	return s.RefreshReplies(ctx)
}

// generateReplies asks our server's SuggestionService.Generate, apart from the caller, for the options of each miss
// (store.Store.ListReplyMisses) of the windows a screen observes of the chat keyed chatKey, for All's Space, newest
// first, at most chatGenerationsMax at once for the chat; as each ends it starts the next. It asks nothing about a
// chat no paid Space holds, so nothing of a chat goes up for a Space the held state shows unpaid (C153), and it reads
// that again before each start, so a lapse, an unassign or a sign-out while some wait stops them. Each generation
// ends with the message holding options or marked none until the chat opens again, so none is asked twice in one
// open. Its failures are logged by their class alone.
func (s *Sync) generateReplies(ctx context.Context, chatKey string) {
	ctx = context.WithoutCancel(ctx)
	if err := s.startGenerations(ctx, chatKey); err != nil {
		s.logGenerateFailure(ctx, err)
	}
}

// startGenerations starts a generation (generateReply) for each miss of the chat keyed chatKey that a free place of
// its chatGenerationsMax takes, in listChatMisses' order, skipping those in flight.
func (s *Sync) startGenerations(ctx context.Context, chatKey string) error {
	if len(s.listObservedWindows(chatKey)) == 0 {
		return nil
	}
	session := s.session.Load()
	held, _, err := s.readHeldState(ctx)
	if err != nil {
		return err
	}
	space, paid := store.NewSpaces(held).FindAllViewSpace(chatKey, time.Now())
	if !paid {
		return nil
	}
	generating := <-s.generating
	defer func() { s.generating <- generating }()
	misses, err := s.listChatMisses(ctx, chatKey, space.Key, generating[chatKey])
	if err != nil {
		return err
	}
	for _, target := range misses[:min(len(misses), chatGenerationsMax-len(generating[chatKey]))] {
		generating[chatKey] = append(generating[chatKey], target.ID)
		go s.generateReply(ctx, session, space.Key, chatKey, target)
	}
	return nil
}

// generateReply asks for target's options, keeps the answer (askGenerate), frees its place, and, when the drain goes
// on, starts the next miss's.
func (s *Sync) generateReply(ctx context.Context, session uint64, spaceKey, chatKey string, target store.ReplyTarget) {
	next, err := s.askGenerate(ctx, session, spaceKey, chatKey, target)
	generating := <-s.generating
	generating[chatKey] = slices.DeleteFunc(generating[chatKey], func(id string) bool { return id == target.ID })
	if len(generating[chatKey]) == 0 {
		delete(generating, chatKey)
	}
	s.generating <- generating
	if err != nil {
		s.logGenerateFailure(ctx, err)
	}
	if next {
		s.generateReplies(ctx, chatKey)
	}
}

// askGenerate sends Generate target, a message of the chat keyed chatKey, with its context
// (store.Store.BuildReplyWindow) for the Space keyed spaceKey, and keeps the answer in writeReplies' guarded write
// (store.KeepGeneratedReply): its options, or, for a refusal, a failure or an answer of none, the message's none mark.
// A message changed since it was listed is sent nothing, and marked as a failure is. A failure that is not the target's
// own (anything but FailedPrecondition, the server's "not flagged"), such as a month spent, a chat no longer shared,
// the server down or the session refused, marks every miss waiting behind it as well (listChatMisses, less those in
// flight), so no more of the chat's content goes to a server that has just said no; a refusal of the chat
// (PermissionDenied) then reads the state again, as Get's does (fetchWindowReplies). It reports whether the drain goes
// on: only when the target ended with options or its mark by itself, not when the guard found the session ended or the
// chat no longer held in the Space, whose target stays a miss that asking again would only repeat. It fails as the ask
// or the write did.
func (s *Sync) askGenerate(ctx context.Context, session uint64, spaceKey, chatKey string, target store.ReplyTarget) (
	next bool, err error,
) {
	req, err := s.store.BuildReplyWindow(ctx, chatKey, spaceKey, target)
	if err != nil {
		return false, err
	}
	var answered *apiv1.GenerateResponse
	var asked error
	if req != nil {
		answered, asked = s.client.Generate(ctx, req)
	}
	stop := asked != nil && connect.CodeOf(asked) != connect.CodeFailedPrecondition
	var waiting []store.ReplyTarget
	if stop {
		generating := <-s.generating
		inFlight := slices.Clone(generating[chatKey])
		s.generating <- generating
		if waiting, err = s.listChatMisses(ctx, chatKey, spaceKey, inFlight); err != nil {
			return false, errors.Join(asked, err)
		}
	}
	var ended bool
	err = s.writeReplies(ctx, session, spaceKey, chatKey, func(q *coredb.Queries) (bool, error) {
		ended = true
		replaced, err := store.KeepGeneratedReply(ctx, q, chatKey, spaceKey, target, answered.GetOptions())
		for _, miss := range waiting {
			if err != nil {
				break
			}
			_, err = store.KeepGeneratedReply(ctx, q, chatKey, spaceKey, miss, nil)
		}
		return replaced, err
	})
	if connect.CodeOf(asked) == connect.CodePermissionDenied {
		_, refreshed := s.RefreshState(ctx)
		err = errors.Join(err, refreshed)
	}
	return ended && !stop && err == nil, errors.Join(asked, err)
}

// listChatMisses lists the misses (store.Store.ListReplyMisses) of the windows a screen observes of the chat keyed
// chatKey, for the Space keyed spaceKey, each once and none of inFlight: each window's newest first, window after
// window.
func (s *Sync) listChatMisses(ctx context.Context, chatKey, spaceKey string, inFlight []string) (
	[]store.ReplyTarget, error,
) {
	var misses []store.ReplyTarget
	for _, w := range s.listObservedWindows(chatKey) {
		listed, err := s.store.ListReplyMisses(ctx, chatKey, w.anchorKey, w.limit, spaceKey)
		if err != nil {
			return nil, err
		}
		for _, miss := range listed {
			if !slices.Contains(inFlight, miss.ID) && !slices.ContainsFunc(misses, func(held store.ReplyTarget) bool {
				return held.ID == miss.ID
			}) {
				misses = append(misses, miss)
			}
		}
	}
	return misses, nil
}

// listObservedWindows returns the windows a screen observes of the chat keyed chatKey.
func (s *Sync) listObservedWindows(chatKey string) []*replyWindow {
	windows := <-s.observed
	defer func() { s.observed <- windows }()
	var held []*replyWindow
	for w := range windows {
		if w.chatKey == chatKey {
			held = append(held, w)
		}
	}
	return held
}

// logGenerateFailure logs a failed generation by its class alone: never a word, an id or a count.
func (s *Sync) logGenerateFailure(ctx context.Context, err error) {
	s.log.WarnContext(ctx, "the options of a flagged message could not be generated", logging.Attr.LogErrClass(err))
}

// fetchWindowReplies asks our server's SuggestionService.Get about the incoming messages w shows, for All's Space: the
// first Space holding the chat that the held state shows paid for (store.Spaces.FindAllViewSpace). It asks nothing
// about a chat no paid Space holds, so an unpaid Space, never paid or lapsed, is never asked about and keeps what the
// phone holds of it (C153, BI-6). The answer is kept (store.KeepReplies) in writeReplies' guarded write. A refusal of
// the chat (PermissionDenied) reads the state again, which drops only what the new state no longer lists: the held
// state may be behind the server's, and a refusal alone is no proof of an unassign. Any other failure keeps what the
// phone holds.
func (s *Sync) fetchWindowReplies(ctx context.Context, w *replyWindow) error {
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
