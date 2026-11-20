package sync

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"google.golang.org/protobuf/proto"

	coredb "telephone.computer/core/store/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// Assigned is which chats the memory windows plan and upload, as one state of the server's (GetState, RFC §7.8)
// assigns them: those it funds, every chat under Select All. It carries that state's ETag, which a refused chat is
// held under (refuseChat), and when the answer that named it stops holding, after which Run reads the state again.
// Only an answer of the server's builds one (assignedBy, through Refresh), so no list of a caller's own reaches the
// planner; the zero Assigned assigns nothing, and holds for no time.
type Assigned struct {
	etag string
	// session is the device's session the state was read in: a pass on it once that session has ended uploads nothing.
	session uint64
	// until is the answer's receipt plus its max-age, on the monotonic clock: no change of the device's clock moves it,
	// and it is never stored, so a core that starts again reads the state before its first pass.
	until time.Time
	all   bool
	keys  []string // by chat key, each once
}

// assignedBy is the chats state, under etag, funds (GetStateResponse.funded), as the server decides each upload at the
// time it answered, holding until until: the device keeps no rule of its own of what is paid for.
func assignedBy(state *apiv1.GetStateResponse, etag string, until time.Time) Assigned {
	funded := state.GetFunded()
	return Assigned{etag: etag, until: until, all: funded.GetSelectAll(), keys: funded.GetKeys()}
}

// keys is the chats a assigns, as the planner's queries read them (keySet), every chat's under Select All.
func (s *Sync) keys(ctx context.Context, a Assigned) (string, error) {
	keys := a.keys
	if a.all {
		if err := s.store.Read(ctx, func(q *coredb.Queries) (err error) {
			keys, err = q.ChatKeys(ctx)
			return err
		}); err != nil {
			return "", err
		}
	}
	return keySet(keys)
}

// keySet is keys as the queries read a set of chats: a JSON array, [] for none. Never null, which json_each reads as
// one NULL row, so that key IN it matches nothing and key NOT IN it is true of no chat, and a state that funds none
// would forget nothing.
func keySet(keys []string) (string, error) {
	if keys == nil {
		keys = []string{}
	}
	b, err := json.Marshal(keys)
	return string(b), err
}

// Refresh reads the server's state, naming in If-None-Match the ETag of the state the device holds, keeps a new one in
// core.sqlite, and returns the chats it assigns. A new state forgets, in the same write, the windows and the plan of
// each chat it does not assign, so a chat unassigned, or whose Space is no longer paid for, uploads nothing more. A
// state of another user's than the held one's forgets every window and plan: they are the last user's, and none goes
// to the next user's account. Not Modified is always the held user's: the ETag digests the whole answer, the user id
// among it, so no other user's answer matches it. Either answer holds for the max-age it names, from now, its receipt.
// A read that fails assigns nothing, with the error, so no pass uploads on a state the server may have moved past; signed
// out, the device forgets the state it holds with every window and plan (forget). A state read in a session that ends
// before its write is kept (endSession) keeps nothing, and fails with errSessionEnded.
func (s *Sync) Refresh(ctx context.Context) (Assigned, error) {
	session := s.session.Load()
	held, etag, err := s.held(ctx)
	if err != nil {
		return Assigned{}, err
	}
	state, tag, holds, err := s.client.GetState(ctx, etag)
	until := time.Now().Add(holds)
	switch {
	case errors.Is(err, ErrSignedOut):
		return Assigned{}, errors.Join(err, s.forget(ctx))
	case err != nil:
		return Assigned{}, err
	case state == nil:
		return assignedBy(held, etag, until), nil
	}
	encoded, err := proto.Marshal(state)
	if err != nil {
		return Assigned{}, err
	}
	a := assignedBy(state, tag, until)
	a.session = session
	keys, err := keySet(a.keys)
	if err != nil {
		return Assigned{}, err
	}
	// Before the first read the device holds no user's state, and nothing to forget.
	another := held.GetUserId() != "" && state.GetUserId() != held.GetUserId()
	// Another user's state replaces the last one's, whose Spaces' names are the last user's words: it erases, as forget
	// does, so the WAL keeps none of them.
	write := s.store.Write
	if another {
		write = s.store.Erase
	}
	return a, write(ctx, func(q *coredb.Queries) error {
		// endSession moves the session on before its forget, which this write commits before or reads after.
		if s.session.Load() != session {
			return errSessionEnded
		}
		if another {
			if err := forgetEveryWindow(ctx, q); err != nil {
				return err
			}
		}
		if err := q.SetServerState(ctx, coredb.SetServerStateParams{Etag: tag, State: encoded}); err != nil || a.all ||
			another {
			return err
		}
		if err := q.ForgetUnassignedUploads(ctx, keys); err != nil {
			return err
		}
		return q.ForgetUnassignedPlans(ctx, keys)
	})
}

// held is the state the device holds, and its ETag: an empty state and "" before the first read.
func (s *Sync) held(ctx context.Context) (*apiv1.GetStateResponse, string, error) {
	var rows []coredb.ServerStateRow
	if err := s.store.Read(ctx, func(q *coredb.Queries) (err error) {
		rows, err = q.ServerState(ctx)
		return err
	}); err != nil || len(rows) == 0 {
		return &apiv1.GetStateResponse{}, "", err
	}
	state := &apiv1.GetStateResponse{}
	return state, rows[0].Etag, proto.Unmarshal(rows[0].State, state)
}
