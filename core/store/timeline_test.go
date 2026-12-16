package store

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/canon"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/harness/sink"
)

func TestTheTimelineShowsAnEditAndOrdersReactionsByCountThenFirstUse(t *testing.T) {
	t.Parallel()
	for window, anchored := range timelineWindows {
		t.Run(window, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				ctx := t.Context()
				s := coreSQLite.Open(t)
				var rowids []int64
				if err := s.Write(ctx, seedMessages(&rowids, makeMessage("me", 1000, sink.Sentinel),
					makePart("bob", 2000, sink.Sentinel, "target", "", ""))); err != nil {
					t.Fatal(err)
				}
				if err := s.Write(ctx, func(q *coredb.Queries) error {
					if err := q.EditMessage(ctx, coredb.EditMessageParams{Rowid: rowids[1], Text: sink.Sentinel,
						EditedTs: 3000}); err != nil {
						return err
					}
					for _, r := range []coredb.UpsertReactionParams{
						{Sender: "alice", Emoji: "👍", Ts: 8000},
						{Sender: "me", Emoji: "👍", Ts: 9000, FromMe: true},
						{Sender: "bob", Emoji: "👍", Ts: 10000},
						{Sender: "dave", Emoji: "❤️", Ts: 6000},
						{Sender: "carol", Emoji: "😂", Ts: 5000},
					} {
						r.ChatID, r.SourceID = seedChatID, "target"
						if err := q.UpsertReaction(ctx, r); err != nil {
							return err
						}
					}
					return nil
				}); err != nil {
					t.Fatal(err)
				}
				req := &corev1.ObserveTimelineRequest{ChatKey: seedKey, Limit: 2}
				if anchored {
					req.AnchorKey = FormatTimelineKey(rowids[0])
				}
				update, err := receiveNext(observeTimeline(t, s, req))
				if err != nil {
					t.Fatal(err)
				}
				rows := update.GetRows()
				if len(rows) != 2 {
					t.Fatalf("got %d rows, want two", len(rows))
				}
				if rows[0].GetEdited() || len(rows[0].GetReactions()) != 0 {
					t.Error("the pending row has an edit or reactions")
				}
				if !rows[1].GetEdited() {
					t.Error("the edited row has no edit mark")
				}
				want := []*corev1.TimelineRow_Reaction{
					{Emoji: "👍", Count: 3, Mine: true}, {Emoji: "😂", Count: 1}, {Emoji: "❤️", Count: 1},
				}
				got := rows[1].GetReactions()
				if len(got) != len(want) {
					t.Fatalf("got %d reactions, want %d", len(got), len(want))
				}
				for i, reaction := range got {
					if !proto.Equal(reaction, want[i]) {
						t.Errorf("reaction %d has the wrong emoji, count or ownership", i)
					}
				}
			})
		})
	}
}

func TestTheTimelineOpensLocalDaysAndJoinsTheUsersSenderIDs(t *testing.T) {
	t.Parallel()
	const (
		first = corev1.RunPosition_RUN_POSITION_FIRST
		last  = corev1.RunPosition_RUN_POSITION_LAST
	)
	for _, c := range []struct {
		name string
		days []bool
		runs []corev1.RunPosition
	}{
		{"the whole chat", []bool{true, false, true, false}, []corev1.RunPosition{first, last, first, last}},
		{"the oldest visible row has a same-day predecessor", []bool{false, true, false}, []corev1.RunPosition{last, first, last}},
	} {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				s := coreSQLite.Open(t)
				zone := time.FixedZone("UTC-05", -5*60*60)
				midnight := time.Date(2026, time.December, 5, 0, 0, 0, 0, zone)
				var messages []coredb.InsertMessageParams
				for i, sender := range []string{"phone", "lid", "lid", "phone"} {
					at := midnight.Add(time.Duration(i-2) * time.Minute)
					message := makeMessage(sender, at.UnixMilli(), sink.Sentinel)
					message.FromMe = true
					messages = append(messages, message)
				}
				var rowids []int64
				if err := s.Write(t.Context(), seedMessages(&rowids, messages...)); err != nil {
					t.Fatal(err)
				}
				req := &corev1.ObserveTimelineRequest{ChatKey: seedKey, Limit: uint32(len(c.days))}
				update, err := receiveNext(observeTimelineIn(t, s, req, zone))
				if err != nil {
					t.Fatal(err)
				}
				rows := update.GetRows()
				if len(rows) != len(c.days) {
					t.Fatalf("got %d rows, want %d", len(rows), len(c.days))
				}
				for i, row := range rows {
					if row.GetOpensDay() != c.days[i] || row.GetRun() != c.runs[i] {
						t.Errorf("row %d opens day %t, run %s; want %t, %s",
							i, row.GetOpensDay(), row.GetRun(), c.days[i], c.runs[i])
					}
				}
			})
		})
	}
}

