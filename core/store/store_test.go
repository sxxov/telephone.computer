package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/harness/templates"
)

// coreSQLite is the template of the files Open makes: migrated core.sqlite, opened by the core's own driver.
var coreSQLite = templates.New(Open)

const testNetwork = "testnet"

// seedKey is the key of the chat seedChat writes.
var seedKey = canon.FormatChatKey(testNetwork, "login", "conversation")

// seedChatID is the id of the chat seedChat writes: the first chat of a file.
const seedChatID = 1

// seedChat writes an account, a chat of it keyed seedKey, and the people in it: two named, one with a number too,
// and one known only by number.
func seedChat(q *coredb.Queries) error {
	account, err := q.Account(context.Background(), coredb.AccountParams{Network: testNetwork, LoginID: "login"})
	if err != nil {
		return err
	}
	chat, err := q.UpsertChat(context.Background(), coredb.UpsertChatParams{Key: seedKey, AccountID: account,
		Capabilities: "{}"})
	if err != nil {
		return err
	}
	if chat != seedChatID {
		return fmt.Errorf("the seeded chat has id %d, want %d", chat, seedChatID)
	}
	return writingPeople(
		coredb.SetPersonParams{Network: testNetwork, ID: "alice", Pn: "+60111", Name: "Alice"},
		coredb.SetPersonParams{Network: testNetwork, ID: "bob", Name: "Bobby"},
		coredb.SetPersonParams{Network: testNetwork, ID: "carol", Pn: "+60123"},
	)(q)
}

// writingPeople writes each person's whole profile, as the Matrix side does when bridgev2 updates a ghost.
func writingPeople(people ...coredb.SetPersonParams) func(*coredb.Queries) error {
	return func(q *coredb.Queries) error {
		for _, p := range people {
			if err := q.SetPerson(context.Background(), p); err != nil {
				return err
			}
		}
		return nil
	}
}

// inserting writes the messages in order and appends their rowids to rowids.
func inserting(rowids *[]int64, messages ...coredb.InsertMessageParams) func(*coredb.Queries) error {
	return func(q *coredb.Queries) error {
		for _, m := range messages {
			rowid, err := q.InsertMessage(context.Background(), m)
			if err != nil {
				return err
			}
			*rowids = append(*rowids, rowid)
		}
		return nil
	}
}

// seeded writes seedChat, then the messages, and appends their rowids to rowids.
func seeded(rowids *[]int64, messages ...coredb.InsertMessageParams) func(*coredb.Queries) error {
	return func(q *coredb.Queries) error {
		if err := seedChat(q); err != nil {
			return err
		}
		return inserting(rowids, messages...)(q)
	}
}

// message is a message part in seedKey's chat as a test writes it: the sender "me" is this account.
func message(sender string, sortTS int64, text string) coredb.InsertMessageParams {
	status := corev1.MessageStatus_MESSAGE_STATUS_DELIVERED
	if sender == "me" {
		status = corev1.MessageStatus_MESSAGE_STATUS_PENDING
	}
	return coredb.InsertMessageParams{ChatID: seedChatID, Sender: sender, FromMe: sender == "me", SortTs: sortTS,
		Text: text, Status: status}
}

// numbered are n messages from bob, a second apart, whose text is their index.
func numbered(n int) []coredb.InsertMessageParams {
	out := make([]coredb.InsertMessageParams, n)
	for i := range out {
		out[i] = message("bob", int64(1000*(i+1)), strconv.Itoa(i))
	}
	return out
}

// keysOf are the rows' keys, in order.
func keysOf(rowids []int64) []string {
	out := make([]string, len(rowids))
	for i, rowid := range rowids {
		out[i] = rowKey(rowid)
	}
	return out
}

// observed is one thing an observed query did: send an update, or end with an error before the test ended.
type observed[U any] struct {
	update U
	err    error
}

// observing runs an observed query until the test ends, and hands over each update it sends, then the error it ended
// with. The test's cleanup ends the query and waits for it before the cleanups registered earlier run, the store's
// close among them, so none of its readers connects once the store has closed.
func observing[U any](t testing.TB, run func(ctx context.Context, send func(U) error) error) <-chan observed[U] {
	ctx, cancel := context.WithCancel(t.Context())
	out := make(chan observed[U])
	ended := make(chan struct{})
	t.Cleanup(func() {
		cancel()
		<-ended
	})
	go func() {
		defer close(ended)
		err := run(ctx, func(update U) error {
			select {
			case out <- observed[U]{update: update}:
				return nil
			case <-ctx.Done():
				return ctx.Err()
			}
		})
		select {
		case out <- observed[U]{err: fmt.Errorf("the observed query ended: %w", err)}:
		case <-ctx.Done():
		}
	}()
	return out
}

