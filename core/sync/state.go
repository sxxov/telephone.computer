package sync

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"google.golang.org/protobuf/proto"

	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// AssignedState is which chats the memory windows plan and upload, as one state of the server's (GetState, RFC §7.8)
// assigns them: those it funds, every chat under Select All. It carries that state's ETag, which a refused chat is held
// under (refuseChat), and when the answer that named it stops holding, after which Run reads the state again. Only an
// answer of the server's builds one (buildAssigned, through RefreshState), so no list of a caller's own reaches the
// planner; the zero AssignedState assigns nothing, and holds for no time.
type AssignedState struct {
	etag string
	// session is the device's session the state was read in: a pass on it once that session has ended uploads nothing.
	session uint64
	// until is the answer's receipt plus its max-age, on the monotonic clock: no change of the device's clock moves it,
	// and it is never stored, so a core that starts again reads the state before its first pass.
	until  time.Time
	funded store.Funded
}

// buildAssigned takes the chats state funds (GetStateResponse.funded) as the server decided them when it answered: the
// device keeps no rule of its own of what is paid for.
func buildAssigned(state *apiv1.GetStateResponse, etag string, until time.Time) AssignedState {
	return AssignedState{etag: etag, until: until, funded: store.NewFunded(state)}
}

// readAssignedStateKeys reads the chats a assigns as the planner's queries take them (encodeKeySet), every chat's under
// Select All.
func (s *Sync) readAssignedStateKeys(ctx context.Context, a AssignedState) (string, error) {
	var keys []string
	if err := s.store.Read(ctx, func(q *coredb.Queries) (err error) {
		keys, err = a.funded.ListKeys(ctx, q)
		return err
	}); err != nil {
		return "", err
	}
	return encodeKeySet(keys)
}

// encodeKeySet returns keys as the queries read a set of chats: a JSON array, [] for none. Never null, which json_each
// reads as one NULL row, so that key IN it matches nothing and key NOT IN it is true of no chat, and a state that funds
// none would forget nothing.
func encodeKeySet(keys []string) (string, error) {
	if keys == nil {
		keys = []string{}
	}
	b, err := json.Marshal(keys)
	return string(b), err
}

// RefreshState reads the server's state, naming in If-None-Match the ETag of the state the device holds, keeps a new
// one in core.sqlite, and returns the chats it assigns. A new state forgets, in the same write, the windows and the
// plan of each chat it does not assign, so a chat unassigned, or whose Space is no longer paid for, uploads nothing
// more; and drops the held options of each chat it no longer lists in their Space, and of each Space it no longer
// lists, paid or not (store.DropUnlistedReplyOptions). Not Modified drops nothing, nor does a state that is absent. A state of another user's than the held one's forgets every window and plan: they are the last user's, and none
// goes to the next user's account. Not Modified is always the held user's: the ETag digests the whole answer, the user
// id among it, so no other user's answer matches it. Either answer holds for the max-age it names, from now, its
// receipt. A read that fails assigns nothing, with the error, so no pass uploads on a state the server may have moved
// past; signed out, the device forgets the state it holds with every window and plan (forgetSession). A state read in a
// session that ends before its write is kept (endSession) keeps nothing, and fails with errSessionEnded.
func (s *Sync) RefreshState(ctx context.Context) (AssignedState, error) {
	session := s.session.Load()
	held, etag, err := s.readHeldState(ctx)
	if err != nil {
		return AssignedState{}, err
	}
	state, tag, holds, err := s.client.FetchState(ctx, etag)
	until := time.Now().Add(holds)
	switch {
	case errors.Is(err, ErrSignedOut):
		return AssignedState{}, errors.Join(err, s.forgetSession(ctx))
	case err != nil:
		return AssignedState{}, err
	case state == nil:
		return buildAssigned(held, etag, until), nil
	}
	encoded, err := proto.Marshal(state)
	if err != nil {
		return AssignedState{}, err
	}
	a := buildAssigned(state, tag, until)
	a.session = session
	// Before the first read the device holds no user's state, and nothing to forget.
	another := held.GetUserId() != "" && state.GetUserId() != held.GetUserId()
	spaces := store.NewSpaces(state)
	dropping, err := s.holdsUnlistedReplyOptions(ctx, spaces)
	if err != nil {
		return AssignedState{}, err
	}
	// Another user's state replaces the last one's, whose Spaces' names are the last user's words, and a state that
	// unlists a chat drops options that may echo other members' memories: either erases, as forget does, so the WAL
	// keeps none of them.
	write := s.store.Write
	if another || dropping {
		write = s.store.Erase
	}
	return a, write(ctx, func(q *coredb.Queries) error {
		// endSession moves the session on before its forget, which this write commits before or reads after.
		if s.session.Load() != session {
			return errSessionEnded
		}
		if another {
			if err := forgetSessionWindows(ctx, q); err != nil {
				return err
			}
		}
		if err := q.SetServerState(ctx, coredb.SetServerStateParams{Etag: tag, State: encoded}); err != nil {
			return err
		}
		if err := store.DropUnlistedReplyOptions(ctx, q, spaces); err != nil || a.funded.Every() || another {
			return err
		}
		chats, err := a.funded.ListKeys(ctx, q)
		if err != nil {
			return err
		}
		keys, err := encodeKeySet(chats)
		if err != nil {
			return err
		}
		if err := q.ForgetUnassignedUploads(ctx, keys); err != nil {
			return err
		}
		return q.ForgetUnassignedPlans(ctx, keys)
	})
}

func (s *Sync) readHeldState(ctx context.Context) (state *apiv1.GetStateResponse, etag string, err error) {
	err = s.store.Read(ctx, func(q *coredb.Queries) (err error) {
		state, etag, err = store.ReadHeldState(ctx, q)
		return err
	})
	if state == nil {
		state = &apiv1.GetStateResponse{}
	}
	return state, etag, err
}

func (s *Sync) holdsUnlistedReplyOptions(ctx context.Context, spaces store.Spaces) (held bool, err error) {
	err = s.store.Read(ctx, func(q *coredb.Queries) (err error) {
		held, err = store.HoldsUnlistedReplyOptions(ctx, q, spaces)
		return err
	})
	return held, err
}