// makePart returns a message part in seedKey's chat with the network id id and the part id partID, which replies to the
// message replyTo, or none when replyTo is empty.
func makePart(sender string, sortTS int64, text, id, partID, replyTo string) coredb.InsertMessageParams {
	m := makeMessage(sender, sortTS, text)
	m.SourceID, m.Part, m.ReplyTo = sql.NullString{String: id, Valid: true}, partID, replyTo
	return m
}

// addMedia returns m with the media media_json holds.
func addMedia(m coredb.InsertMessageParams, mediaJSON string) coredb.InsertMessageParams {
	m.MediaJson = mediaJSON
	return m
}

// photo is a photo's media, as media_json holds it.
const photo = `{"msgtype":"m.image","info":{"mimetype":"image/jpeg","w":800,"h":600}}`

// voice is a 7-second voice note's media, as media_json holds it.
const voice = `{"msgtype":"m.audio","info":{"mimetype":"audio/ogg","duration":7000},"org.matrix.msc3245.voice":{}}`

// videoCall is a video call's media, as media_json holds it: upstream's call action alone.
const videoCall = `{"msgtype":"m.text","body":"","com.beeper.action_message":{"type":"call","call_type":"video"}}`

// reply is the row each quote case observes: bob's answer to the message "q".
var reply = makePart("bob", 9000, "Sounds good", "r", "", "q")

// addQuoteCopy returns the reply m with the copy of its target that its network sent with it: from sender, or the
// user's own where fromMe is set, with its text and the media media_json holds.
func addQuoteCopy(m coredb.InsertMessageParams, sender string, fromMe bool, text, mediaJSON string,
) coredb.InsertMessageParams {
	m.QuoteSender, m.QuoteFromMe, m.QuoteText, m.QuoteMediaJson = sender, fromMe, text, mediaJSON
	return m
}

// setQuotedPart sets the part of the message the reply m replies to, as a network may name it.
func setQuotedPart(m coredb.InsertMessageParams, partID string) coredb.InsertMessageParams {
	m.ReplyToPart = sql.NullString{String: partID, Valid: true}
	return m
}

// deleteForEveryone deletes the message id's only part for everyone, as its sender did.
func deleteForEveryone(id string) func(*coredb.Queries) error {
	return func(q *coredb.Queries) error {
		return q.MarkPartDeleted(context.Background(), coredb.MarkPartDeletedParams{ChatID: seedChatID,
			SourceID: sql.NullString{String: id, Valid: true}, Part: ""})
	}
}