// observe is observeIn on a device in UTC.
func observe(t testing.TB, s *Store,
	req *corev1.ObserveTimelineRequest) <-chan observed[*corev1.ObserveTimelineResponse] {
	return observeIn(t, s, req, time.UTC)
}

// observeIn runs ObserveTimeline in zone as observing does.
func observeIn(t testing.TB, s *Store, req *corev1.ObserveTimelineRequest,
	zone *time.Location) <-chan observed[*corev1.ObserveTimelineResponse] {
	return observing(t, func(ctx context.Context, send func(*corev1.ObserveTimelineResponse) error) error {
		return s.ObserveTimeline(ctx, req, zone, send)
	})
}

// next is the observer's next update, or why none came within the deadline or why the apps' decoders would refuse
// it. In a bubble the deadline passes only once every goroutine in it waits, so it reports an update that will never
// come, at once, as errNoUpdate, which a test that wants nothing requires.
func next[U proto.Message](updates <-chan observed[U]) (U, error) {
	select {
	case o := <-updates:
		if o.err != nil {
			return o.update, o.err
		}
		if err := decodesAsTheAppsDo(o.update); err != nil {
			return o.update, fmt.Errorf("the apps' decoders refuse the update: %w", err)
		}
		return o.update, nil
	case <-time.After(5 * time.Second):
		var none U
		return none, errNoUpdate
	}
}

// errNoUpdate is next's when no update came within its deadline.
var errNoUpdate = errors.New("no update within 5 s")

// decodesAsTheAppsDo is why the apps' generated decoders would refuse m once it crosses the wire, or nil. They
// require what tools/codegen's kotlinCodec and its Swift twin do: every singular message field not marked optional
// and every enum field present (proto3 omits a nil message and an enum's zero), and a case of every oneof, in every
// message m holds.
func decodesAsTheAppsDo(m proto.Message) error {
	b, err := proto.Marshal(m)
	if err != nil {
		return err
	}
	decoded := m.ProtoReflect().New().Interface()
	if err := proto.Unmarshal(b, decoded); err != nil {
		return err
	}
	return requiredPresent(decoded.ProtoReflect())
}

// requiredPresent is decodesAsTheAppsDo's walk over one decoded message and each message it holds.
func requiredPresent(m protoreflect.Message) error {
	fields := m.Descriptor().Fields()
	for i := range fields.Len() {
		f := fields.Get(i)
		switch {
		case f.IsMap():
		case f.ContainingOneof() != nil && !f.ContainingOneof().IsSynthetic():
			if m.WhichOneof(f.ContainingOneof()) == nil {
				return fmt.Errorf("missing %s", f.ContainingOneof().FullName())
			}
		case f.IsList():
			if f.Kind() == protoreflect.MessageKind {
				list := m.Get(f).List()
				for j := range list.Len() {
					if err := requiredPresent(list.Get(j).Message()); err != nil {
						return err
					}
				}
			}
			continue
		case (f.Kind() == protoreflect.MessageKind || f.Kind() == protoreflect.EnumKind) && !m.Has(f) &&
			!f.HasOptionalKeyword():
			return fmt.Errorf("missing %s", f.FullName())
		}
		if f.Kind() == protoreflect.MessageKind && m.Has(f) {
			if err := requiredPresent(m.Get(f).Message()); err != nil {
				return err
			}
		}
	}
	return nil
}

