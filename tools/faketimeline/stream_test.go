package main

import (
	"bufio"
	"bytes"
	"errors"
	"fmt"
	"io"
	"slices"
	"testing"

	"google.golang.org/protobuf/encoding/protodelim"

	corev1 "telephone.computer/core/api/gen/core/v1"
)

// The file decodes to a snapshot and then updates that, applied in order as the apps apply them, leave exactly the
// rows asked for: each key once, in time order, each with the time and status the apps require. Every kind of event
// happens.
func TestTheStreamEndsWithTheRowsInTimeOrder(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		seed uint64
		rows int
	}{
		"the spikes' stream": {seed: 1, rows: 10_000},
		"another seed":       {seed: 7, rows: 10_000},
		"a small chat":       {seed: 3, rows: 2 * pageRows},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			frames := Generate(tc.seed, tc.rows)
			var file bytes.Buffer
			if err := Write(&file, frames); err != nil {
				t.Fatal(err)
			}
			updates, err := decode(&file)
			if err != nil {
				t.Fatal(err)
			}
			if len(updates) != len(frames) || !updates[0].Snapshot || len(updates[0].Rows) != snapshotRows {
				t.Fatalf("%d updates of %d, the first a snapshot %v of %d rows", len(updates), len(frames),
					updates[0].Snapshot, len(updates[0].Rows))
			}
			var list []*corev1.TimelineRow
			for i, update := range updates {
				if i > 0 && update.Snapshot {
					t.Errorf("update %d (%s) is a snapshot", i, frames[i].Kind)
				}
				if list, err = apply(list, update); err != nil {
					t.Fatalf("update %d (%s): %v", i, frames[i].Kind, err)
				}
			}
			if len(list) != tc.rows {
				t.Errorf("%d rows at the end, want %d", len(list), tc.rows)
			}
			seen := map[string]bool{}
			for i, row := range list {
				if seen[row.Key] || row.SentAt == nil || row.Status == 0 || row.FromMe != (row.SenderName == "") {
					t.Fatalf("row %d: %v", i, row)
				}
				seen[row.Key] = true
				if i > 0 && !row.SentAt.AsTime().After(list[i-1].SentAt.AsTime()) {
					t.Fatalf("row %d is not after row %d", i, i-1)
				}
			}
			for kind := range kindNames {
				if !slices.ContainsFunc(frames, func(f Frame) bool { return f.Kind == Kind(kind) }) {
					t.Errorf("no %s", Kind(kind))
				}
			}
		})
	}
}

func TestTheSameSeedWritesTheSameBytes(t *testing.T) {
	t.Parallel()
	file := func(seed uint64) []byte {
		var b bytes.Buffer
		if err := Write(&b, Generate(seed, 1000)); err != nil {
			t.Fatal(err)
		}
		return b.Bytes()
	}
	if !bytes.Equal(file(1), file(1)) || bytes.Equal(file(1), file(2)) {
		t.Error("a seed's stream is not its own")
	}
}

// decode reads the file's updates, as an app's test target does.
func decode(r io.Reader) ([]*corev1.ObserveTimelineResponse, error) {
	reader := bufio.NewReader(r)
	var updates []*corev1.ObserveTimelineResponse
	for {
		update := &corev1.ObserveTimelineResponse{}
		err := protodelim.UnmarshalFrom(reader, update)
		if errors.Is(err, io.EOF) {
			return updates, nil
		}
		if err != nil {
			return nil, err
		}
		updates = append(updates, update)
	}
}

// apply applies an update as RowChange says, and as the apps' Observed does.
func apply(list []*corev1.TimelineRow, update *corev1.ObserveTimelineResponse) ([]*corev1.TimelineRow, error) {
	if update.Snapshot {
		return update.Rows, nil
	}
	for _, change := range update.Changes {
		var err error
		switch c := change.Change.(type) {
		case *corev1.RowChange_Insert_:
			list, err = insert(list, c.Insert.AfterKey, update.Rows[c.Insert.Row])
		case *corev1.RowChange_Update_:
			row := update.Rows[c.Update.Row]
			var i int
			if i, err = index(list, row.Key); err == nil {
				list[i] = row
			}
		case *corev1.RowChange_Remove_:
			list, _, err = remove(list, c.Remove.Key)
		case *corev1.RowChange_Move_:
			var row *corev1.TimelineRow
			if list, row, err = remove(list, c.Move.Key); err == nil {
				list, err = insert(list, c.Move.AfterKey, row)
			}
		}
		if err != nil {
			return nil, err
		}
	}
	return list, nil
}

var errMissing = errors.New("a change names a row the list does not hold")

func index(list []*corev1.TimelineRow, key string) (int, error) {
	if i := slices.IndexFunc(list, func(row *corev1.TimelineRow) bool { return row.Key == key }); i >= 0 {
		return i, nil
	}
	return 0, fmt.Errorf("%w: %s", errMissing, key)
}

func insert(list []*corev1.TimelineRow, after string, row *corev1.TimelineRow) ([]*corev1.TimelineRow, error) {
	if after == "" {
		return slices.Insert(list, 0, row), nil
	}
	i, err := index(list, after)
	if err != nil {
		return nil, err
	}
	return slices.Insert(list, i+1, row), nil
}

func remove(list []*corev1.TimelineRow, key string) ([]*corev1.TimelineRow, *corev1.TimelineRow, error) {
	i, err := index(list, key)
	if err != nil {
		return nil, nil, err
	}
	row := list[i]
	return slices.Delete(list, i, i+1), row, nil
}