// quoteCases are the quotes a reply shows. Each case writes the chat and its rows, the last of them the reply, then
// its first write, if any, and opens its timeline; then it makes its later write, if any. The reply then quotes the
// message whose line is want, with its kind none where want names none, in the snapshot or in the update, and none
// with no want.
var quoteCases = map[string]struct {
	rows         []coredb.InsertMessageParams
	first, later func(*coredb.Queries) error
	want         *corev1.MessageSummary
}{
	"someone else's message, by their name": {
		rows: []coredb.InsertMessageParams{makePart("alice", 1000, "Lunch at 12?", "q", "", ""), reply},
		want: &corev1.MessageSummary{SenderName: "Alice", Text: "Lunch at 12?"},
	},
	"the user's own message, with no name": {
		rows: []coredb.InsertMessageParams{makePart("me", 1000, "I'll book", "q", "", ""), reply},
		want: &corev1.MessageSummary{FromMe: true, Text: "I'll book"},
	},
	"a sender known only by number, by it": {
		rows: []coredb.InsertMessageParams{makePart("carol", 1000, "Who's in?", "q", "", ""), reply},
		want: &corev1.MessageSummary{SenderName: "+60123", Text: "Who's in?"},
	},
	"a reply to none, none": {
		rows: []coredb.InsertMessageParams{makePart("alice", 1000, "Lunch at 12?", "q", "", ""),
			makePart("bob", 9000, "Sounds good", "r", "", "")},
	},
	"a message the phone does not hold, with no copy, none": {
		rows: []coredb.InsertMessageParams{reply},
	},
	"a message the phone does not hold, by the copy its reply carries": {
		rows: []coredb.InsertMessageParams{addQuoteCopy(reply, "alice", false, "Lunch at 12?", "")},
		want: &corev1.MessageSummary{SenderName: "Alice", Text: "Lunch at 12?"},
	},
	"the user's own message the phone does not hold, by its copy, with no name": {
		rows: []coredb.InsertMessageParams{addQuoteCopy(reply, "", true, "I'll book", "")},
		want: &corev1.MessageSummary{FromMe: true, Text: "I'll book"},
	},
	"a copy from someone the phone has no name for, with no name": {
		rows: []coredb.InsertMessageParams{addQuoteCopy(reply, "dave", false, "Who's in?", "")},
		want: &corev1.MessageSummary{Text: "Who's in?"},
	},
	"a photo the phone does not hold, by its copy's kind alone": {
		rows: []coredb.InsertMessageParams{addQuoteCopy(reply, "alice", false, "", photo)},
		want: &corev1.MessageSummary{SenderName: "Alice", MediaKind: corev1.MediaKind_MEDIA_KIND_PHOTO},
	},
	"a voice note the phone does not hold, by its copy's kind and length": {
		rows: []coredb.InsertMessageParams{addQuoteCopy(reply, "alice", false, "", voice)},
		want: &corev1.MessageSummary{SenderName: "Alice", MediaKind: corev1.MediaKind_MEDIA_KIND_VOICE,
			DurationMs: 7000},
	},
	"a message the phone holds, by the copy as sent": {
		rows: []coredb.InsertMessageParams{makePart("alice", 1000, "Lunch at 12?", "q", "", ""),
			addQuoteCopy(reply, "alice", false, "Lunch at noon?", "")},
		want: &corev1.MessageSummary{SenderName: "Alice", Text: "Lunch at noon?"},
	},
	"a quoted message its sender edits, with a copy, as sent until the device check": {
		rows: []coredb.InsertMessageParams{makePart("alice", 1000, "Lunch at 12?", "q", "", ""),
			addQuoteCopy(reply, "alice", false, "Lunch at 12?", "")},
		later: func(q *coredb.Queries) error {
			return q.EditPart(context.Background(), coredb.EditPartParams{ChatID: seedChatID,
				SourceID: sql.NullString{String: "q", Valid: true}, Part: "", Text: "Lunch at 1?", EditedTs: 9500,
				Kind: corev1.RowKind_ROW_KIND_MESSAGE})
		},
		want: &corev1.MessageSummary{SenderName: "Alice", Text: "Lunch at 12?"},
	},
	"a quoted message deleted for everyone, with a copy, none": {
		rows: []coredb.InsertMessageParams{makePart("alice", 1000, "Lunch at 12?", "q", "", ""),
			addQuoteCopy(reply, "alice", false, "Lunch at 12?", "")},
		later: deleteForEveryone("q"),
	},
	"a message of several parts, its first part, as bridgev2 finds it": {
		rows: []coredb.InsertMessageParams{makePart("alice", 1000, "the second", "q", "b", ""),
			makePart("alice", 1000, "the first", "q", "a", ""), reply},
		want: &corev1.MessageSummary{SenderName: "Alice", Text: "the first"},
	},
	"a message of several parts, the part its reply names, as bridgev2 finds it": {
		rows: []coredb.InsertMessageParams{makePart("alice", 1000, "the first", "q", "a", ""),
			makePart("alice", 1000, "the second", "q", "b", ""), setQuotedPart(reply, "b")},
		want: &corev1.MessageSummary{SenderName: "Alice", Text: "the second"},
	},
	"a part its reply names that the phone does not hold, none": {
		rows: []coredb.InsertMessageParams{makePart("alice", 1000, "the first", "q", "a", ""), setQuotedPart(reply, "c")},
	},
	"a message that arrives after its reply, once it arrives": {
		rows:  []coredb.InsertMessageParams{reply},
		later: insertMessages(new([]int64), makePart("alice", 1000, "Lunch at 12?", "q", "", "")),
		want:  &corev1.MessageSummary{SenderName: "Alice", Text: "Lunch at 12?"},
	},
	"a quoted message its sender edits, with no copy, as edited": {
		rows: []coredb.InsertMessageParams{makePart("alice", 1000, "Lunch at 12?", "q", "", ""), reply},
		later: func(q *coredb.Queries) error {
			return q.EditPart(context.Background(), coredb.EditPartParams{ChatID: seedChatID,
				SourceID: sql.NullString{String: "q", Valid: true}, Part: "", Text: "Lunch at 1?", EditedTs: 9500,
				Kind: corev1.RowKind_ROW_KIND_MESSAGE})
		},
		want: &corev1.MessageSummary{SenderName: "Alice", Text: "Lunch at 1?"},
	},
	"a quoted message deleted for everyone, none": {
		rows:  []coredb.InsertMessageParams{addMedia(makePart("alice", 1000, "look", "q", "", ""), photo), reply},
		later: deleteForEveryone("q"),
	},
	"a reply deleted for everyone, none": {
		rows:  []coredb.InsertMessageParams{makePart("alice", 1000, "Lunch at 12?", "q", "", ""), reply},
		later: deleteForEveryone("r"),
	},
	"a reply to a message the phone does not hold, deleted for everyone, none": {
		rows:  []coredb.InsertMessageParams{reply},
		later: deleteForEveryone("r"),
	},
	"a photo, by its caption": {
		rows: []coredb.InsertMessageParams{addMedia(makePart("alice", 1000, "look", "q", "", ""), photo), reply},
		want: &corev1.MessageSummary{SenderName: "Alice", Text: "look",
			MediaKind: corev1.MediaKind_MEDIA_KIND_PHOTO},
	},
	"a photo with no caption, by its kind alone": {
		rows: []coredb.InsertMessageParams{addMedia(makePart("alice", 1000, "", "q", "", ""), photo), reply},
		want: &corev1.MessageSummary{SenderName: "Alice", MediaKind: corev1.MediaKind_MEDIA_KIND_PHOTO},
	},
	"a voice note, with its length": {
		rows: []coredb.InsertMessageParams{addMedia(makePart("me", 1000, "", "q", "", ""), voice), reply},
		want: &corev1.MessageSummary{FromMe: true, MediaKind: corev1.MediaKind_MEDIA_KIND_VOICE,
			DurationMs: 7000},
	},
	"a document with no caption, by its file name": {
		rows: []coredb.InsertMessageParams{addMedia(makePart("alice", 1000, "", "q", "", ""),
			`{"msgtype":"m.file","filename":"Q3 report.pdf","info":{"mimetype":"application/pdf"}}`), reply},
		want: &corev1.MessageSummary{SenderName: "Alice", Text: "Q3 report.pdf",
			MediaKind: corev1.MediaKind_MEDIA_KIND_DOCUMENT},
	},
	"a quoted photo whose caption is edited, still a photo, by the new caption": {
		rows: []coredb.InsertMessageParams{addMedia(makePart("alice", 1000, "look", "q", "", ""), photo), reply},
		later: func(q *coredb.Queries) error {
			return q.EditPart(context.Background(), coredb.EditPartParams{ChatID: seedChatID,
				SourceID: sql.NullString{String: "q", Valid: true}, Part: "", Text: "look again", MediaJson: photo,
				EditedTs: 9500, Kind: corev1.RowKind_ROW_KIND_MESSAGE})
		},
		want: &corev1.MessageSummary{SenderName: "Alice", Text: "look again",
			MediaKind: corev1.MediaKind_MEDIA_KIND_PHOTO},
	},
	"a sender who changes their name, by the new one": {
		rows: []coredb.InsertMessageParams{makePart("alice", 1000, "Lunch at 12?", "q", "", ""), reply},
		later: func(q *coredb.Queries) error {
			return q.SetPersonName(context.Background(), coredb.SetPersonNameParams{Network: testNetwork, ID: "alice",
				Name: "Alice Tan"})
		},
		want: &corev1.MessageSummary{SenderName: "Alice Tan", Text: "Lunch at 12?"},
	},
	"a message of the same id in another chat, none": {
		rows: []coredb.InsertMessageParams{reply},
		first: func(q *coredb.Queries) error {
			account, err := q.ReadAccount(context.Background(),
				coredb.ReadAccountParams{Network: testNetwork, LoginID: "account"})
			if err != nil {
				return err
			}
			other, err := q.UpsertChat(context.Background(), coredb.UpsertChatParams{
				Key: canon.FormatChatKey(testNetwork, "account", "elsewhere"), AccountID: account, Capabilities: "{}"})
			if err != nil {
				return err
			}
			elsewhere := makePart("alice", 1000, "Lunch at 12?", "q", "", "")
			elsewhere.ChatID = other
			return insertMessages(new([]int64), elsewhere)(q)
		},
	},
}

