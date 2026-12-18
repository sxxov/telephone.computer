package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"os"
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
	"telephone.computer/shared/database"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/templates"
)

// coreSQLite is the template of the files Open makes: migrated core.sqlite, opened by the core's own driver.
var coreSQLite = templates.New(Open)

const testNetwork = "testnet"

// seedKey is the key of the chat seedChat writes.
var seedKey = canon.FormatChatKey(testNetwork, "account", "conversation")

// seedChatID is the id of the chat seedChat writes: the first chat of a file.
const seedChatID = 1

// seedChat writes an account, a chat of it keyed seedKey, and the people in it: two named, one with a number too,
// and one known only by number.
func seedChat(q *coredb.Queries) error {
	account, err := q.ReadAccount(context.Background(), coredb.ReadAccountParams{Network: testNetwork, LoginID: "account"})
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
	return writePeople(
		coredb.SetPersonParams{Network: testNetwork, ID: "alice", Pn: "+60111", Name: "Alice"},
		coredb.SetPersonParams{Network: testNetwork, ID: "bob", Name: "Bobby"},
		coredb.SetPersonParams{Network: testNetwork, ID: "carol", Pn: "+60123"},
	)(q)
}

// writePeople writes each person's whole profile, as the Matrix side does when bridgev2 updates a ghost.
func writePeople(people ...coredb.SetPersonParams) func(*coredb.Queries) error {
	return func(q *coredb.Queries) error {
		for _, p := range people {
			if err := q.SetPerson(context.Background(), p); err != nil {
				return err
			}
		}
		return nil
	}
}

