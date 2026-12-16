package store

import (
	"context"
	"database/sql"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/harness/sink"
)

// heldReply is one row of reply_flag, reply_options or reply_none, as a case reads it: the message, and for options
// and none marks their Space.
type heldReply struct{ message, space string }

// readHeldReplies reads every flag and every option's (message, Space) that s holds.
func readHeldReplies(t *testing.T, s *Store) (flags, options []heldReply) {
	return readHeldRows(t, s, `SELECT message_id, '' FROM reply_flag ORDER BY message_id`),
		readHeldRows(t, s, `SELECT message_id, space_id FROM reply_options ORDER BY message_id, space_id`)
}

// readReplyNone reads every none mark's (message, Space) that s holds.
func readReplyNone(t *testing.T, s *Store) []heldReply {
	return readHeldRows(t, s, `SELECT message_id, space_id FROM reply_none ORDER BY message_id, space_id`)
}

// readHeldRows reads the (message, Space) rows query selects from s.
func readHeldRows(t *testing.T, s *Store, query string) []heldReply {
	var held []heldReply
	err := s.file.Read(t.Context(), func(tx *sql.Tx) error {
		rows, err := tx.QueryContext(t.Context(), query)
		if err != nil {
			return err
		}
		for rows.Next() {
			var h heldReply
			if err := rows.Scan(&h.message, &h.space); err != nil {
				return err
			}
			held = append(held, h)
		}
		return rows.Close()
	})
	if err != nil {
		t.Fatal(err)
	}
	return held
}

// makeTargets is the never-edited messages ids name, as a Get asks about them.
func makeTargets(ids ...string) []ReplyTarget {
	targets := make([]ReplyTarget, len(ids))
	for i, id := range ids {
		targets[i] = ReplyTarget{ID: id}
	}
	return targets
}

// answerOptions is Get's answer for message: flagged, with one option whose text is text, or none for "".
func answerOptions(message, text string) *apiv1.FlaggedMessage {
	m := &apiv1.FlaggedMessage{Id: message}
	if text != "" {
		m.Options = []*apiv1.SuggestionOption{{Text: text}}
	}
	return m
}

// seedReplies writes the seeded chat with alice's messages m1 and m2, each flagged and holding Space s's options.
func seedReplies(q *coredb.Queries) error {
	if err := seedChat(q); err != nil {
		return err
	}
	var rowids []int64
	if err := insertMessages(&rowids, makePart("alice", 1000, "Lunch?", "m1", "", ""),
		makePart("alice", 2000, "Or dinner?", "m2", "", ""))(q); err != nil {
		return err
	}
	_, err := KeepReplies(context.Background(), q, seedKey, "s", makeTargets("m1", "m2"),
		[]*apiv1.FlaggedMessage{answerOptions("m1", sink.Sentinel), answerOptions("m2", sink.Sentinel)})
	return err
}