// Opening both ways exercises rows on either side of the anchor as well as the unanchored path.
var timelineWindows = map[string]bool{"the newest rows": false, "the rows around the first": true}

func TestATimelineRowQuotesTheCopyItsReplyCarriedOrElseThePartAsThePhoneHoldsIt(t *testing.T) {
	t.Parallel()
	for name, c := range quoteCases {
		for window, anchored := range timelineWindows {
			t.Run(name+", in "+window, func(t *testing.T) {
				t.Parallel()
				synctest.Test(t, func(t *testing.T) {
					s := coreSQLite.Open(t)
					var rowids []int64
					if err := s.Write(t.Context(), seedMessages(&rowids, c.rows...)); err != nil {
						t.Fatal(err)
					}
					replyKey := FormatTimelineKey(rowids[len(rowids)-1])
					if c.first != nil {
						if err := s.Write(t.Context(), c.first); err != nil {
							t.Fatal(err)
						}
					}
					req := &corev1.ObserveTimelineRequest{ChatKey: seedKey, Limit: 10}
					if anchored {
						req.AnchorKey = FormatTimelineKey(rowids[0])
					}
					updates := observeTimeline(t, s, req)
					update, err := receiveNext(updates)
					if err != nil {
						t.Fatal(err)
					}
					// The reply quotes as the snapshot drew it, unless the later write's update draws it again.
					var quote *corev1.TimelineRow_Quote
					quoteIn := func(update *corev1.ObserveTimelineResponse) {
						for _, row := range update.GetRows() {
							if row.Key == replyKey {
								quote = row.Quote
							}
						}
					}
					quoteIn(update)
					if c.later != nil {
						if err := s.Write(t.Context(), c.later); err != nil {
							t.Fatal(err)
						}
						if update, err = receiveNext(updates); err != nil {
							t.Fatal(err)
						}
						quoteIn(update)
					}
					want := &corev1.TimelineRow_Quote{Quote: &corev1.TimelineRow_Quote_Empty_{
						Empty: &corev1.TimelineRow_Quote_Empty{}}}
					if summary := completeSummary(c.want); summary != nil {
						want.Quote = &corev1.TimelineRow_Quote_Message_{
							Message: &corev1.TimelineRow_Quote_Message{Summary: summary}}
					}
					if !proto.Equal(quote, want) {
						t.Errorf("the reply quotes %v, want %v (update: %s)", quote, want, describe(update))
					}
				})
			})
		}
	}
}

