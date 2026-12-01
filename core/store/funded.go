package store

import (
	"context"
	"slices"

	coredb "telephone.computer/core/store/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// Funded is which chats a state of the server's funds (GetStateResponse.funded), as the server decided them when it
// answered: every chat under Select All, else those it names, sorted and each once. The zero Funded funds none.
type Funded struct {
	every bool
	keys  []string
}

func NewFunded(state *apiv1.GetStateResponse) Funded {
	return Funded{every: state.GetFunded().GetSelectAll(), keys: state.GetFunded().GetKeys()}
}

// IsFunded reports whether f funds the chat keyed key.
func (f Funded) IsFunded(key string) bool {
	_, named := slices.BinarySearch(f.keys, key)
	return f.every || named
}

// Every says whether f funds every chat, as Select All does.
func (f Funded) Every() bool { return f.every }

// ListKeys lists the chats f funds, by key, as q reads them: every chat's under Select All.
func (f Funded) ListKeys(ctx context.Context, q *coredb.Queries) ([]string, error) {
	if f.every {
		return q.ListChatKeys(ctx)
	}
	return f.keys, nil
}