// An edit of a message, its delete for everyone or for the user, and the user's own reply to it drop its options, and
// nothing else: the other message keeps its options and both keep their flags. A rewrite the sender did not make, and
// another person's reply, change nothing.
func TestAMessagesOptionsGoAtItsEditItsDeleteOrTheUsersReply(t *testing.T) {
	t.Parallel()
	both := []heldReply{{"m1", "s"}, {"m2", "s"}}
	for name, tc := range map[string]struct {
		change func(context.Context, *coredb.Queries) error
		want   []heldReply
	}{
		"an edit": {change: func(ctx context.Context, q *coredb.Queries) error {
			return q.EditPart(ctx, coredb.EditPartParams{ChatID: seedChatID, SourceID: sql.NullString{String: "m1",
				Valid: true}, Text: "Brunch?", EditedTs: 3000, Kind: makeMessage("alice", 0, "").Kind})
		}, want: []heldReply{{"m2", "s"}}},
		"a delete for everyone": {change: func(ctx context.Context, q *coredb.Queries) error {
			return q.MarkPartDeleted(ctx, coredb.MarkPartDeletedParams{ChatID: seedChatID,
				SourceID: sql.NullString{String: "m1", Valid: true}})
		}, want: []heldReply{{"m2", "s"}}},
		"a delete for the user": {change: func(ctx context.Context, q *coredb.Queries) error {
			return q.DeleteMessagePart(ctx, coredb.DeleteMessagePartParams{ChatID: seedChatID,
				SourceID: sql.NullString{String: "m1", Valid: true}})
		}, want: []heldReply{{"m2", "s"}}},
		"the user's reply": {change: func(_ context.Context, q *coredb.Queries) error {
			var rowids []int64
			return insertMessages(&rowids, makePart("me", 4000, "Sure", "r1", "", "m1"))(q)
		}, want: []heldReply{{"m2", "s"}}},
		"another person's reply": {change: func(_ context.Context, q *coredb.Queries) error {
			var rowids []int64
			return insertMessages(&rowids, makePart("bob", 4000, "Me too", "r1", "", "m1"))(q)
		}, want: both},
		"a rewrite the sender did not make": {change: func(ctx context.Context, q *coredb.Queries) error {
			return q.RewritePart(ctx, coredb.RewritePartParams{ChatID: seedChatID, SourceID: sql.NullString{
				String: "m1", Valid: true}, Text: "Lunch?", Kind: makeMessage("alice", 0, "").Kind})
		}, want: both},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			s := coreSQLite.Open(t)
			if err := s.Write(t.Context(), seedReplies); err != nil {
				t.Fatal(err)
			}
			if err := s.Write(t.Context(), func(q *coredb.Queries) error { return tc.change(t.Context(), q) }); err != nil {
				t.Fatal(err)
			}
			flags, options := readHeldReplies(t, s)
			if !slices.Equal(options, tc.want) {
				t.Errorf("the options held: got %v, want %v", options, tc.want)
			}
			if want := []heldReply{{"m1", ""}, {"m2", ""}}; !slices.Equal(flags, want) {
				t.Errorf("the flags held: got %v, want both kept", flags)
			}
		})
	}
}

// A chat's flags, options and none marks go with the chat, those of a message it no longer holds too: once its delete,
// or its account's, returns, core.sqlite holds none of them, and neither the file nor its WAL holds the options' text,
// which is longer than a page so it spills onto overflow pages the scrub must reach too.
func TestAChatsEraseLeavesNoFlagNoOptionAndNoneOfItsText(t *testing.T) {
	t.Parallel()
	for name, erase := range chatErases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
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
			long := strings.Repeat(sink.Sentinel+" ", 200)
			if err := s.Write(t.Context(), func(q *coredb.Queries) error {
				if err := seedReplies(q); err != nil {
					return err
				}
				if _, err := KeepReplies(t.Context(), q, seedKey, "s", makeTargets("m1"),
					[]*apiv1.FlaggedMessage{answerOptions("m1", long)}); err != nil {
					return err
				}
				if _, err := KeepGeneratedReply(t.Context(), q, seedKey, "other", ReplyTarget{ID: "m2"}, nil); err != nil {
					return err
				}
				// No message's delete takes these, so only the chat's cascade can.
				return q.KeepReplyOptions(t.Context(), coredb.KeepReplyOptionsParams{ChatID: seedChatID,
					MessageID: "gone", SpaceID: "s", Options: []byte(long)})
			}); err != nil {
				t.Fatal(err)
			}
			if _, held, err := sink.FindSentinelInFile(path + "-wal"); err != nil || !held {
				t.Fatalf("the WAL holds none of the options to begin with (%v)", err)
			}
			if err := erase(t.Context(), s); err != nil {
				t.Fatal(err)
			}
			if flags, options := readHeldReplies(t, s); len(flags) != 0 || len(options) != 0 {
				t.Errorf("core.sqlite holds %d flags and %d options, want none", len(flags), len(options))
			}
			if none := readReplyNone(t, s); len(none) != 0 {
				t.Errorf("core.sqlite holds the none marks %v, want none", none)
			}
			for _, p := range []string{path, path + "-wal"} {
				if form, held, err := sink.FindSentinelInFile(p); err != nil || held {
					t.Errorf("once the erase returns, %s holds the options (%s), %v", filepath.Base(p), form, err)
				}
			}
		})
	}
}

