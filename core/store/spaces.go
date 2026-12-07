package store

import (
	"context"
	"slices"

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
	// keys are the state's own, in the order the server filled them: its schema does not promise them sorted, so a
	// lookup scans them.
	keys []string
}

func NewSpaces(state *apiv1.GetStateResponse) Spaces {
	held := make([]heldSpace, len(state.GetSpaces()))
	for i, space := range state.GetSpaces() {
		held[i] = heldSpace{ref: SpaceRef{Key: space.GetId(), Name: space.GetName()},
			every: space.GetSelectAll(), keys: space.GetChats()}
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
		if space.every || slices.Contains(space.keys, key) {
			holding = append(holding, space.ref)
		}
	}
	return holding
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
