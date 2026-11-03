package store

import (
	"google.golang.org/protobuf/proto"

	corev1 "telephone.computer/core/api/gen/core/v1"
)

// Row is a row of an observed query: a message of the core API whose first field is its key (RowChange's shape).
type Row interface {
	proto.Message
	GetKey() string
}

// Update is one update of an observed query, in the shape every observed response has (core.v1.RowChange): a
// snapshot replaces the rows with Rows, in order; otherwise Changes apply in order, and each insert or update takes its
// row from Rows by index.
type Update[R Row] struct {
	Snapshot bool
	Rows     []R
	Changes  []*corev1.RowChange
}

// Diff returns the update that turns the rows before into the rows after, and false when they are the same. Keys are
// unique within each list. It removes the rows that left, then walks after in order: a new row is inserted after its
// predecessor, and a kept row is moved there unless it is among the most rows that keep their order; a kept row whose
// content changed is updated. When the changes would outnumber the rows after, it returns a snapshot instead.
func Diff[R Row](before, after []R) (Update[R], bool) {
	index := make(map[string]int, len(after))
	for i, row := range after {
		index[row.GetKey()] = i
	}
	var update Update[R]
	// was maps each kept row's key to its row before; kept lists the kept rows' indexes in after, in their order before.
	was := make(map[string]R, len(before))
	kept := make([]int, 0, len(before))
	for _, row := range before {
		key := row.GetKey()
		i, ok := index[key]
		if !ok {
			update.Changes = append(update.Changes, &corev1.RowChange{Change: &corev1.RowChange_Remove_{
				Remove: &corev1.RowChange_Remove{Key: key}}})
			continue
		}
		was[key] = row
		kept = append(kept, i)
	}
	stays := increasing(kept)
	afterKey := ""
	for i, row := range after {
		key := row.GetKey()
		old, ok := was[key]
		switch {
		case !ok:
			update.Rows = append(update.Rows, row)
			update.Changes = append(update.Changes, &corev1.RowChange{Change: &corev1.RowChange_Insert_{
				Insert: &corev1.RowChange_Insert{Row: uint32(len(update.Rows) - 1), AfterKey: afterKey}}})
		case !stays[i]:
			update.Changes = append(update.Changes, &corev1.RowChange{Change: &corev1.RowChange_Move_{
				Move: &corev1.RowChange_Move{Key: key, AfterKey: afterKey}}})
		}
		if ok && !proto.Equal(old, row) {
			update.Rows = append(update.Rows, row)
			update.Changes = append(update.Changes, &corev1.RowChange{Change: &corev1.RowChange_Update_{
				Update: &corev1.RowChange_Update{Row: uint32(len(update.Rows) - 1)}}})
		}
		afterKey = key
	}
	switch {
	case len(update.Changes) == 0:
		return Update[R]{}, false
	case len(update.Changes) > len(after):
		return Update[R]{Snapshot: true, Rows: after}, true
	}
	return update, true
}

// increasing returns the values of a longest strictly increasing subsequence of values, which are distinct: the kept
// rows that need not move. It is patience sorting, O(n log n).
func increasing(values []int) map[int]bool {
	// tails[k] is the index in values of the smallest last value of an increasing run of length k+1; prev links each
	// index to the one before it in its run.
	tails := make([]int, 0, len(values))
	prev := make([]int, len(values))
	for i, value := range values {
		low, high := 0, len(tails)
		for low < high {
			if mid := (low + high) / 2; values[tails[mid]] < value {
				low = mid + 1
			} else {
				high = mid
			}
		}
		prev[i] = -1
		if low > 0 {
			prev[i] = tails[low-1]
		}
		if low == len(tails) {
			tails = append(tails, i)
		} else {
			tails[low] = i
		}
	}
	stays := make(map[int]bool, len(tails))
	if len(tails) > 0 {
		for i := tails[len(tails)-1]; i >= 0; i = prev[i] {
			stays[values[i]] = true
		}
	}
	return stays
}