// Get's answer is kept for the Space asked about: a message answered with options holds them, and is flagged; one
// answered flagged with none, or not answered at all, holds none for that Space, while another Space's stay; and a
// message not asked about is not kept, whatever the answer says.
func TestGetsAnswerIsKeptForTheMessagesAskedAlone(t *testing.T) {
	t.Parallel()
	s := coreSQLite.Open(t)
	if err := s.Write(t.Context(), func(q *coredb.Queries) error {
		var rowids []int64
		if err := seedMessages(&rowids, makePart("alice", 1000, "Lunch?", "m1", "", ""),
			makePart("alice", 2000, "Or dinner?", "m2", "", ""), makePart("alice", 3000, "Or both?", "m3", "", ""))(
			q); err != nil {
			return err
		}
		for _, space := range []string{"s", "other"} {
			if _, err := KeepReplies(t.Context(), q, seedKey, space, makeTargets("m2", "m3"),
				[]*apiv1.FlaggedMessage{answerOptions("m2", "old"), answerOptions("m3", "old")}); err != nil {
				return err
			}
		}
		_, err := KeepReplies(t.Context(), q, seedKey, "s", makeTargets("m1", "m2", "m3", "m4"), []*apiv1.FlaggedMessage{
			answerOptions("m1", "new"), answerOptions("m2", ""), answerOptions("m5", "unasked"),
		})
		return err
	}); err != nil {
		t.Fatal(err)
	}
	flags, options := readHeldReplies(t, s)
	if want := []heldReply{{"m1", ""}, {"m2", ""}, {"m3", ""}}; !slices.Equal(flags, want) {
		t.Errorf("the flags held: got %v, want %v", flags, want)
	}
	if want := []heldReply{{"m1", "s"}, {"m2", "other"}, {"m3", "other"}}; !slices.Equal(options, want) {
		t.Errorf("the options held: got %v, want %v", options, want)
	}
}

// An answer that arrives after the message it was asked about changed keeps none of its options: an edit, the user's
// own reply, or a delete for everyone or for the user dropped what the message held (reply_options_edit,
// reply_options_reply, reply_options_delete), and the answer, made for the message as it was, must not bring them
// back. A message unchanged since the ask keeps its options.
func TestAnAnswerKeepsNoOptionsForAMessageChangedSinceItWasAsked(t *testing.T) {
	t.Parallel()
	m1 := sql.NullString{String: "m1", Valid: true}
	for name, tc := range map[string]struct {
		change func(context.Context, *coredb.Queries) error
		want   []heldReply
	}{
		"an edit": {change: func(ctx context.Context, q *coredb.Queries) error {
			return q.EditPart(ctx, coredb.EditPartParams{ChatID: seedChatID, SourceID: m1, Text: "Brunch?",
				EditedTs: 3000, Kind: makeMessage("alice", 0, "").Kind})
		}},
		"the user's reply": {change: func(_ context.Context, q *coredb.Queries) error {
			var rowids []int64
			return insertMessages(&rowids, makePart("me", 4000, "Sure", "r1", "", "m1"))(q)
		}},
		"a delete for everyone": {change: func(ctx context.Context, q *coredb.Queries) error {
			return q.MarkPartDeleted(ctx, coredb.MarkPartDeletedParams{ChatID: seedChatID, SourceID: m1})
		}},
		"a delete for the user": {change: func(ctx context.Context, q *coredb.Queries) error {
			return q.DeleteMessagePart(ctx, coredb.DeleteMessagePartParams{ChatID: seedChatID, SourceID: m1})
		}},
		"no change": {change: func(context.Context, *coredb.Queries) error { return nil },
			want: []heldReply{{"m1", "s"}}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			s := coreSQLite.Open(t)
			if err := s.Write(t.Context(), func(q *coredb.Queries) error {
				var rowids []int64
				return seedMessages(&rowids, makePart("alice", 1000, "Lunch?", "m1", "", ""))(q)
			}); err != nil {
				t.Fatal(err)
			}
			asked, err := s.ListReplyTargets(t.Context(), seedKey, "", 50)
			if err != nil {
				t.Fatal(err)
			}
			if err := s.Write(t.Context(), func(q *coredb.Queries) error {
				if err := tc.change(t.Context(), q); err != nil {
					return err
				}
				_, err := KeepReplies(t.Context(), q, seedKey, "s", asked,
					[]*apiv1.FlaggedMessage{answerOptions("m1", sink.Sentinel)})
				return err
			}); err != nil {
				t.Fatal(err)
			}
			if _, options := readHeldReplies(t, s); !slices.Equal(options, tc.want) {
				t.Errorf("the options held: got %v, want %v", options, tc.want)
			}
		})
	}
}

