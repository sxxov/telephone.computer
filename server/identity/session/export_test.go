package session

import (
	"maps"
	"slices"
)

// Public are the procedures a call without a session may make, in order.
func Public() []string { return slices.Sorted(maps.Keys(public)) }