// lineCases are the lines a row carries of itself, which the reply strip draws while the user replies to it. Each
// case writes the chat and its row, then its later write, if any, and reads the row's line, with its kind none where
// want names none, and whether it shows as deleted.
var lineCases = map[string]struct {
	row     coredb.InsertMessageParams
	later   func(*coredb.Queries) error
	want    *corev1.MessageSummary
	deleted bool
}{
	"someone else's text, by their name": {
		row:  makePart("alice", 1000, "Lunch at 12?", "q", "", ""),
		want: &corev1.MessageSummary{SenderName: "Alice", Text: "Lunch at 12?"},
	},
	"the user's own photo with no caption, by its kind alone": {
		row:  addMedia(makePart("me", 1000, "", "q", "", ""), photo),
		want: &corev1.MessageSummary{FromMe: true, MediaKind: corev1.MediaKind_MEDIA_KIND_PHOTO},
	},
	"a voice note, with its length": {
		row: addMedia(makePart("alice", 1000, "", "q", "", ""), voice),
		want: &corev1.MessageSummary{SenderName: "Alice", MediaKind: corev1.MediaKind_MEDIA_KIND_VOICE,
			DurationMs: 7000},
	},
	"a reply deleted for everyone, as deleted": {
		row:     reply,
		later:   deleteForEveryone("r"),
		want:    &corev1.MessageSummary{SenderName: "Bobby", Deleted: true},
		deleted: true,
	},
	"a notice, as a notice in the network's words": {
		row: setKind(makePart("alice", 1000, "Unsupported message", "q", "", ""), corev1.RowKind_ROW_KIND_NOTICE),
		want: &corev1.MessageSummary{SenderName: "Alice", Text: "Unsupported message",
			Kind: corev1.RowKind_ROW_KIND_NOTICE},
	},
	"a video call, as a call by video, whose line keeps upstream's words and whose row has none": {
		row: setKind(addMedia(makePart("alice", 1000, "Incoming video call", "call-q", "", ""), videoCall),
			corev1.RowKind_ROW_KIND_CALL),
		want: &corev1.MessageSummary{SenderName: "Alice", Text: "Incoming video call",
			Kind: corev1.RowKind_ROW_KIND_CALL, Call: &corev1.CallStart{Medium: corev1.CallMedium_CALL_MEDIUM_VIDEO}},
	},
}