func TestObserveTimelineSendsTheNewestRowsThenKeyedChangesAsWritesCommit(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		var rowids []int64
		if err := s.Write(t.Context(), seeded(&rowids, message("alice", 1000, "one"), message("bob", 2000, "two"),
			message("me", 3000, "three"), message("carol", 4000, "four"))); err != nil {
			t.Fatal(err)
		}
		two, three, four := rowids[1], rowids[2], rowids[3]
		updates := observe(t, s, &corev1.ObserveTimelineRequest{ChatKey: seedKey, Limit: 3})

		snapshot, err := next(updates)
		if err != nil {
			t.Fatal(err)
		}
		want := []*corev1.TimelineRow{
			{Key: rowKey(two), SenderName: "Bobby", Text: "two", Status: corev1.MessageStatus_MESSAGE_STATUS_DELIVERED},
			{Key: rowKey(three), FromMe: true, Text: "three", Status: corev1.MessageStatus_MESSAGE_STATUS_PENDING},
			{Key: rowKey(four), SenderName: "+60123", Text: "four",
				Status: corev1.MessageStatus_MESSAGE_STATUS_DELIVERED},
		}
		for i, row := range snapshot.GetRows() {
			if unquoted(want[i]).SentAt = row.SentAt; row.SentAt.AsTime().UnixMilli() != int64(2000+1000*i) {
				t.Errorf("row %s was sent at %v, want %d ms", row.Key, row.SentAt.AsTime(), 2000+1000*i)
			}
		}
		if !snapshot.GetSnapshot() || !equalRows(snapshot.GetRows(), want) {
			t.Fatalf("first update: snapshot %v, rows %v; want the snapshot %v", snapshot.GetSnapshot(), snapshot.GetRows(),
				want)
		}

		steps := []struct {
			name  string
			write func(*coredb.Queries) error
			want  func() string // once the write has committed
		}{
			{"a send's status moves", func(q *coredb.Queries) error {
				return q.SetMessageStatus(context.Background(), coredb.SetMessageStatusParams{
					Status: corev1.MessageStatus_MESSAGE_STATUS_SENT, Rowid: three})
			}, func() string { return "update " + rowKey(three) }},
			{"a new message slides the window", inserting(&rowids, message("alice", 5000, "five")), func() string {
				return fmt.Sprintf("remove %s, insert %s after %q", rowKey(two), rowKey(rowids[4]), rowKey(four))
			}},
			{"a deleted message gives its place to an older one", func(q *coredb.Queries) error {
				return q.DeleteMessage(context.Background(), four)
			}, func() string { return fmt.Sprintf(`remove %s, insert %s after ""`, rowKey(four), rowKey(two)) }},
		}
		for _, step := range steps {
			if err := s.Write(t.Context(), step.write); err != nil {
				t.Fatalf("%s: %v", step.name, err)
			}
			if update, err := next(updates); err != nil || describe(update) != step.want() {
				t.Errorf("%s: got %q (%v), want %q", step.name, describe(update), err, step.want())
			}
		}

		// A write that fails commits nothing, so the next update carries only the write after it.
		failed := errors.New("failed")
		if err := s.Write(t.Context(), func(q *coredb.Queries) error {
			if err := inserting(&rowids, message("bob", 6000, "never"))(q); err != nil {
				return err
			}
			return failed
		}); !errors.Is(err, failed) {
			t.Fatalf("Write returned %v, want fn's error", err)
		}
		if err := s.Write(t.Context(), func(q *coredb.Queries) error {
			return q.SetMessageStatus(context.Background(), coredb.SetMessageStatusParams{
				Status: corev1.MessageStatus_MESSAGE_STATUS_DELIVERED, Rowid: three})
		}); err != nil {
			t.Fatal(err)
		}
		if update, err := next(updates); err != nil || describe(update) != "update "+rowKey(three) {
			t.Errorf("after a failed write: got %q (%v), want only the status update of %d", describe(update), err,
				three)
		}
	})
}

func TestObserveTimelineCentresAnAnchoredWindow(t *testing.T) {
	t.Parallel()
	// An anchor is the key of the ith of the chat's rows (at), a key none of them has (past), or any string (literal).
	at := func(i int) func([]int64) string { return func(all []int64) string { return rowKey(all[i]) } }
	past := func(all []int64) string { return rowKey(slices.Max(all) + 1) }
	literal := func(key string) func([]int64) string { return func([]int64) string { return key } }
	for name, tc := range map[string]struct {
		anchor   func(all []int64) string
		limit    uint32
		from, to int // the window is all[from:to]
	}{
		"half at or before the anchor, half after": {at(4), 4, 3, 7},
		"more before an anchor near the end":       {at(8), 4, 6, 10},
		"more after an anchor near the start":      {at(0), 4, 0, 4},
		"an odd window":                            {at(4), 5, 2, 7},
		"no anchor":                                {literal(""), 3, 7, 10},
		"an anchor the chat lacks":                 {past, 3, 7, 10},
		"an anchor that is no key":                 {literal("x"), 3, 7, 10},
		"no rows":                                  {at(4), 0, 0, 0},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				s := coreSQLite.Open(t)
				var all []int64
				if err := s.Write(t.Context(), seeded(&all, numbered(10)...)); err != nil {
					t.Fatal(err)
				}
				snapshot, err := next(observe(t, s, &corev1.ObserveTimelineRequest{ChatKey: seedKey,
					AnchorKey: tc.anchor(all), Limit: tc.limit}))
				got, want := keys(snapshot.GetRows()), keysOf(all[tc.from:tc.to])
				if err != nil || !snapshot.GetSnapshot() || !slices.Equal(got, want) {
					t.Errorf("got %v (snapshot %v, %v), want the snapshot %v", got, snapshot.GetSnapshot(), err, want)
				}
			})
		})
	}
}

