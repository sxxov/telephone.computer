package store

import (
	"context"
	"database/sql"
	"testing"
	"testing/synctest"

	"google.golang.org/protobuf/proto"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/chatkey"
)

// part is a message part in seedKey's chat with the network id id and the part id partID, which replies to the
// message replyTo, or none when replyTo is empty.
func part(sender string, sortTS int64, text, id, partID, replyTo string) coredb.InsertMessageParams {
	m := message(sender, sortTS, text)
	m.SourceID, m.Part, m.ReplyTo = sql.NullString{String: id, Valid: true}, partID, replyTo
	return m
}

// withMedia is m with the media media_json holds.
func withMedia(m coredb.InsertMessageParams, mediaJSON string) coredb.InsertMessageParams {
	m.MediaJson = mediaJSON
	return m
}

// photo is a photo's media, as media_json holds it.
const photo = `{"msgtype":"m.image","info":{"mimetype":"image/jpeg","w":800,"h":600}}`

// voice is a 7-second voice note's media, as media_json holds it.
const voice = `{"msgtype":"m.audio","info":{"mimetype":"audio/ogg","duration":7000},"org.matrix.msc3245.voice":{}}`

// reply is the row each quote case observes: bob's answer to the message "q".
var reply = part("bob", 9000, "Sounds good", "r", "", "q")

// carrying is the reply m with the copy of its target that its network sent with it: from sender, or the user's own
// where fromMe is set, with its text and the media media_json holds.
func carrying(m coredb.InsertMessageParams, sender string, fromMe bool, text, mediaJSON string,
) coredb.InsertMessageParams {
	m.QuoteSender, m.QuoteFromMe, m.QuoteText, m.QuoteMediaJson = sender, fromMe, text, mediaJSON
	return m
}

// naming is the reply m naming the part partID of the message it replies to, as a network may.
func naming(m coredb.InsertMessageParams, partID string) coredb.InsertMessageParams {
	m.ReplyToPart = sql.NullString{String: partID, Valid: true}
	return m
}