// A keep reports whether it dropped or replaced options the phone held, whose words its write would leave in the WAL:
// an answer of none for held options, or different options in their place, does; a first answer, the same answer
// again, or none where none is held does not.
func TestAKeepReportsTheOptionsItDroppedOrReplaced(t *testing.T) {
	t.Parallel()
	s := coreSQLite.Open(t)
	if err := s.Write(t.Context(), func(q *coredb.Queries) error {
		var rowids []int64
		return seedMessages(&rowids, makePart("alice", 1000, "Lunch?", "m1", "", ""))(q)
	}); err != nil {
		t.Fatal(err)
	}
	for i, step := range []struct {
		answer string
		want   bool
	}{{"Sure", false}, {"Sure", false}, {"Later", true}, {"", true}, {"", false}} {
		if err := s.Write(t.Context(), func(q *coredb.Queries) error {
			dropped, err := KeepReplies(t.Context(), q, seedKey, "s", makeTargets("m1"),
				[]*apiv1.FlaggedMessage{answerOptions("m1", step.answer)})
			if err == nil && dropped != step.want {
				t.Errorf("keep %d (%q): reports dropping options: %t, want %t", i, step.answer, dropped, step.want)
			}
			return err
		}); err != nil {
			t.Fatal(err)
		}
	}
}