func TestATimelineRowCarriesItsOwnLineForTheReplyStrip(t *testing.T) {
	t.Parallel()
	for name, c := range lineCases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				s := coreSQLite.Open(t)
				if err := s.Write(t.Context(), seedMessages(new([]int64), c.row)); err != nil {
					t.Fatal(err)
				}
				if c.later != nil {
					if err := s.Write(t.Context(), c.later); err != nil {
						t.Fatal(err)
					}
				}
				update, err := receiveNext(observeTimeline(t, s, &corev1.ObserveTimelineRequest{ChatKey: seedKey, Limit: 10}))
				if err != nil {
					t.Fatal(err)
				}
				want := completeSummary(c.want)
				rows := update.GetRows()
				if len(rows) != 1 || !proto.Equal(rows[0].Summary, want) || rows[0].Deleted != c.deleted {
					t.Fatalf("the rows are %v, want one whose line is %v and deleted %v", rows, want, c.deleted)
				}
				// The app words a call, so its row carries no text of the core's.
				text := want.Text
				if want.Kind == corev1.RowKind_ROW_KIND_CALL {
					text = ""
				}
				if row := rows[0]; row.Kind != want.Kind || !proto.Equal(row.Call, want.Call) || row.Text != text {
					t.Errorf("the row is of kind %v, call %v, text %q; want %v, %v, %q", row.Kind, row.Call, row.Text,
						want.Kind, want.Call, text)
				}
			})
		})
	}
}

// replyChat writes the seeded chat with alice's m1 and m2, m1 flagged as needing a reply, then each of steps.
func replyChat(steps ...func(context.Context, *coredb.Queries) error) func(*coredb.Queries) error {
	return func(q *coredb.Queries) error {
		var rowids []int64
		if err := seedMessages(&rowids, makePart("alice", 1000, "Lunch?", "m1", "", ""),
			makePart("alice", 2000, "Or dinner?", "m2", "", ""))(q); err != nil {
			return err
		}
		if err := KeepReplyFlags(context.Background(), q, seedChatID, []string{"m1"}); err != nil {
			return err
		}
		for _, step := range steps {
			if err := step(context.Background(), q); err != nil {
				return err
			}
		}
		return nil
	}
}

// holdOptions is Get's answer for m1 kept in the Space keyed space: one option whose words are text, from two memories.
func holdOptions(space, text string) func(context.Context, *coredb.Queries) error {
	return func(ctx context.Context, q *coredb.Queries) error {
		_, err := KeepReplies(ctx, q, seedKey, space, makeTargets("m1"), []*apiv1.FlaggedMessage{{Id: "m1",
			Options: []*apiv1.SuggestionOption{{Text: text, MemoryIds: []string{"memory-1", "memory-2"}}}}})
		return err
	}
}

// markNone is a refused generation of m1's options in the Space keyed space.
func markNone(space string) func(context.Context, *coredb.Queries) error {
	return func(ctx context.Context, q *coredb.Queries) error {
		_, err := KeepGeneratedReply(ctx, q, seedKey, space, ReplyTarget{ID: "m1"}, nil)
		return err
	}
}

// replyFrom is sender's message r1, which replies to m1.
func replyFrom(sender, text string) func(context.Context, *coredb.Queries) error {
	return func(_ context.Context, q *coredb.Queries) error {
		var rowids []int64
		return insertMessages(&rowids, makePart(sender, 3000, text, "r1", "", "m1"))(q)
	}
}