// deleting deletes the message id's only part for everyone, as its sender did.
func deleting(id string) func(*coredb.Queries) error {
	return func(q *coredb.Queries) error {
		return q.DeletePart(context.Background(), coredb.DeletePartParams{ChatID: seedChatID,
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
		rows: []coredb.InsertMessageParams{part("alice", 1000, "Lunch at 12?", "q", "", ""), reply},
		want: &corev1.MessageSummary{SenderName: "Alice", Text: "Lunch at 12?"},
	},
	"the user's own message, with no name": {
		rows: []coredb.InsertMessageParams{part("me", 1000, "I'll book", "q", "", ""), reply},
		want: &corev1.MessageSummary{FromMe: true, Text: "I'll book"},
	},
	"a sender known only by number, by it": {
		rows: []coredb.InsertMessageParams{part("carol", 1000, "Who's in?", "q", "", ""), reply},
		want: &corev1.MessageSummary{SenderName: "+60123", Text: "Who's in?"},
	},
	"a reply to none, none": {
		rows: []coredb.InsertMessageParams{part("alice", 1000, "Lunch at 12?", "q", "", ""),
			part("bob", 9000, "Sounds good", "r", "", "")},
	},
	"a message the phone does not hold, with no copy, none": {
		rows: []coredb.InsertMessageParams{reply},
	},
	"a message the phone does not hold, by the copy its reply carries": {
		rows: []coredb.InsertMessageParams{carrying(reply, "alice", false, "Lunch at 12?", "")},
		want: &corev1.MessageSummary{SenderName: "Alice", Text: "Lunch at 12?"},
	},
	"the user's own message the phone does not hold, by its copy, with no name": {
		rows: []coredb.InsertMessageParams{carrying(reply, "", true, "I'll book", "")},
		want: &corev1.MessageSummary{FromMe: true, Text: "I'll book"},
	},
	"a copy from someone the phone has no name for, with no name": {
		rows: []coredb.InsertMessageParams{carrying(reply, "dave", false, "Who's in?", "")},
		want: &corev1.MessageSummary{Text: "Who's in?"},
	},
	"a photo the phone does not hold, by its copy's kind alone": {
		rows: []coredb.InsertMessageParams{carrying(reply, "alice", false, "", photo)},
		want: &corev1.MessageSummary{SenderName: "Alice", MediaKind: corev1.MediaKind_MEDIA_KIND_PHOTO},
	},
	"a voice note the phone does not hold, by its copy's kind and length": {
		rows: []coredb.InsertMessageParams{carrying(reply, "alice", false, "", voice)},
		want: &corev1.MessageSummary{SenderName: "Alice", MediaKind: corev1.MediaKind_MEDIA_KIND_VOICE,
			DurationMs: 7000},
	},
	"a message the phone holds, by the copy as sent": {
		rows: []coredb.InsertMessageParams{part("alice", 1000, "Lunch at 12?", "q", "", ""),
			carrying(reply, "alice", false, "Lunch at noon?", "")},
		want: &corev1.MessageSummary{SenderName: "Alice", Text: "Lunch at noon?"},
	},
	"a quoted message its sender edits, with a copy, as sent until the device check": {
		rows: []coredb.InsertMessageParams{part("alice", 1000, "Lunch at 12?", "q", "", ""),
			carrying(reply, "alice", false, "Lunch at 12?", "")},
		later: func(q *coredb.Queries) error {
			return q.EditPart(context.Background(), coredb.EditPartParams{ChatID: seedChatID,
				SourceID: sql.NullString{String: "q", Valid: true}, Part: "", Text: "Lunch at 1?", EditedTs: 9500})
		},
		want: &corev1.MessageSummary{SenderName: "Alice", Text: "Lunch at 12?"},
	},
	"a quoted message deleted for everyone, with a copy, none": {
		rows: []coredb.InsertMessageParams{part("alice", 1000, "Lunch at 12?", "q", "", ""),
			carrying(reply, "alice", false, "Lunch at 12?", "")},
		later: deleting("q"),
	},
	"a message of several parts, its first part, as bridgev2 finds it": {
		rows: []coredb.InsertMessageParams{part("alice", 1000, "the second", "q", "b", ""),
			part("alice", 1000, "the first", "q", "a", ""), reply},
		want: &corev1.MessageSummary{SenderName: "Alice", Text: "the first"},
	},
	"a message of several parts, the part its reply names, as bridgev2 finds it": {
		rows: []coredb.InsertMessageParams{part("alice", 1000, "the first", "q", "a", ""),
			part("alice", 1000, "the second", "q", "b", ""), naming(reply, "b")},
		want: &corev1.MessageSummary{SenderName: "Alice", Text: "the second"},
	},
	"a part its reply names that the phone does not hold, none": {
		rows: []coredb.InsertMessageParams{part("alice", 1000, "the first", "q", "a", ""), naming(reply, "c")},
	},
	"a message that arrives after its reply, once it arrives": {
		rows:  []coredb.InsertMessageParams{reply},
		later: inserting(new([]int64), part("alice", 1000, "Lunch at 12?", "q", "", "")),
		want:  &corev1.MessageSummary{SenderName: "Alice", Text: "Lunch at 12?"},
	},
	"a quoted message its sender edits, with no copy, as edited": {
		rows: []coredb.InsertMessageParams{part("alice", 1000, "Lunch at 12?", "q", "", ""), reply},
		later: func(q *coredb.Queries) error {
			return q.EditPart(context.Background(), coredb.EditPartParams{ChatID: seedChatID,
				SourceID: sql.NullString{String: "q", Valid: true}, Part: "", Text: "Lunch at 1?", EditedTs: 9500})
		},
		want: &corev1.MessageSummary{SenderName: "Alice", Text: "Lunch at 1?"},
	},
	"a quoted message deleted for everyone, none": {
		rows:  []coredb.InsertMessageParams{withMedia(part("alice", 1000, "look", "q", "", ""), photo), reply},
		later: deleting("q"),
	},
	"a reply deleted for everyone, none": {
		rows:  []coredb.InsertMessageParams{part("alice", 1000, "Lunch at 12?", "q", "", ""), reply},
		later: deleting("r"),
	},
	"a reply to a message the phone does not hold, deleted for everyone, none": {
		rows:  []coredb.InsertMessageParams{reply},
		later: deleting("r"),
	},
	"a photo, by its caption": {
		rows: []coredb.InsertMessageParams{withMedia(part("alice", 1000, "look", "q", "", ""), photo), reply},
		want: &corev1.MessageSummary{SenderName: "Alice", Text: "look",
			MediaKind: corev1.MediaKind_MEDIA_KIND_PHOTO},
	},
	"a photo with no caption, by its kind alone": {
		rows: []coredb.InsertMessageParams{withMedia(part("alice", 1000, "", "q", "", ""), photo), reply},
		want: &corev1.MessageSummary{SenderName: "Alice", MediaKind: corev1.MediaKind_MEDIA_KIND_PHOTO},
	},
	"a voice note, with its length": {
		rows: []coredb.InsertMessageParams{withMedia(part("me", 1000, "", "q", "", ""), voice), reply},
		want: &corev1.MessageSummary{FromMe: true, MediaKind: corev1.MediaKind_MEDIA_KIND_VOICE,
			DurationMs: 7000},
	},
	"a document with no caption, by its file name": {
		rows: []coredb.InsertMessageParams{withMedia(part("alice", 1000, "", "q", "", ""),
			`{"msgtype":"m.file","filename":"Q3 report.pdf","info":{"mimetype":"application/pdf"}}`), reply},
		want: &corev1.MessageSummary{SenderName: "Alice", Text: "Q3 report.pdf",
			MediaKind: corev1.MediaKind_MEDIA_KIND_DOCUMENT},
	},
	"a quoted photo whose caption is edited, still a photo, by the new caption": {
		rows: []coredb.InsertMessageParams{withMedia(part("alice", 1000, "look", "q", "", ""), photo), reply},
		later: func(q *coredb.Queries) error {
			return q.EditPart(context.Background(), coredb.EditPartParams{ChatID: seedChatID,
				SourceID: sql.NullString{String: "q", Valid: true}, Part: "", Text: "look again", MediaJson: photo,
				EditedTs: 9500})
		},
		want: &corev1.MessageSummary{SenderName: "Alice", Text: "look again",
			MediaKind: corev1.MediaKind_MEDIA_KIND_PHOTO},
	},
	"a sender who changes their name, by the new one": {
		rows: []coredb.InsertMessageParams{part("alice", 1000, "Lunch at 12?", "q", "", ""), reply},
		later: func(q *coredb.Queries) error {
			return q.SetPersonName(context.Background(), coredb.SetPersonNameParams{Network: testNetwork, ID: "alice",
				Name: "Alice Tan"})
		},
		want: &corev1.MessageSummary{SenderName: "Alice Tan", Text: "Lunch at 12?"},
	},
	"a message of the same id in another chat, none": {
		rows: []coredb.InsertMessageParams{reply},
		first: func(q *coredb.Queries) error {
			account, err := q.Account(context.Background(), coredb.AccountParams{Network: testNetwork, LoginID: "login"})
			if err != nil {
				return err
			}
			other, err := q.UpsertChat(context.Background(), coredb.UpsertChatParams{
				Key: chatkey.Of(testNetwork, "login", "elsewhere"), AccountID: account, Capabilities: "{}"})
			if err != nil {
				return err
			}
			elsewhere := part("alice", 1000, "Lunch at 12?", "q", "", "")
			elsewhere.ChatID = other
			return inserting(new([]int64), elsewhere)(q)
		},
	},
}

// quoteWindows are the windows each quote case opens: the newest rows, read at or before the newest position, and the
// rows around the case's first row, where every later row, the reply among them, is read after the anchor.
var quoteWindows = map[string]bool{"the newest rows": false, "the rows around the first": true}

func TestATimelineRowQuotesTheCopyItsReplyCarriedOrElseThePartAsThePhoneHoldsIt(t *testing.T) {
	t.Parallel()
	for name, c := range quoteCases {
		for window, anchored := range quoteWindows {
			t.Run(name+", in "+window, func(t *testing.T) {
				t.Parallel()
				synctest.Test(t, func(t *testing.T) {
					s := coreSQLite.Open(t)
					var rowids []int64
					if err := s.Write(t.Context(), seeded(&rowids, c.rows...)); err != nil {
						t.Fatal(err)
					}
					replyKey := rowKey(rowids[len(rowids)-1])
					if c.first != nil {
						if err := s.Write(t.Context(), c.first); err != nil {
							t.Fatal(err)
						}
					}
					req := &corev1.ObserveTimelineRequest{ChatKey: seedKey, Limit: 10}
					if anchored {
						req.AnchorKey = rowKey(rowids[0])
					}
					updates := observe(t.Context(), s, req)
					update, err := next(updates)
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
						if update, err = next(updates); err != nil {
							t.Fatal(err)
						}
						quoteIn(update)
					}
					want := &corev1.TimelineRow_Quote{Quote: &corev1.TimelineRow_Quote_Empty_{
						Empty: &corev1.TimelineRow_Quote_Empty{}}}
					if summary := proto.CloneOf(c.want); summary != nil {
						if summary.MediaKind == corev1.MediaKind_MEDIA_KIND_UNSPECIFIED {
							summary.MediaKind = corev1.MediaKind_MEDIA_KIND_NONE
						}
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
		row:  part("alice", 1000, "Lunch at 12?", "q", "", ""),
		want: &corev1.MessageSummary{SenderName: "Alice", Text: "Lunch at 12?"},
	},
	"the user's own photo with no caption, by its kind alone": {
		row:  withMedia(part("me", 1000, "", "q", "", ""), photo),
		want: &corev1.MessageSummary{FromMe: true, MediaKind: corev1.MediaKind_MEDIA_KIND_PHOTO},
	},
	"a voice note, with its length": {
		row: withMedia(part("alice", 1000, "", "q", "", ""), voice),
		want: &corev1.MessageSummary{SenderName: "Alice", MediaKind: corev1.MediaKind_MEDIA_KIND_VOICE,
			DurationMs: 7000},
	},
	"a reply deleted for everyone, as deleted": {
		row:     reply,
		later:   deleting("r"),
		want:    &corev1.MessageSummary{SenderName: "Bobby", Deleted: true},
		deleted: true,
	},
}

func TestATimelineRowCarriesItsOwnLineForTheReplyStrip(t *testing.T) {
	t.Parallel()
	for name, c := range lineCases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				s := coreSQLite.Open(t)
				if err := s.Write(t.Context(), seeded(new([]int64), c.row)); err != nil {
					t.Fatal(err)
				}
				if c.later != nil {
					if err := s.Write(t.Context(), c.later); err != nil {
						t.Fatal(err)
					}
				}
				update, err := next(observe(t.Context(), s, &corev1.ObserveTimelineRequest{ChatKey: seedKey, Limit: 10}))
				if err != nil {
					t.Fatal(err)
				}
				want := proto.CloneOf(c.want)
				if want.MediaKind == corev1.MediaKind_MEDIA_KIND_UNSPECIFIED {
					want.MediaKind = corev1.MediaKind_MEDIA_KIND_NONE
				}
				rows := update.GetRows()
				if len(rows) != 1 || !proto.Equal(rows[0].Summary, want) || rows[0].Deleted != c.deleted {
					t.Errorf("the rows are %v, want one whose line is %v and deleted %v", rows, want, c.deleted)
				}
			})
		})
	}
}