// A new state drops the options of each chat it no longer lists in the Space they were held for, and of each Space it
// no longer lists; a Space it lists keeps its chats' options whether or not it is paid for. The drop reports that it
// dropped some, so its write erases, and a drop that finds nothing more to drop reports none.
func TestAStateDropsTheOptionsOfWhatItNoLongerLists(t *testing.T) {
	t.Parallel()
	s := coreSQLite.Open(t)
	if err := s.Write(t.Context(), func(q *coredb.Queries) error {
		var rowids []int64
		if err := seedMessages(&rowids, makePart("alice", 1000, "Lunch?", "m1", "", ""))(q); err != nil {
			return err
		}
		for _, space := range []string{"lapsed", "unassigned", "left"} {
			if _, err := KeepReplies(t.Context(), q, seedKey, space, makeTargets("m1"),
				[]*apiv1.FlaggedMessage{answerOptions("m1", sink.Sentinel)}); err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	spaces := NewSpaces(&apiv1.GetStateResponse{Spaces: []*apiv1.Space{
		{Id: "lapsed", Chats: []string{seedKey}},
		{Id: "unassigned", Entitlement: &apiv1.Entitlement{}, Chats: []string{"another-chat"}},
	}})
	for i, want := range []bool{true, false} {
		if err := s.Write(t.Context(), func(q *coredb.Queries) error {
			dropped, err := DropUnlistedReplyOptions(t.Context(), q, spaces)
			if err == nil && dropped != want {
				t.Errorf("drop %d: reports dropping options: %t, want %t", i, dropped, want)
			}
			return err
		}); err != nil {
			t.Fatal(err)
		}
	}
	if _, options := readHeldReplies(t, s); !slices.Equal(options, []heldReply{{"m1", "lapsed"}}) {
		t.Errorf("the options held: got %v, want the lapsed Space's alone", options)
	}
}

// The message an Ask is about is found only when the server could make options for it: someone else's, written, not
// deleted, and flagged as needing a reply. Any other is found as none, so Ask sends nothing for it; the server would
// refuse it unflagged after the message, its context and the user's words had crossed (C21).
func TestAnAskFindsOnlyAFlaggedMessageAReplyCouldAnswer(t *testing.T) {
	t.Parallel()
	s := coreSQLite.Open(t)
	call := makePart("bob", 3000, "", "m3", "", "")
	call.Kind = corev1.RowKind_ROW_KIND_CALL
	var rowids []int64
	if err := s.Write(t.Context(), func(q *coredb.Queries) error {
		if err := seedChat(q); err != nil {
			return err
		}
		if err := insertMessages(&rowids, makePart("alice", 1000, "Lunch?", "m1", "", ""),
			makePart("alice", 2000, "Or dinner?", "m2", "", ""), call, makePart("me", 4000, "Sure", "m4", "", ""),
			makePart("alice", 5000, "Oops", "m5", "", ""))(q); err != nil {
			return err
		}
		if err := KeepReplyFlags(t.Context(), q, seedChatID, []string{"m1", "m3", "m4", "m5"}); err != nil {
			return err
		}
		return q.MarkPartDeleted(t.Context(), coredb.MarkPartDeletedParams{ChatID: seedChatID,
			SourceID: sql.NullString{String: "m5", Valid: true}})
	}); err != nil {
		t.Fatal(err)
	}
	for name, tc := range map[string]struct {
		row  int
		want string
	}{
		"a flagged message":          {row: 0, want: "m1"},
		"a message never flagged":    {row: 1},
		"a flagged call":             {row: 2},
		"the user's own, flagged":    {row: 3},
		"a flagged message, deleted": {row: 4},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			target, found, err := s.FindReplyTarget(t.Context(), seedKey, FormatTimelineKey(rowids[tc.row]))
			if err != nil || found != (tc.want != "") || target.ID != tc.want {
				t.Errorf("FindReplyTarget = %v, %v, %v; want %q", target, found, err, tc.want)
			}
		})
	}
}

// The messages a window asks about are the incoming ones it shows: once for all their parts, never the user's own,
// one deleted for everyone, or a call; and only those in the rows the window shows. Each carries when it was last
// edited over all its parts, one the window does not show included.
func TestAWindowAsksAboutTheIncomingMessagesItShows(t *testing.T) {
	t.Parallel()
	s := coreSQLite.Open(t)
	call := makePart("bob", 5000, "", "m5", "", "")
	call.Kind = corev1.RowKind_ROW_KIND_CALL
	var rowids []int64
	if err := s.Write(t.Context(), func(q *coredb.Queries) error {
		if err := seedChat(q); err != nil {
			return err
		}
		if err := insertMessages(&rowids, makePart("alice", 1000, "Lunch?", "m1", "a", ""),
			makePart("alice", 1000, "At 12", "m1", "b", ""), makePart("me", 2000, "Sure", "m2", "", ""),
			makePart("alice", 3000, "Oops", "m3", "", ""), makePart("bob", 4000, "Me too", "m4", "", ""),
			call)(q); err != nil {
			return err
		}
		if err := q.EditPart(t.Context(), coredb.EditPartParams{ChatID: seedChatID, SourceID: sql.NullString{
			String: "m1", Valid: true}, Part: "b", Text: "At 1", EditedTs: 4500,
			Kind: corev1.RowKind_ROW_KIND_MESSAGE}); err != nil {
			return err
		}
		return q.MarkPartDeleted(t.Context(), coredb.MarkPartDeletedParams{ChatID: seedChatID,
			SourceID: sql.NullString{String: "m3", Valid: true}})
	}); err != nil {
		t.Fatal(err)
	}
	m1 := ReplyTarget{ID: "m1", EditedTs: 4500}
	for name, tc := range map[string]struct {
		anchor string
		limit  int64
		want   []ReplyTarget
	}{
		"the newest rows, all of them":       {limit: 50, want: []ReplyTarget{m1, {ID: "m4"}}},
		"the newest three rows":              {limit: 3, want: []ReplyTarget{{ID: "m4"}}},
		"around the user's own message":      {anchor: FormatTimelineKey(rowids[2]), limit: 3, want: []ReplyTarget{m1}},
		"the first part alone, edited apart": {anchor: FormatTimelineKey(rowids[0]), limit: 1, want: []ReplyTarget{m1}},
		"a chat the phone does not hold":     {limit: 50},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			chat := seedKey
			if tc.want == nil {
				chat = "missing"
			}
			got, err := s.ListReplyTargets(t.Context(), chat, tc.anchor, tc.limit)
			if err != nil || !slices.Equal(got, tc.want) {
				t.Errorf("the window asks about %v (%v), want %v", got, err, tc.want)
			}
		})
	}
}