// insertMessages writes the messages in order and appends their rowids to rowids.
func insertMessages(rowids *[]int64, messages ...coredb.InsertMessageParams) func(*coredb.Queries) error {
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

// seedMessages writes seedChat, then the messages, and appends their rowids to rowids.
func seedMessages(rowids *[]int64, messages ...coredb.InsertMessageParams) func(*coredb.Queries) error {
	return func(q *coredb.Queries) error {
		if err := seedChat(q); err != nil {
			return err
		}
		return insertMessages(rowids, messages...)(q)
	}
}

// makeMessage returns a message part in seedKey's chat as a test writes it: the sender "me" is this account.
func makeMessage(sender string, sortTS int64, text string) coredb.InsertMessageParams {
	status := corev1.MessageStatus_MESSAGE_STATUS_DELIVERED
	if sender == "me" {
		status = corev1.MessageStatus_MESSAGE_STATUS_PENDING
	}
	return coredb.InsertMessageParams{ChatID: seedChatID, Sender: sender, FromMe: sender == "me", SortTs: sortTS,
		Text: text, Status: status, Kind: corev1.RowKind_ROW_KIND_MESSAGE}
}

// completeSummary returns a copy of a case's expected line, or nil for none, with what the case leaves unset as a line
// of a message of text alone gives it.
func completeSummary(s *corev1.MessageSummary) *corev1.MessageSummary {
	s = proto.CloneOf(s)
	if s == nil {
		return nil
	}
	if s.MediaKind == corev1.MediaKind_MEDIA_KIND_UNSPECIFIED {
		s.MediaKind = corev1.MediaKind_MEDIA_KIND_NONE
	}
	if s.Kind == corev1.RowKind_ROW_KIND_UNSPECIFIED {
		s.Kind = corev1.RowKind_ROW_KIND_MESSAGE
	}
	return s
}

// setKind returns m as a row of kind: a notice or a call as the Matrix side writes one, its text the network's words.
func setKind(m coredb.InsertMessageParams, kind corev1.RowKind) coredb.InsertMessageParams {
	m.Kind = kind
	return m
}

// makeNumbered returns n messages from bob, a second apart, whose text is their index.
func makeNumbered(n int) []coredb.InsertMessageParams {
	out := make([]coredb.InsertMessageParams, n)
	for i := range out {
		out[i] = makeMessage("bob", int64(1000*(i+1)), strconv.Itoa(i))
	}
	return out
}

func formatTimelineKeys(rowids []int64) []string {
	out := make([]string, len(rowids))
	for i, rowid := range rowids {
		out[i] = FormatTimelineKey(rowid)
	}
	return out
}

// observed is one thing an observed query did: send an update, or end with an error before the test ended.
type observed[U any] struct {
	update U
	err    error
}

// observeUpdates runs an observed query until the test ends, and hands over each update it sends, then the error it
// ended with. The test's cleanup ends the query and waits for it before the cleanups registered earlier run, the
// store's close among them, so none of its readers connects once the store has closed.
func observeUpdates[U any](t testing.TB, run func(ctx context.Context, send func(U) error) error) <-chan observed[U] {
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

// observeTimeline is observeTimelineIn on a device in UTC.
func observeTimeline(t testing.TB, s *Store,
	req *corev1.ObserveTimelineRequest) <-chan observed[*corev1.ObserveTimelineResponse] {
	return observeTimelineIn(t, s, req, time.UTC)
}

// observeTimelineIn observes in zone as observeUpdates does.
func observeTimelineIn(t testing.TB, s *Store, req *corev1.ObserveTimelineRequest,
	zone *time.Location) <-chan observed[*corev1.ObserveTimelineResponse] {
	return observeUpdates(t, func(ctx context.Context, send func(*corev1.ObserveTimelineResponse) error) error {
		return s.ObserveTimeline(ctx, req, zone, send)
	})
}

// receiveNext returns the observer's next update, or why none came within the deadline or why the apps' decoders
// would refuse it. In a bubble the deadline passes only once every goroutine in it waits, so it reports an update that
// will never come, at once, as errNoUpdate, which a test that wants nothing requires.
func receiveNext[U proto.Message](updates <-chan observed[U]) (U, error) {
	select {
	case o := <-updates:
		if o.err != nil {
			return o.update, o.err
		}
		if err := checkAppsDecode(o.update); err != nil {
			return o.update, fmt.Errorf("the apps' decoders refuse the update: %w", err)
		}
		return o.update, nil
	case <-time.After(5 * time.Second):
		var none U
		return none, errNoUpdate
	}
}

// errNoUpdate is receiveNext's when no update came within its deadline.
var errNoUpdate = errors.New("no update within 5 s")

// checkAppsDecode returns why the apps' generated decoders would refuse m once it crosses the wire, or nil. They
// require what tools/cmd/codegen's kotlinCodec and its Swift twin do: every singular message field not marked optional
// and every enum field present (proto3 omits a nil message and an enum's zero), and a case of every oneof, in every
// message m holds.
func checkAppsDecode(m proto.Message) error {
	b, err := proto.Marshal(m)
	if err != nil {
		return err
	}
	decoded := m.ProtoReflect().New().Interface()
	if err := proto.Unmarshal(b, decoded); err != nil {
		return err
	}
	return checkRequiredPresent(decoded.ProtoReflect())
}

// checkRequiredPresent walks one decoded message, and each message it holds, for checkAppsDecode.
func checkRequiredPresent(m protoreflect.Message) error {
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
					if err := checkRequiredPresent(list.Get(j).Message()); err != nil {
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
			if err := checkRequiredPresent(m.Get(f).Message()); err != nil {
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
		if err := s.Write(t.Context(),
			seedMessages(&rowids, makeMessage("alice", 1000, "one"), makeMessage("bob", 2000, "two"),
				makeMessage("me", 3000, "three"), makeMessage("carol", 4000, "four"))); err != nil {
			t.Fatal(err)
		}
		two, three, four := rowids[1], rowids[2], rowids[3]
		updates := observeTimeline(t, s, &corev1.ObserveTimelineRequest{ChatKey: seedKey, Limit: 3})

		snapshot, err := receiveNext(updates)
		if err != nil {
			t.Fatal(err)
		}
		want := []*corev1.TimelineRow{
			{Key: FormatTimelineKey(two), SenderName: "Bobby", Text: "two", Status: corev1.MessageStatus_MESSAGE_STATUS_DELIVERED},
			{Key: FormatTimelineKey(three), FromMe: true, Text: "three", Status: corev1.MessageStatus_MESSAGE_STATUS_PENDING},
			{Key: FormatTimelineKey(four), SenderName: "+60123", Text: "four",
				Status: corev1.MessageStatus_MESSAGE_STATUS_DELIVERED},
		}
		for i, row := range snapshot.GetRows() {
			if makeUnquoted(want[i]).SentAt = row.SentAt; row.SentAt.AsTime().UnixMilli() != int64(2000+1000*i) {
				t.Errorf("row %s was sent at %v, want %d ms", row.Key, row.SentAt.AsTime(), 2000+1000*i)
			}
		}
		if !snapshot.GetSnapshot() || !compareRows(snapshot.GetRows(), want) {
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
			}, func() string { return "update " + FormatTimelineKey(three) }},
			{"a new message slides the window", insertMessages(&rowids, makeMessage("alice", 5000, "five")), func() string {
				return fmt.Sprintf("remove %s, insert %s after %q", FormatTimelineKey(two), FormatTimelineKey(rowids[4]), FormatTimelineKey(four))
			}},
			{"a deleted message gives its place to an older one", func(q *coredb.Queries) error {
				return q.DeleteMessage(context.Background(), four)
			}, func() string {
				return fmt.Sprintf(`remove %s, insert %s after ""`, FormatTimelineKey(four), FormatTimelineKey(two))
			}},
		}
		for _, step := range steps {
			if err := s.Write(t.Context(), step.write); err != nil {
				t.Fatalf("%s: %v", step.name, err)
			}
			if update, err := receiveNext(updates); err != nil || describe(update) != step.want() {
				t.Errorf("%s: got %q (%v), want %q", step.name, describe(update), err, step.want())
			}
		}

		// A write that fails commits nothing, so the next update carries only the write after it.
		failed := errors.New("failed")
		if err := s.Write(t.Context(), func(q *coredb.Queries) error {
			if err := insertMessages(&rowids, makeMessage("bob", 6000, "never"))(q); err != nil {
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
		if update, err := receiveNext(updates); err != nil || describe(update) != "update "+FormatTimelineKey(three) {
			t.Errorf("after a failed write: got %q (%v), want only the status update of %d", describe(update), err,
				three)
		}
	})
}

func TestObserveTimelineCentresAnAnchoredWindow(t *testing.T) {
	t.Parallel()
	// An anchor is the key of the ith of the chat's rows (at), a key none of them has (past), or any string (literal).
	at := func(i int) func([]int64) string { return func(all []int64) string { return FormatTimelineKey(all[i]) } }
	past := func(all []int64) string { return FormatTimelineKey(slices.Max(all) + 1) }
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
				if err := s.Write(t.Context(), seedMessages(&all, makeNumbered(10)...)); err != nil {
					t.Fatal(err)
				}
				snapshot, err := receiveNext(observeTimeline(t, s, &corev1.ObserveTimelineRequest{ChatKey: seedKey,
					AnchorKey: tc.anchor(all), Limit: tc.limit}))
				got, want := listKeys(snapshot.GetRows()), formatTimelineKeys(all[tc.from:tc.to])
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
		if err := s.Write(t.Context(), seedMessages(&all, makeNumbered(8)...)); err != nil {
			t.Fatal(err)
		}
		updates := observeTimeline(t, s, &corev1.ObserveTimelineRequest{ChatKey: seedKey, AnchorKey: FormatTimelineKey(all[4]),
			Limit: 4})
		if snapshot, err := receiveNext(updates); err != nil ||
			!slices.Equal(listKeys(snapshot.GetRows()), formatTimelineKeys(all[3:7])) {
			t.Fatalf("snapshot %v (%v), want %v", listKeys(snapshot.GetRows()), err, formatTimelineKeys(all[3:7]))
		}
		if err := s.Write(t.Context(), func(q *coredb.Queries) error {
			return q.DeleteMessage(context.Background(), all[4])
		}); err != nil {
			t.Fatal(err)
		}
		want := fmt.Sprintf(`remove %s, insert %s after ""`, FormatTimelineKey(all[4]), FormatTimelineKey(all[2]))
		if update, err := receiveNext(updates); err != nil || describe(update) != want {
			t.Errorf("got %q (%v), want %q", describe(update), err, want)
		}
	})
}

// makeTime returns a time on 8 November 2026 in UTC, the day that ends at 16:00 in Kuala Lumpur.
func makeTime(hour, minute int) int64 {
	return time.Date(2026, 11, 8, hour, minute, 0, 0, time.UTC).UnixMilli()
}

// describeRuns returns the rows' places in their runs, in order, in short words: "first last alone".
func describeRuns(list []*corev1.TimelineRow) string {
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
			messages: []coredb.InsertMessageParams{
				makeMessage("alice", makeTime(9, 0), "a"), makeMessage("alice", makeTime(9, 1), "b"),
				makeMessage("alice", makeTime(9, 2), "c"), makeMessage("me", makeTime(9, 3), "d"),
				makeMessage("me", makeTime(9, 4), "e"), makeMessage("bob", makeTime(9, 5), "f")},
			zone: time.UTC, anchor: -1, want: "first middle last first last alone",
		},
		"two senders with one name run apart": {
			messages: []coredb.InsertMessageParams{
				makeMessage("alice", makeTime(9, 0), "a"), makeMessage("alicia", makeTime(9, 1), "b"),
				makeMessage("alicia", makeTime(9, 2), "c"), makeMessage("alice", makeTime(9, 3), "d")},
			zone: time.UTC, anchor: -1, want: "alone first last alone",
		},
		"midnight in the device's zone ends a run": {
			messages: []coredb.InsertMessageParams{
				makeMessage("bob", makeTime(15, 58), "a"), makeMessage("bob", makeTime(15, 59), "b"),
				makeMessage("bob", makeTime(16, 0), "c"), makeMessage("bob", makeTime(16, 1), "d")},
			zone: kualaLumpur, anchor: -1, want: "first last first last",
		},
		"midnight in another zone does not": {
			messages: []coredb.InsertMessageParams{
				makeMessage("bob", makeTime(15, 59), "a"), makeMessage("bob", makeTime(16, 0), "b")},
			zone: time.UTC, anchor: -1, want: "first last",
		},
		"the rows just outside the window join its edges": {
			messages: []coredb.InsertMessageParams{
				makeMessage("bob", makeTime(9, 0), "a"), makeMessage("bob", makeTime(9, 1), "b"),
				makeMessage("bob", makeTime(9, 2), "c"), makeMessage("bob", makeTime(9, 3), "d"),
				makeMessage("bob", makeTime(9, 4), "e")},
			zone: time.UTC, anchor: 2, limit: 3, want: "middle middle middle",
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				s := coreSQLite.Open(t)
				var rowids []int64
				if err := s.Write(t.Context(), func(q *coredb.Queries) error {
					if err := seedMessages(&rowids, tc.messages...)(q); err != nil {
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
					req.AnchorKey = FormatTimelineKey(rowids[tc.anchor])
				}
				snapshot, err := receiveNext(observeTimelineIn(t, s, req, tc.zone))
				if got := describeRuns(snapshot.GetRows()); err != nil || got != tc.want {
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
		if err := s.Write(t.Context(), seedMessages(&rowids, makeMessage("bob", makeTime(9, 0), "a"),
			makeMessage("bob", makeTime(9, 1), "b"))); err != nil {
			t.Fatal(err)
		}
		a, b := FormatTimelineKey(rowids[0]), FormatTimelineKey(rowids[1])
		updates := observeTimeline(t, s, &corev1.ObserveTimelineRequest{ChatKey: seedKey, Limit: 10})
		if snapshot, err := receiveNext(updates); err != nil || describeRuns(snapshot.GetRows()) != "first last" {
			t.Fatalf("snapshot runs %q (%v), want first and last", describeRuns(snapshot.GetRows()), err)
		}
		steps := []struct {
			name  string
			write func(*coredb.Queries) error
			want  func() string // once the write has committed
			runs  string
		}{
			{"the same sender's next message", insertMessages(&rowids, makeMessage("bob", makeTime(9, 2), "c")), func() string {
				return fmt.Sprintf(`update %s, insert %s after %q`, b, FormatTimelineKey(rowids[2]), b)
			}, "first middle last"},
			{"a run's middle goes", func(q *coredb.Queries) error {
				return q.DeleteMessage(context.Background(), rowids[1])
			}, func() string { return "remove " + b }, "first last"},
			{"another sender between", insertMessages(&rowids, makeMessage("alice", makeTime(9, 1), "x")), func() string {
				return fmt.Sprintf(`update %s, insert %s after %q, update %s`, a, FormatTimelineKey(rowids[3]), a,
					FormatTimelineKey(rowids[2]))
			}, "alone alone alone"},
		}
		for _, step := range steps {
			if err := s.Write(t.Context(), step.write); err != nil {
				t.Fatalf("%s: %v", step.name, err)
			}
			if update, err := receiveNext(updates); err != nil || describe(update) != step.want() {
				t.Errorf("%s: got %q (%v), want %q", step.name, describe(update), err, step.want())
			}
			// A window opened now holds the runs the update leaves.
			snapshot, err := receiveNext(observeTimeline(t, s, &corev1.ObserveTimelineRequest{ChatKey: seedKey, Limit: 10}))
			if got := describeRuns(snapshot.GetRows()); err != nil || got != step.runs {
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
			observeTimeline(t, s, &corev1.ObserveTimelineRequest{ChatKey: seedKey, Limit: 10}),
			observeTimeline(t, s, &corev1.ObserveTimelineRequest{ChatKey: seedKey, Limit: 10}),
		}
		for _, updates := range observers {
			if update, err := receiveNext(updates); err != nil || !update.GetSnapshot() || len(update.GetRows()) != 0 {
				t.Fatalf("first update %q (%v), want an empty snapshot", describe(update), err)
			}
		}
		var hello []int64
		if err := s.Write(t.Context(), insertMessages(&hello, makeMessage("alice", 1000, "hello"))); err != nil {
			t.Fatal(err)
		}
		want := fmt.Sprintf(`insert %s after ""`, FormatTimelineKey(hello[0]))
		for _, updates := range observers {
			if update, err := receiveNext(updates); err != nil || describe(update) != want {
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
		if err := s.Write(t.Context(), seedMessages(&rowids, makeMessage("alice", 1000, "committed"))); err != nil {
			t.Fatal(err)
		}
		writing, release := make(chan struct{}), make(chan struct{})
		written := make(chan error, 1)
		go func() {
			written <- s.Write(context.Background(), func(q *coredb.Queries) error {
				if err := insertMessages(&rowids, makeMessage("bob", 2000, "uncommitted"))(q); err != nil {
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
			rows, err := q.ListTimelineAtOrBefore(ctx, coredb.ListTimelineAtOrBeforeParams{ChatKey: seedKey,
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
		if err := s.Write(t.Context(), seedMessages(&rowids, makeMessage("bob", 1000, "same time"),
			makeMessage("bob", 1000, "same time"), makeMessage("bob", 1000, "same time"))); err != nil {
			t.Fatal(err)
		}
		var seqs []int64
		if err := s.Read(t.Context(), func(q *coredb.Queries) error {
			rows, err := q.ListTimelineAtOrBefore(context.Background(), coredb.ListTimelineAtOrBeforeParams{ChatKey: seedKey,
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
		orphan := makeMessage("bob", 1000, "orphan")
		orphan.ChatID = seedChatID + 1
		if err := s.Write(t.Context(), insertMessages(&rowids, orphan)); !errors.Is(err, sql.ErrNoRows) {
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
		if err := errors.Join(s.Write(t.Context(), seedMessages(&rowids, makeMessage("alice", 1000, "kept"))),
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

// A path relative to the working directory opens the file there, as a shell's path does, and not at a host its first
// folder names: core.sqlite and a network's file alike.
func TestARelativePathOpensTheFileUnderTheWorkingDirectory(t *testing.T) {
	dir := t.TempDir()
	t.Chdir(dir)
	if err := os.Mkdir("core", 0o700); err != nil {
		t.Fatal(err)
	}
	s, err := Open(t.Context(), filepath.Join("core", "core.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	network, err := OpenNetwork(filepath.Join("core", "network.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	if err := errors.Join(network.PingContext(t.Context()), network.Close(), s.Close()); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"core.sqlite", "network.sqlite"} {
		if _, err := os.Stat(filepath.Join(dir, "core", name)); err != nil {
			t.Errorf("no %s under the working directory: %v", name, err)
		}
	}
}

// A row a network's connector deletes leaves no copy of its bytes in the file or its WAL once closed.
func TestNetworkSQLiteErasesDeletedContent(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "network.sqlite")
	db, err := OpenNetwork(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	ctx := t.Context()
	if _, err := db.ExecContext(ctx, `CREATE TABLE history(data BLOB NOT NULL)`); err != nil {
		t.Fatal(err)
	}
	body := []byte(sink.Sentinel)
	if _, err := db.ExecContext(ctx, `INSERT INTO history VALUES (?)`, body); err != nil {
		t.Fatal(err)
	}
	if _, held, err := sink.FindSentinelInFile(path + "-wal"); err != nil || !held {
		t.Fatalf("the WAL holds none of the marker before deletion (%v)", err)
	}
	if _, err := db.ExecContext(ctx, `PRAGMA wal_checkpoint(TRUNCATE)`); err != nil {
		t.Fatal(err)
	}
	if _, held, err := sink.FindSentinelInFile(path); err != nil || !held {
		t.Fatalf("the database holds none of the marker after checkpointing (%v)", err)
	}
	if _, err := db.ExecContext(ctx, `DELETE FROM history`); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	for _, file := range []string{path, path + "-wal"} {
		if form, held, err := sink.FindSentinelInFile(file); err != nil || held {
			t.Errorf("%s after deletion and close holds marker: %t (%s), error: %v", filepath.Base(file), held, form, err)
		}
	}
}

// textDeletes take a message's text away for good, given its rowid: a delete, a delete for everyone, which empties it,
// and its chat's delete. The message's source id is m1.
var textDeletes = map[string]func(*coredb.Queries, int64) error{
	"deleted": func(q *coredb.Queries, rowid int64) error { return q.DeleteMessage(context.Background(), rowid) },
	"deleted for everyone": func(q *coredb.Queries, _ int64) error {
		return q.MarkPartDeleted(context.Background(), coredb.MarkPartDeletedParams{ChatID: seedChatID,
			SourceID: sql.NullString{String: "m1", Valid: true}})
	},
	"its chat deleted": func(q *coredb.Queries, _ int64) error { return q.DeleteChat(context.Background(), seedChatID) },
}

// A deleted message's text leaves core.sqlite's bytes and its WAL's by the time Erase returns, with the file open
// throughout, as the core keeps it. secure_delete zeroes the pages that held the text, its own and the search index's,
// and Erase truncates the WAL, whose frames of the write that put the text there would otherwise keep it until SQLite
// wrote over them. The text is longer than a page, so it spills onto overflow pages. The WAL holds the text first, so
// the scan is seen to find it. The chat is on show, as it is when a delete arrives: its observed query, which reads
// between commits, holds no read the checkpoint waits for, and takes the delete once Erase returns.
func TestADeletedMessagesTextLeavesTheFileAndItsWALAsEraseReturns(t *testing.T) {
	t.Parallel()
	for name, remove := range textDeletes {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				path := filepath.Join(t.TempDir(), "core.sqlite")
				s, err := Open(t.Context(), path)
				if err != nil {
					t.Fatal(err)
				}
				t.Cleanup(func() {
					if err := s.Close(); err != nil {
						t.Error(err)
					}
				})
				said := makeMessage("alice", 1000, strings.Repeat(sink.Sentinel+" ", 200))
				said.SourceID = sql.NullString{String: "m1", Valid: true}
				var rowids []int64
				if err := s.Write(t.Context(), seedMessages(&rowids, said)); err != nil {
					t.Fatal(err)
				}
				if _, held, err := sink.FindSentinelInFile(path + "-wal"); err != nil || !held {
					t.Fatalf("the WAL holds none of the message to begin with (%v)", err)
				}
				updates := observeTimeline(t, s, &corev1.ObserveTimelineRequest{ChatKey: seedKey, Limit: 10})
				if _, err := receiveNext(updates); err != nil {
					t.Fatal(err)
				}
				if err := s.Erase(t.Context(), func(q *coredb.Queries) error { return remove(q, rowids[0]) }); err != nil {
					t.Fatal(err)
				}
				select {
				case <-updates:
				case <-time.After(5 * time.Second):
					t.Error("the chat on show took nothing of the delete within 5 s")
				}
				for _, p := range []string{path, path + "-wal"} {
					if form, held, err := sink.FindSentinelInFile(p); err != nil || held {
						t.Errorf("once Erase returns, %s holds the text (%s), %v", filepath.Base(p), form, err)
					}
				}
			})
		})
	}
}

// A passive checkpoint leaves the old frames on disk until the writer resets the WAL on its next write.
func TestReusingTheWALDropsDeletedText(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	path := filepath.Join(t.TempDir(), "core.sqlite")
	s, err := Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := s.Close(); err != nil {
			t.Error(err)
		}
	})

	var rowids []int64
	if err := s.Write(ctx, seedMessages(&rowids, makeMessage("alice", 1000, sink.Sentinel))); err != nil {
		t.Fatal(err)
	}
	if err := s.Write(ctx, func(q *coredb.Queries) error { return q.DeleteMessage(ctx, rowids[0]) }); err != nil {
		t.Fatal(err)
	}

	db, err := templates.OpenMattn(ctx, database.FormatSQLiteURI(path, "mode=rw"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	})
	var busy, frames, copied int
	if err := db.QueryRowContext(ctx, "PRAGMA wal_checkpoint(PASSIVE)").Scan(&busy, &frames, &copied); err != nil {
		t.Fatal(err)
	}
	if busy != 0 || copied != frames {
		t.Fatalf("passive checkpoint reported busy=%d and copied %d of %d frames", busy, copied, frames)
	}
	wal := path + "-wal"
	if _, held, err := sink.FindSentinelInFile(wal); err != nil || !held {
		t.Fatalf("the WAL holds none of the message after the passive checkpoint (%v)", err)
	}
	if err := s.Write(ctx, writePeople(coredb.SetPersonParams{Network: testNetwork, ID: "dave"})); err != nil {
		t.Fatal(err)
	}
	if form, held, err := sink.FindSentinelInFile(wal); err != nil || held {
		t.Errorf("after the writer reused the WAL, it holds the deleted message: %t (%s), error: %v", held, form, err)
	}
}

// Deleting an account takes the people only its chats named, and keeps each person another account's chats on the
// network name: as a message's sender, the sender a reply quotes, a reaction's sender or a receipt's reader. A person
// on another network stays whatever the network's chats name.
func TestDeletingAnAccountKeepsOnlyThePeopleAnotherAccountsChatsName(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		ctx := t.Context()
		kept := map[[2]string]bool{
			{testNetwork, "alice"}: false, // the deleted account's chat names her alone
			{testNetwork, "frank"}: false, // no chat names him
			{testNetwork, "bob"}:   true,  // a sender in the other account's chat
			{testNetwork, "carol"}: true,  // quoted there
			{testNetwork, "dave"}:  true,  // reacted there
			{testNetwork, "erin"}:  true,  // read there
			{"othernet", "alice"}:  true,  // the same id on another network
		}
		err := s.Write(ctx, func(q *coredb.Queries) error {
			var rowids []int64
			if err := seedMessages(&rowids, makeMessage("alice", 1000, "hi"))(q); err != nil {
				return err
			}
			other, err := q.ReadAccount(ctx, coredb.ReadAccountParams{Network: testNetwork, LoginID: "other"})
			if err != nil {
				return err
			}
			chat, err := q.UpsertChat(ctx, coredb.UpsertChatParams{AccountID: other, Capabilities: "{}",
				Key: canon.FormatChatKey(testNetwork, "other", "conversation")})
			if err != nil {
				return err
			}
			reply := makeMessage("bob", 1000, "hi")
			reply.ChatID, reply.SourceID, reply.QuoteSender = chat, sql.NullString{String: "m1", Valid: true}, "carol"
			if err := insertMessages(&rowids, reply)(q); err != nil {
				return err
			}
			if err := q.UpsertReaction(ctx, coredb.UpsertReactionParams{ChatID: chat, SourceID: "m1", Sender: "dave",
				Emoji: "👍", Ts: 1}); err != nil {
				return err
			}
			if err := q.UpsertReceipt(ctx, coredb.UpsertReceiptParams{ChatID: chat, Reader: "erin", Kind: "m.read",
				SourceID: "m1", Ts: 1}); err != nil {
				return err
			}
			for person := range kept {
				if err := q.SetPerson(ctx, coredb.SetPersonParams{Network: person[0], ID: person[1],
					Name: person[1]}); err != nil {
					return err
				}
			}
			return nil
		})
		if err != nil {
			t.Fatal(err)
		}
		if err := s.DeleteAccount(ctx, testNetwork, "account"); err != nil {
			t.Fatal(err)
		}
		for person, want := range kept {
			err := s.Read(ctx, func(q *coredb.Queries) error {
				_, err := q.ReadPerson(ctx, coredb.ReadPersonParams{Network: person[0], ID: person[1]})
				return err
			})
			if got := err == nil; got != want || (err != nil && !errors.Is(err, sql.ErrNoRows)) {
				t.Errorf("%s on %s is kept: %t (%v); want %t", person[1], person[0], got, err, want)
			}
		}
	})
}
