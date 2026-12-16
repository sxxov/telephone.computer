package store

import (
	"context"
	"slices"
	"time"

	coredb "telephone.computer/core/store/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// SpaceRef names one Space as the server's state does: the id its creator chose and the name every member sees.
type SpaceRef struct {
	Key, Name string
}

// Spaces is which chats each of the caller's Spaces holds, as a state of the server (GetStateResponse.spaces) assigns
// them: a Space holds every chat under Select All, else those it names. It is the one reader of those assignments; a
// chat's Spaces and a Space's chats are answered from the state alone. The zero Spaces holds nothing.
type Spaces struct {
	held []heldSpace
}

type heldSpace struct {
	ref   SpaceRef
	every bool
	// paid is whether the state shows the Space paid for (its entitlement set), and until when; a zero until has no
	// end, as a staging grant has none.
	paid  bool
	until time.Time
	// keys are the state's own, in the order the server filled them: its schema does not promise them sorted, so a
	// lookup scans them.
	keys []string
}

func NewSpaces(state *apiv1.GetStateResponse) Spaces {
	held := make([]heldSpace, len(state.GetSpaces()))
	for i, space := range state.GetSpaces() {
		held[i] = heldSpace{ref: SpaceRef{Key: space.GetId(), Name: space.GetName()},
			every: space.GetSelectAll(), keys: space.GetChats(), paid: space.GetEntitlement() != nil}
		if until := space.GetEntitlement().GetUntil(); until != nil {
			held[i].until = until.AsTime()
		}
	}
	return Spaces{held: held}
}

// ListSpaces lists the Spaces, in the order the state lists them.
func (s Spaces) ListSpaces() []SpaceRef {
	refs := make([]SpaceRef, len(s.held))
	for i, space := range s.held {
		refs[i] = space.ref
	}
	return refs
}

// ListHolding lists the Spaces that hold the chat keyed key, in the order the state lists its Spaces. A chat may be in
// several (SP-2), and one in none gets none.
func (s Spaces) ListHolding(key string) []SpaceRef {
	var holding []SpaceRef
	for _, space := range s.held {
		if space.holds(key) {
			holding = append(holding, space.ref)
		}
	}
	return holding
}

// HoldsChat reports whether the Space keyed spaceKey holds the chat keyed chatKey: false for a Space the state does not
// name.
func (s Spaces) HoldsChat(spaceKey, chatKey string) bool {
	return slices.ContainsFunc(s.held, func(space heldSpace) bool {
		return space.ref.Key == spaceKey && space.holds(chatKey)
	})
}

// ViewSpace is the Space whose suggestions a view of one chat shows, as FindViewSpace finds it.
type ViewSpace struct {
	SpaceRef
	// Holds is whether the view holds the chat: the Space it names, or, for All, any Space. A view that does not shows
	// no suggestion.
	Holds bool
	// Paid is whether the core may ask our server about the Space's suggestions (C153), and Until when that ends by the
	// clock alone: zero for no end.
	Paid  bool
	Until time.Time
}

// FindViewSpace returns the Space whose suggestions the view keyed viewKey shows for the chat keyed chatKey at now
// (SU-6). For All (an empty viewKey) it is the first Space holding the chat that the state shows paid for at now, its
// entitlement set and not past its end, and none when no Space holding the chat is paid for, so the caller asks the
// server nothing about the chat's suggestions (C153). The state lists its Spaces oldest first and names no order of a
// chat's assignments, so the first paid Space in the state's order stands for the one the chat was first assigned to
// until the state names that. For a Space, it is the one keyed viewKey, paid only while it holds the chat.
func (s Spaces) FindViewSpace(viewKey, chatKey string, now time.Time) ViewSpace {
	view := ViewSpace{SpaceRef: SpaceRef{Key: viewKey}}
	for _, space := range s.held {
		if viewKey != "" && space.ref.Key != viewKey || !space.holds(chatKey) {
			continue
		}
		view.Holds = true
		if viewKey != "" || space.isPaid(now) {
			view.SpaceRef, view.Paid = space.ref, space.isPaid(now)
			if view.Paid {
				view.Until = space.until
			}
			return view
		}
	}
	return view
}

func (space heldSpace) holds(key string) bool { return space.every || slices.Contains(space.keys, key) }

// isPaid reports whether the state shows the Space paid for at now: its entitlement set and not past its end.
func (space heldSpace) isPaid(now time.Time) bool {
	return space.paid && (space.until.IsZero() || now.Before(space.until))
}

// ListKeys lists the chats the Space keyed spaceKey holds, by key, as q reads them: every chat's under Select All. It
// lists none for a Space the state does not name.
func (s Spaces) ListKeys(ctx context.Context, q *coredb.Queries, spaceKey string) ([]string, error) {
	i := slices.IndexFunc(s.held, func(space heldSpace) bool { return space.ref.Key == spaceKey })
	switch {
	case i < 0:
		return nil, nil
	case s.held[i].every:
		return q.ListChatKeys(ctx)
	}
	return s.held[i].keys, nil
}
