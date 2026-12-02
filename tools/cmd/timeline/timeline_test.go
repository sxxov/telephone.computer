package main

import (
	"bufio"
	"bytes"
	"errors"
	"io"
	"slices"
	"testing"
	"testing/synctest"

	"google.golang.org/protobuf/encoding/protodelim"
	"google.golang.org/protobuf/proto"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/store"
	"telephone.computer/shared/harness/templates"
)

// coreSQLite is the template of the files the stream's chat is written into: migrated core.sqlite, by core/store.
var coreSQLite = templates.New(store.Open)

// testRows is what a test's chat grows to: enough rows for every kind of event, where the harnesses' chat costs seconds
// of CPU, as ObserveTimeline reads the whole chat again after each event.
const testRows = 1000

// The file decodes to the frames: a snapshot of the newest rows, then updates, none of them a snapshot, of every kind.
// The chat they were observed from ends with exactly the rows asked for: a fresh ObserveTimeline's snapshot holds each
// key once, in time order, and a name for every sender but the user.
func TestTheFileHoldsWhatTheStoreSentWhileTheChatGrewToItsRows(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		seed uint64
		rows int
	}{
		"the harnesses' seed": {seed: harnessSeed, rows: testRows},
		"another seed":        {seed: 7, rows: testRows},
		"a small chat":        {seed: 3, rows: 2 * pageRows},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				s := coreSQLite.Open(t)
				frames, err := Generate(t.Context(), s, tc.seed, tc.rows)
				if err != nil {
					t.Fatal(err)
				}
				var file bytes.Buffer
				if err := Write(&file, frames); err != nil {
					t.Fatal(err)
				}
				updates, err := decode(&file)
				if err != nil || len(updates) != len(frames) {
					t.Fatalf("decoded %d updates of %d (%v)", len(updates), len(frames), err)
				}
				for i, update := range updates {
					if !proto.Equal(update, frames[i].Response) {
						t.Fatalf("update %d (%s) decodes to another response", i, frames[i].Kind)
					}
					if update.Snapshot != (i == 0) {
						t.Errorf("update %d (%s): snapshot %v", i, frames[i].Kind, update.Snapshot)
					}
				}
				if len(updates[0].Rows) != snapshotRows {
					t.Errorf("the snapshot holds %d rows, want %d", len(updates[0].Rows), snapshotRows)
				}
				for kind := Snapshot; kind <= Delete; kind++ {
					if !slices.ContainsFunc(frames, func(f Frame) bool { return f.Kind == kind }) {
						t.Errorf("no %s", kind)
					}
				}

				rows, err := readLatest(t.Context(), s, uint32(tc.rows+1))
				if err != nil {
					t.Fatal(err)
				}
				if len(rows) != tc.rows {
					t.Errorf("the chat ends with %d rows, want %d", len(rows), tc.rows)
				}
				seen := map[string]bool{}
				for i, row := range rows {
					if seen[row.Key] || row.FromMe == (row.SenderName != "") {
						t.Fatalf("row %d: %v", i, row)
					}
					seen[row.Key] = true
					if i > 0 && !row.SentAt.AsTime().After(rows[i-1].SentAt.AsTime()) {
						t.Fatalf("row %d is not after row %d", i, i-1)
					}
				}
			})
		})
	}
}

func TestTheSameSeedWritesTheSameBytes(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		file := func(seed uint64) []byte {
			frames, err := Generate(t.Context(), coreSQLite.Open(t), seed, testRows)
			var b bytes.Buffer
			if err := errors.Join(err, Write(&b, frames)); err != nil {
				t.Fatal(err)
			}
			return b.Bytes()
		}
		if !bytes.Equal(file(1), file(1)) || bytes.Equal(file(1), file(2)) {
			t.Error("a seed's stream is not its own")
		}
	})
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
