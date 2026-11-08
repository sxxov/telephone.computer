package sync

import (
	"context"
	"encoding/json"
	"errors"

	"google.golang.org/protobuf/proto"

	coredb "telephone.computer/core/store/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// Assigned is which chats the memory windows plan and upload, as one state of the server's (GetState, RFC §7.8)
// assigns them: those it funds, every chat under Select All. It carries that state's ETag, which a refused chat is
// held under (refuseChat). Only an answer of the server's builds one (assignedBy, through Refresh), so no list of a
// caller's own reaches the planner; the zero Assigned assigns nothing.
type Assigned struct {
	etag string
	all  bool
	keys []string // by chat key, each once
}

// assignedBy is the chats state, under etag, funds (GetStateResponse.funded), as the server decides each upload at the
// time it answered: the device keeps no rule of its own of what is paid for.
func assignedBy(state *apiv1.GetStateResponse, etag string) Assigned {
	funded := state.GetFunded()
	return Assigned{etag: etag, all: funded.GetSelectAll(), keys: funded.GetKeys()}
}

// keys is the chats a assigns, as the planner's queries read them: a JSON array of chat keys, every chat's under
// Select All.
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
	b, err := json.Marshal(keys)
	return string(b), err
}

// Refresh reads the server's state, naming in If-None-Match the ETag of the state the device holds, keeps a new one in
// core.sqlite, and returns the chats it assigns. A new state forgets, in the same write, the windows and the plan of
// each chat it does not assign, so a chat unassigned, or whose Space is no longer paid for, uploads nothing more. A
// state of another user's than the held one's forgets every window and plan: they are the last user's, and none goes
// to the next user's account. Not Modified is always the held user's: the ETag digests the whole answer, the user id
// among it, so no other user's answer matches it. A read that fails returns the chats the state the device holds
// assigns, with the error; signed out, the device forgets that state with every window and plan (signedOut).
func (s *Sync) Refresh(ctx context.Context) (Assigned, error) {
	held, etag, err := s.held(ctx)
	if err != nil {
		return Assigned{}, err
	}
	state, tag, err := s.client.GetState(ctx, etag)
	switch {
	case errors.Is(err, ErrSignedOut):
		return Assigned{}, errors.Join(err, s.signedOut(ctx))
	case err != nil:
		return assignedBy(held, etag), err
	case state == nil:
		return assignedBy(held, etag), nil
	}
	encoded, err := proto.Marshal(state)
	if err != nil {
		return Assigned{}, err
	}
	a := assignedBy(state, tag)
	keys, err := json.Marshal(a.keys)
	if err != nil {
		return Assigned{}, err
	}
	// Before the first read the device holds no user's state, and nothing to forget.
	another := held.GetUserId() != "" && state.GetUserId() != held.GetUserId()
	return a, s.store.Write(ctx, func(q *coredb.Queries) error {
		if another {
			if err := forgetEveryWindow(ctx, q); err != nil {
				return err
			}
		}
		if err := q.SetServerState(ctx, coredb.SetServerStateParams{Etag: tag, State: encoded}); err != nil || a.all ||
			another {
			return err
		}
		if err := q.ForgetUnassignedUploads(ctx, string(keys)); err != nil {
			return err
		}
		return q.ForgetUnassignedPlans(ctx, string(keys))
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