func TestObserveTimelineKeepsAnAnchoredWindowWhereItOpenedWhenTheAnchorGoes(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		var all []int64
		if err := s.Write(t.Context(), seeded(&all, numbered(8)...)); err != nil {
			t.Fatal(err)
		}
		updates := observe(t, s, &corev1.ObserveTimelineRequest{ChatKey: seedKey, AnchorKey: rowKey(all[4]),
			Limit: 4})
		if snapshot, err := next(updates); err != nil || !slices.Equal(keys(snapshot.GetRows()), keysOf(all[3:7])) {
			t.Fatalf("snapshot %v (%v), want %v", keys(snapshot.GetRows()), err, keysOf(all[3:7]))
		}
		if err := s.Write(t.Context(), func(q *coredb.Queries) error {
			return q.DeleteMessage(context.Background(), all[4])
		}); err != nil {
			t.Fatal(err)
		}
		want := fmt.Sprintf(`remove %s, insert %s after ""`, rowKey(all[4]), rowKey(all[2]))
		if update, err := next(updates); err != nil || describe(update) != want {
			t.Errorf("got %q (%v), want %q", describe(update), err, want)
		}
	})
}

// on is a time on 8 November 2026 in UTC, the day that ends at 16:00 in Kuala Lumpur.
func on(hour, minute int) int64 {
	return time.Date(2026, 11, 8, hour, minute, 0, 0, time.UTC).UnixMilli()
}

// runsOf are the rows' places in their runs, in order, in short words: "first last alone".
func runsOf(list []*corev1.TimelineRow) string {
	words := make([]string, len(list))
	for i, row := range list {
		words[i] = strings.ToLower(strings.TrimPrefix(row.GetRun().String(), "RUN_POSITION_"))
	}
	return strings.Join(words, " ")
}

func TestObserveTimelineRunsOneSendersMessagesOnOneDay(t *testing.T) {
	t.Parallel()
	kualaLumpur, err := time.LoadLocation("Asia/Kuala_Lumpur")
	if err != nil {
		t.Fatal(err)
	}
	for name, tc := range map[string]struct {
		messages []coredb.InsertMessageParams
		zone     *time.Location
		anchor   int    // the index of the anchor message, or -1 for none
		limit    uint32 // the window; 0 for every message
		want     string
	}{
		"one sender's messages run, the person's own apart": {
			messages: []coredb.InsertMessageParams{message("alice", on(9, 0), "a"), message("alice", on(9, 1), "b"),
				message("alice", on(9, 2), "c"), message("me", on(9, 3), "d"), message("me", on(9, 4), "e"),
				message("bob", on(9, 5), "f")},
			zone: time.UTC, anchor: -1, want: "first middle last first last alone",
		},
		"two senders with one name run apart": {
			messages: []coredb.InsertMessageParams{message("alice", on(9, 0), "a"), message("alicia", on(9, 1), "b"),
				message("alicia", on(9, 2), "c"), message("alice", on(9, 3), "d")},
			zone: time.UTC, anchor: -1, want: "alone first last alone",
		},
		"midnight in the device's zone ends a run": {
			messages: []coredb.InsertMessageParams{message("bob", on(15, 58), "a"), message("bob", on(15, 59), "b"),
				message("bob", on(16, 0), "c"), message("bob", on(16, 1), "d")},
			zone: kualaLumpur, anchor: -1, want: "first last first last",
		},
		"midnight in another zone does not": {
			messages: []coredb.InsertMessageParams{message("bob", on(15, 59), "a"), message("bob", on(16, 0), "b")},
			zone:     time.UTC, anchor: -1, want: "first last",
		},
		"the rows just outside the window join its edges": {
			messages: []coredb.InsertMessageParams{message("bob", on(9, 0), "a"), message("bob", on(9, 1), "b"),
				message("bob", on(9, 2), "c"), message("bob", on(9, 3), "d"), message("bob", on(9, 4), "e")},
			zone: time.UTC, anchor: 2, limit: 3, want: "middle middle middle",
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				s := coreSQLite.Open(t)
				var rowids []int64
				if err := s.Write(t.Context(), func(q *coredb.Queries) error {
					if err := seeded(&rowids, tc.messages...)(q); err != nil {
						return err
					}
					// Alicia shares Alice's name.
					return q.SetPerson(context.Background(), coredb.SetPersonParams{Network: testNetwork, ID: "alicia",
						Name: "Alice"})
				}); err != nil {
					t.Fatal(err)
				}
				req := &corev1.ObserveTimelineRequest{ChatKey: seedKey, Limit: tc.limit}
				if tc.limit == 0 {
					req.Limit = uint32(len(rowids))
				}
				if tc.anchor >= 0 {
					req.AnchorKey = rowKey(rowids[tc.anchor])
				}
				snapshot, err := next(observeIn(t, s, req, tc.zone))
				if got := runsOf(snapshot.GetRows()); err != nil || got != tc.want {
					t.Errorf("runs %q (%v), want %q", got, err, tc.want)
				}
			})
		})
	}
}