// A miss is a flagged message of the window that the Space has no options for, no none mark, and no reply of the
// user's; the misses are listed newest first, and another Space's options or mark count for nothing.
func TestAMissIsAFlaggedMessageTheSpaceHasNothingFor(t *testing.T) {
	t.Parallel()
	s := coreSQLite.Open(t)
	reply := makePart("me", 7000, "Sure", "r", "", "m3")
	reply.Status = corev1.MessageStatus_MESSAGE_STATUS_SENT
	if err := s.Write(t.Context(), func(q *coredb.Queries) error {
		var rowids []int64
		if err := seedMessages(&rowids, makePart("alice", 1000, "Lunch?", "m1", "", ""),
			makePart("alice", 2000, "Dinner?", "m2", "", ""), makePart("alice", 3000, "Brunch?", "m3", "", ""),
			makePart("alice", 4000, "Tea?", "m4", "", ""), makePart("alice", 5000, "Hello", "m5", "", ""),
			makePart("alice", 6000, "Coffee?", "m6", "", ""), reply)(q); err != nil {
			return err
		}
		if err := KeepReplyFlags(t.Context(), q, seedChatID, []string{"m1", "m2", "m3", "m4", "m6"}); err != nil {
			return err
		}
		if _, err := KeepReplies(t.Context(), q, seedKey, "s", makeTargets("m1"),
			[]*apiv1.FlaggedMessage{answerOptions("m1", "Sure")}); err != nil {
			return err
		}
		if _, err := KeepReplies(t.Context(), q, seedKey, "other", makeTargets("m4"),
			[]*apiv1.FlaggedMessage{answerOptions("m4", "Sure")}); err != nil {
			return err
		}
		if _, err := KeepGeneratedReply(t.Context(), q, seedKey, "s", ReplyTarget{ID: "m2"}, nil); err != nil {
			return err
		}
		_, err := KeepGeneratedReply(t.Context(), q, seedKey, "other", ReplyTarget{ID: "m6"}, nil)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	got, err := s.ListReplyMisses(t.Context(), seedKey, "", 50, "s")
	if want := makeTargets("m6", "m4"); err != nil || !slices.Equal(got, want) {
		t.Errorf("the misses are %v (%v); want %v", got, err, want)
	}
}

// A generation's answer keeps its options for the message as it was listed, and a refusal, a failure, an answer of
// none or an answer for a message changed since marks it as having none, which the chat's next open clears. Replacing
// different options is reported, so the write erases.
func TestAGeneratedAnswerKeepsItsOptionsOrMarksTheMessageNone(t *testing.T) {
	t.Parallel()
	sure := []*apiv1.SuggestionOption{{Text: "Sure"}}
	for name, tc := range map[string]struct {
		held     string
		listed   int64
		options  []*apiv1.SuggestionOption
		kept     []heldReply
		none     []heldReply
		replaced bool
	}{
		"options":                            {options: sure, kept: []heldReply{{"m1", "s"}}},
		"options in place of others held":    {held: "Later", options: sure, kept: []heldReply{{"m1", "s"}}, replaced: true},
		"a refusal or none":                  {none: []heldReply{{"m1", "s"}}},
		"options for a message edited since": {listed: 1, options: sure, none: []heldReply{{"m1", "s"}}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			s := coreSQLite.Open(t)
			if err := s.Write(t.Context(), func(q *coredb.Queries) error {
				var rowids []int64
				if err := seedMessages(&rowids, makePart("alice", 1000, "Lunch?", "m1", "", ""))(q); err != nil {
					return err
				}
				if tc.held == "" {
					return KeepReplyFlags(t.Context(), q, seedChatID, []string{"m1"})
				}
				_, err := KeepReplies(t.Context(), q, seedKey, "s", makeTargets("m1"),
					[]*apiv1.FlaggedMessage{answerOptions("m1", tc.held)})
				return err
			}); err != nil {
				t.Fatal(err)
			}
			if err := s.Write(t.Context(), func(q *coredb.Queries) error {
				replaced, err := KeepGeneratedReply(t.Context(), q, seedKey, "s", ReplyTarget{ID: "m1",
					EditedTs: tc.listed}, tc.options)
				if err == nil && replaced != tc.replaced {
					t.Errorf("the keep reports replacing options: %t, want %t", replaced, tc.replaced)
				}
				return err
			}); err != nil {
				t.Fatal(err)
			}
			if _, options := readHeldReplies(t, s); !slices.Equal(options, tc.kept) {
				t.Errorf("the options held: got %v, want %v", options, tc.kept)
			}
			if none := readReplyNone(t, s); !slices.Equal(none, tc.none) {
				t.Errorf("the none marks: got %v, want %v", none, tc.none)
			}
			if err := s.ClearReplyNone(t.Context(), seedKey); err != nil {
				t.Fatal(err)
			}
			if none := readReplyNone(t, s); len(none) != 0 {
				t.Errorf("after the chat's open the none marks are %v; want none", none)
			}
		})
	}
}