// describeSuggestions is what a row shows of its suggestions, as a case writes it: "" for nothing, "arriving", or each
// option as "words (memories, Space)", then any real reply as "re: words".
func describeSuggestions(row *corev1.TimelineRow) string {
	var shown []string
	switch suggestions := row.GetSuggestions().GetState().(type) {
	case *corev1.TimelineRow_Suggestions_Arriving_:
		shown = append(shown, "arriving")
	case *corev1.TimelineRow_Suggestions_Ready_:
		for _, option := range suggestions.Ready.GetOptions() {
			shown = append(shown, fmt.Sprintf("%s (%d, %s)", option.GetText(), option.GetMemoryCount(),
				option.GetSpaceName()))
		}
	}
	if row.RealReply != nil {
		shown = append(shown, "re: "+row.RealReply.GetText())
	}
	return strings.Join(shown, "; ")
}

// A flagged message carries the options of the Space it is viewed in (SU-6), All's being the first paid Space holding
// the chat, else the first whose options the phone holds: Arriving while a paid Space's generation is due, Ready once
// they are held, even beside a none mark, and nothing after a refusal, the user's own reply, or in a Space with no AI
// to make them, so no skeleton stands with nothing coming. Its real reply is the newest reply the source links to it.
// A message nobody flagged shows nothing.
func TestAFlaggedRowCarriesTheOptionsOfTheSpaceItIsViewedIn(t *testing.T) {
	t.Parallel()
	paid := &apiv1.Entitlement{}
	lapsed := &apiv1.Entitlement{Until: timestamppb.New(time.Date(1999, 1, 1, 0, 0, 0, 0, time.UTC))}
	family := &apiv1.Space{Id: "family", Name: "Family", Entitlement: paid, Chats: []string{seedKey}}
	work := &apiv1.Space{Id: "work", Name: "Work", Entitlement: paid, Chats: []string{seedKey}}
	never := &apiv1.Space{Id: "never", Name: "Never", Chats: []string{seedKey}}
	old := &apiv1.Space{Id: "old", Name: "Old", Entitlement: lapsed, Chats: []string{seedKey}}
	elsewhere := &apiv1.Space{Id: "elsewhere", Name: "Elsewhere", Entitlement: paid}
	for name, tc := range map[string]struct {
		spaces []*apiv1.Space
		steps  []func(context.Context, *coredb.Queries) error
		view   string
		want   string // m1's
	}{
		"arriving while a paid Space's options are due": {spaces: []*apiv1.Space{family}, view: "family",
			want: "arriving"},
		"ready once held": {spaces: []*apiv1.Space{family}, view: "family",
			steps: []func(context.Context, *coredb.Queries) error{holdOptions("family", "Yes!")},
			want:  "Yes! (2, Family)"},
		"nothing after a refusal": {spaces: []*apiv1.Space{family}, view: "family",
			steps: []func(context.Context, *coredb.Queries) error{markNone("family")}},
		"ready beside a none mark a later Get outlived": {spaces: []*apiv1.Space{family}, view: "family",
			steps: []func(context.Context, *coredb.Queries) error{markNone("family"), holdOptions("family", "Yes!")},
			want:  "Yes! (2, Family)"},
		"a real reply after the options": {spaces: []*apiv1.Space{family}, view: "family",
			steps: []func(context.Context, *coredb.Queries) error{holdOptions("family", "Yes!"),
				replyFrom("bob", "Me too")},
			want: "Yes! (2, Family); re: Me too"},
		"a real reply while they arrive": {spaces: []*apiv1.Space{family}, view: "family",
			steps: []func(context.Context, *coredb.Queries) error{replyFrom("bob", "Me too")},
			want:  "arriving; re: Me too"},
		"nothing once the user replied": {spaces: []*apiv1.Space{family}, view: "family",
			steps: []func(context.Context, *coredb.Queries) error{holdOptions("family", "Yes!"),
				replyFrom("me", "Sure")}},
		"the first of two Spaces, viewed from it": {spaces: []*apiv1.Space{family, work}, view: "family",
			steps: []func(context.Context, *coredb.Queries) error{holdOptions("family", "Yes!"),
				holdOptions("work", "Booked")},
			want: "Yes! (2, Family)"},
		"the second of two Spaces, viewed from it": {spaces: []*apiv1.Space{family, work}, view: "work",
			steps: []func(context.Context, *coredb.Queries) error{holdOptions("family", "Yes!"),
				holdOptions("work", "Booked")},
			want: "Booked (2, Work)"},
		"two Spaces viewed from All: the first paid": {spaces: []*apiv1.Space{never, work, family},
			steps: []func(context.Context, *coredb.Queries) error{holdOptions("family", "Yes!"),
				holdOptions("work", "Booked")},
			want: "Booked (2, Work)"},
		"All arriving for its paid Space though another holds options": {spaces: []*apiv1.Space{work, family},
			steps: []func(context.Context, *coredb.Queries) error{holdOptions("family", "Yes!")},
			want:  "arriving"},
		"All with no paid Space: the first holding options": {spaces: []*apiv1.Space{never, old},
			steps: []func(context.Context, *coredb.Queries) error{holdOptions("old", "Kept")},
			want:  "Kept (2, Old)"},
		"All with no paid Space and no options": {spaces: []*apiv1.Space{never, old}},
		"a lapsed Space keeps its options": {spaces: []*apiv1.Space{old}, view: "old",
			steps: []func(context.Context, *coredb.Queries) error{holdOptions("old", "Kept")},
			want:  "Kept (2, Old)"},
		"a lapsed Space draws no skeleton": {spaces: []*apiv1.Space{old}, view: "old"},
		"a Space never paid draws nothing": {spaces: []*apiv1.Space{never}, view: "never"},
		"a Space no longer holding the chat, before its options drop": {spaces: []*apiv1.Space{family, elsewhere},
			view:  "elsewhere",
			steps: []func(context.Context, *coredb.Queries) error{holdOptions("elsewhere", "Gone")}},
		"before the state is read": {view: "family"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				s := coreSQLite.Open(t)
				if err := s.Write(t.Context(), replyChat(tc.steps...)); err != nil {
					t.Fatal(err)
				}
				writeHeldSpaces(t, s, tc.spaces...)
				update, err := receiveNext(observeTimeline(t, s, &corev1.ObserveTimelineRequest{ChatKey: seedKey,
					Limit: 10, SpaceKey: tc.view}))
				if err != nil {
					t.Fatal(err)
				}
				for _, row := range update.GetRows() {
					want := ""
					if row.Text == "Lunch?" {
						want = tc.want
					}
					if got := describeSuggestions(row); got != want {
						t.Errorf("%q shows %q, want %q", row.Text, got, want)
					}
				}
			})
		})
	}
}