// A message that arrives or goes beside a row updates that row's run, so the screen redraws its corners and its name.
func TestObserveTimelineUpdatesTheRunsBesideARowThatArrivesOrGoes(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		var rowids []int64
		if err := s.Write(t.Context(), seeded(&rowids, message("bob", on(9, 0), "a"),
			message("bob", on(9, 1), "b"))); err != nil {
			t.Fatal(err)
		}
		a, b := rowKey(rowids[0]), rowKey(rowids[1])
		updates := observe(t, s, &corev1.ObserveTimelineRequest{ChatKey: seedKey, Limit: 10})
		if snapshot, err := next(updates); err != nil || runsOf(snapshot.GetRows()) != "first last" {
			t.Fatalf("snapshot runs %q (%v), want first and last", runsOf(snapshot.GetRows()), err)
		}
		steps := []struct {
			name  string
			write func(*coredb.Queries) error
			want  func() string // once the write has committed
			runs  string
		}{
			{"the same sender's next message", inserting(&rowids, message("bob", on(9, 2), "c")), func() string {
				return fmt.Sprintf(`update %s, insert %s after %q`, b, rowKey(rowids[2]), b)
			}, "first middle last"},
			{"a run's middle goes", func(q *coredb.Queries) error {
				return q.DeleteMessage(context.Background(), rowids[1])
			}, func() string { return "remove " + b }, "first last"},
			{"another sender between", inserting(&rowids, message("alice", on(9, 1), "x")), func() string {
				return fmt.Sprintf(`update %s, insert %s after %q, update %s`, a, rowKey(rowids[3]), a, rowKey(rowids[2]))
			}, "alone alone alone"},
		}
		for _, step := range steps {
			if err := s.Write(t.Context(), step.write); err != nil {
				t.Fatalf("%s: %v", step.name, err)
			}
			if update, err := next(updates); err != nil || describe(update) != step.want() {
				t.Errorf("%s: got %q (%v), want %q", step.name, describe(update), err, step.want())
			}
			// A window opened now holds the runs the update leaves.
			snapshot, err := next(observe(t, s, &corev1.ObserveTimelineRequest{ChatKey: seedKey, Limit: 10}))
			if got := runsOf(snapshot.GetRows()); err != nil || got != step.runs {
				t.Errorf("%s: runs %q (%v), want %q", step.name, got, err, step.runs)
			}
		}
	})
}

func TestEveryCommittedWriteReachesEveryObserverAtOnce(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), seedChat); err != nil {
			t.Fatal(err)
		}
		observers := []<-chan observed[*corev1.ObserveTimelineResponse]{
			observe(t, s, &corev1.ObserveTimelineRequest{ChatKey: seedKey, Limit: 10}),
			observe(t, s, &corev1.ObserveTimelineRequest{ChatKey: seedKey, Limit: 10}),
		}
		for _, updates := range observers {
			if update, err := next(updates); err != nil || !update.GetSnapshot() || len(update.GetRows()) != 0 {
				t.Fatalf("first update %q (%v), want an empty snapshot", describe(update), err)
			}
		}
		var hello []int64
		if err := s.Write(t.Context(), inserting(&hello, message("alice", 1000, "hello"))); err != nil {
			t.Fatal(err)
		}
		want := fmt.Sprintf(`insert %s after ""`, rowKey(hello[0]))
		for _, updates := range observers {
			if update, err := next(updates); err != nil || describe(update) != want {
				t.Errorf("got %q (%v), want %q", describe(update), err, want)
			}
		}
	})
}

