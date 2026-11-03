package localmatrix

import "sync/atomic"

// Delivered counts what the Matrix side took from the source since a push
// pass last took the counts (TakeDelivered), of what never becomes a
// notification of its own: the pass names its push by it (notify.Outcome).
// The bridge has already decided each event by the time it reaches this
// side, so the counts follow its rules. Counts only, never content or ids.
type Delivered struct {
	// Receipts: other people's read and delivery receipts.
	Receipts int64
	// ReadsElsewhere: the account read a chat on another of its devices.
	ReadsElsewhere int64
	// Undecryptable: notices the bridge stored for other people's messages
	// the source could not decrypt.
	Undecryptable int64
	// Reactions: other people's reactions.
	Reactions int64
}

type deliveredCounts struct {
	receipts, readsElsewhere, undecryptable, reactions atomic.Int64
}

// TakeDelivered hands the counts to a push pass and starts them again from zero.
func (connector *Connector) TakeDelivered() Delivered {
	counts := &connector.delivered
	return Delivered{Receipts: counts.receipts.Swap(0), ReadsElsewhere: counts.readsElsewhere.Swap(0),
		Undecryptable: counts.undecryptable.Swap(0), Reactions: counts.reactions.Swap(0)}
}