// Options arriving update the row the list holds and nothing else (CH-12), and a skeleton ends with the paid period
// of its Space, by the clock alone.
func TestOptionsArriveAsAnUpdateOfTheirRowAndASkeletonEndsWithItsPaidPeriod(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), replyChat()); err != nil {
			t.Fatal(err)
		}
		writeHeldSpaces(t, s, &apiv1.Space{Id: "family", Name: "Family", Chats: []string{seedKey},
			Entitlement: &apiv1.Entitlement{Until: timestamppb.New(time.Now().Add(time.Hour))}})
		updates := observeTimeline(t, s, &corev1.ObserveTimelineRequest{ChatKey: seedKey, Limit: 10,
			SpaceKey: "family"})
		first, err := receiveNext(updates)
		if err != nil {
			t.Fatal(err)
		}
		if got := describeSuggestions(first.GetRows()[0]); got != "arriving" {
			t.Fatalf("m1 opens showing %q, want arriving", got)
		}
		if err := s.Write(t.Context(), func(q *coredb.Queries) error {
			return holdOptions("family", "Yes!")(t.Context(), q)
		}); err != nil {
			t.Fatal(err)
		}
		update, err := receiveNext(updates)
		if err != nil {
			t.Fatal(err)
		}
		if len(update.GetRows()) != 1 || len(update.GetChanges()) != 1 || update.GetChanges()[0].GetUpdate() == nil ||
			describeSuggestions(update.GetRows()[0]) != "Yes! (2, Family)" {
			t.Fatalf("the options arrive as %v, want one update of m1's row with them", update)
		}
		if err := s.Write(t.Context(), func(q *coredb.Queries) error {
			_, err := q.DropReplyOptions(t.Context(), coredb.DropReplyOptionsParams{ChatID: seedChatID,
				MessageID: "m1", SpaceID: "family"})
			return err
		}); err != nil {
			t.Fatal(err)
		}
		if update, err = receiveNext(updates); err != nil || describeSuggestions(update.GetRows()[0]) != "arriving" {
			t.Fatalf("m1, its options dropped, shows %v (%v), want arriving", update, err)
		}
		time.Sleep(time.Hour)
		if update, err = receiveNext(updates); err != nil || describeSuggestions(update.GetRows()[0]) != "" {
			t.Fatalf("at its Space's period's end m1 shows %v (%v), want nothing", update, err)
		}
	})
}