func TestReadersReadTheLastCommitWhileTheWriterHoldsATransaction(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		var rowids []int64
		if err := s.Write(t.Context(), seeded(&rowids, message("alice", 1000, "committed"))); err != nil {
			t.Fatal(err)
		}
		writing, release := make(chan struct{}), make(chan struct{})
		written := make(chan error, 1)
		go func() {
			written <- s.Write(context.Background(), func(q *coredb.Queries) error {
				if err := inserting(&rowids, message("bob", 2000, "uncommitted"))(q); err != nil {
					return err
				}
				close(writing)
				<-release
				return nil
			})
		}()
		<-writing
		ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
		defer cancel()
		var texts []string
		err := s.Read(ctx, func(q *coredb.Queries) error {
			rows, err := q.TimelineAtOrBefore(ctx, coredb.TimelineAtOrBeforeParams{ChatKey: seedKey,
				SortTs: newest.SortTs, Seq: newest.Seq, Limit: 10})
			for _, row := range rows {
				texts = append(texts, row.Text)
			}
			return err
		})
		close(release)
		if err := errors.Join(err, <-written); err != nil {
			t.Fatal(err)
		}
		if !slices.Equal(texts, []string{"committed"}) {
			t.Errorf("a reader during the write read %v, want only the committed row", texts)
		}
	})
}

func TestAMessageNeedsItsChatAndTakesItsNextSeq(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		var rowids []int64
		if err := s.Write(t.Context(), seeded(&rowids, message("bob", 1000, "same time"),
			message("bob", 1000, "same time"), message("bob", 1000, "same time"))); err != nil {
			t.Fatal(err)
		}
		var seqs []int64
		if err := s.Read(t.Context(), func(q *coredb.Queries) error {
			rows, err := q.TimelineAtOrBefore(context.Background(), coredb.TimelineAtOrBeforeParams{ChatKey: seedKey,
				SortTs: newest.SortTs, Seq: newest.Seq, Limit: 10})
			for _, row := range rows {
				seqs = append(seqs, row.Seq)
			}
			return err
		}); err != nil {
			t.Fatal(err)
		}
		if !slices.Equal(seqs, []int64{3, 2, 1}) {
			t.Errorf("seqs newest first %v, want [3 2 1]", seqs)
		}
		orphan := message("bob", 1000, "orphan")
		orphan.ChatID = seedChatID + 1
		if err := s.Write(t.Context(), inserting(&rowids, orphan)); !errors.Is(err, sql.ErrNoRows) {
			t.Errorf("writing a message of no chat: %v, want sql.ErrNoRows", err)
		}
	})
}

// A later process opens the same file: it keeps the rows and applies no migration again.
func TestOpenAgainKeepsTheRowsAndAppliesNoMigration(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		path := filepath.Join(t.TempDir(), "core.sqlite")
		s, err := Open(t.Context(), path)
		if err != nil {
			t.Fatal(err)
		}
		var rowids []int64
		if err := errors.Join(s.Write(t.Context(), seeded(&rowids, message("alice", 1000, "kept"))),
			s.Close()); err != nil {
			t.Fatal(err)
		}
		again, err := Open(t.Context(), path)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			if err := again.Close(); err != nil {
				t.Error(err)
			}
		})
		var count, version int
		if err := again.file.Read(t.Context(), func(tx *sql.Tx) error {
			return tx.QueryRow(`SELECT count(*) FROM message`).Scan(&count)
		}); err != nil || count != 1 {
			t.Errorf("reopened with %d messages (%v), want 1", count, err)
		}
		if err := again.file.Read(t.Context(), func(tx *sql.Tx) error {
			return tx.QueryRow(`SELECT max(version) FROM schema_migrations`).Scan(&version)
		}); err != nil {
			t.Fatal(err)
		}
		if files, err := Migrations.ReadDir("."); err != nil || version != len(files) {
			t.Errorf("applied up to %d of %d migrations (%v)", version, len(files), err)
		}
	})
}
