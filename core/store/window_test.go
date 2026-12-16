package store

import (
	"bytes"
	"context"
	"database/sql"
	"fmt"
	"slices"
	"strconv"
	"testing"
	"testing/synctest"

	"google.golang.org/protobuf/proto"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

func TestAMemoryWindowCarriesTheOwnersSenderIDs(t *testing.T) {
	t.Parallel()
	const phone, lid = "60100000000", "123456789@lid"
	for name, tc := range map[string]struct {
		sent []string
		want []string
	}{
		"the owner sent from a phone number and a LID": {sent: []string{phone, lid, phone, ""}, want: []string{phone, lid}},
		"the owner never sent in the chat":             {},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				s := coreSQLite.Open(t)
				rows := []coredb.InsertMessageParams{makeMessage("alice", 1000, "")}
				// The owner's rows come after the window, outside both its upload and its context.
				for i, sender := range tc.sent {
					row := makeMessage(sender, int64(i+2)*1000, "")
					row.FromMe = true
					row.Status = corev1.MessageStatus_MESSAGE_STATUS_SENT
					rows = append(rows, row)
				}
				var rowids []int64
				if err := s.Write(t.Context(), seedMessages(&rowids, rows...)); err != nil {
					t.Fatal(err)
				}
				req, err := s.BuildWindowUpload(t.Context(), coredb.ListDueUploadsRow{ChatID: seedChatID, ChatKey: seedKey,
					Kind: apiv1.WindowKind_WINDOW_KIND_LIVE, Rowids: fmt.Sprintf("[%d]", rowids[0])})
				if err != nil || req == nil {
					t.Fatalf("Window returned a request = %t, error = %v", req != nil, err)
				}
				got := slices.Sorted(slices.Values(req.Self))
				want := slices.Sorted(slices.Values(tc.want))
				if !slices.Equal(got, want) {
					t.Errorf("Self = %q, want %q", got, want)
				}
			})
		})
	}
}

// forgedText and forgedSender are the copy each window case's reply carries: words and a sender its own sender may have
// made up, since a network passes on whatever copy the reply's sender sends.
const forgedText, forgedSender = "I never said this", "mallory"

// addForgedCopy returns the row m with the forged copy, and the media its media_json holds, where media is set.
func addForgedCopy(m coredb.Message, fromMe bool, media string) coredb.Message {
	m.QuoteSender, m.QuoteFromMe, m.QuoteText, m.QuoteMediaJson = forgedSender, fromMe, forgedText, media
	return m
}

// makeStoredPart returns a part in a chat: of the message id, sent by sender at sortTS, replying to replyTo, or none.
func makeStoredPart(id, partID, sender string, sortTS int64, text, replyTo string) coredb.Message {
	return coredb.Message{SourceID: sql.NullString{String: id, Valid: true}, Part: partID, Sender: sender,
		SortTs: sortTS, Text: text, ReplyTo: replyTo, Kind: corev1.RowKind_ROW_KIND_MESSAGE}
}

// A reply's carried copy of the message it quotes is no part of any memory window: each case's rows compose the same
// window with their copies as without them, and no byte of the window holds the copy's words or its sender.
func TestAMemoryWindowCarriesNoReplysCopyOfWhatItQuotes(t *testing.T) {
	t.Parallel()
	for name, rows := range map[string][]coredb.Message{
		"a reply whose target the window holds": {makeStoredPart("q", "", "alice", 1000, "Lunch at 12?", ""),
			addForgedCopy(makeStoredPart("r", "", "bob", 2000, "Sounds good", "q"), false, "")},
		"a reply whose target the phone lacks": {
			addForgedCopy(makeStoredPart("r", "", "bob", 2000, "Sounds good", "q"), false, "")},
		"a reply that puts words in the user's mouth": {
			addForgedCopy(makeStoredPart("r", "", "bob", 2000, "You said it", "q"), true, "")},
		"a reply quoting a document by its name": {
			addForgedCopy(makeStoredPart("r", "", "bob", 2000, "Sounds good", "q"), false,
				`{"msgtype":"m.file","filename":"`+forgedText+`.pdf","info":{"mimetype":"application/pdf"}}`)},
		"a reply of several parts, each with the copy": {
			addForgedCopy(makeStoredPart("r", "a", "bob", 2000, "first", "q"), false, ""),
			addForgedCopy(makeStoredPart("r", "b", "bob", 2000, "second", "q"), false, "")},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			plain := make([]coredb.Message, len(rows))
			for i, m := range rows {
				m.QuoteSender, m.QuoteFromMe, m.QuoteText, m.QuoteMediaJson = "", false, "", ""
				plain[i] = m
			}
			got := BuildWindowMessages(rows)
			window, err := proto.Marshal(&apiv1.UploadWindowRequest{Messages: got})
			if err != nil {
				t.Fatal(err)
			}
			if want := BuildWindowMessages(plain); !proto.Equal(
				&apiv1.UploadWindowRequest{Messages: got}, &apiv1.UploadWindowRequest{Messages: want}) {
				t.Errorf("the window is %v with the copies, %v without them", got, want)
			}
			if bytes.Contains(window, []byte(forgedText)) || bytes.Contains(window, []byte(forgedSender)) {
				t.Errorf("the window %v holds the copy's words or sender", got)
			}
		})
	}
}

// A memory cites what people wrote, so a window carries no call, neither among its messages, even one a plan queued,
// nor in its context.
func TestAMemoryWindowCarriesNoCall(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		call := corev1.RowKind_ROW_KIND_CALL
		var rowids []int64
		if err := s.Write(t.Context(), seedMessages(&rowids, makePart("alice", 1000, "before", "m0", "", ""),
			setKind(makePart("alice", 2000, "Incoming call", "call-1", "", ""), call),
			makePart("alice", 3000, "lunch?", "m1", "", ""),
			setKind(makePart("alice", 4000, "Incoming call", "call-2", "", ""), call))); err != nil {
			t.Fatal(err)
		}
		req, err := s.BuildWindowUpload(t.Context(), coredb.ListDueUploadsRow{ChatID: seedChatID, ChatKey: seedKey,
			Kind: apiv1.WindowKind_WINDOW_KIND_LIVE, Rowids: fmt.Sprintf("[%d,%d]", rowids[2], rowids[3])})
		if err != nil || req == nil {
			t.Fatalf("Window returned a request = %t, error = %v", req != nil, err)
		}
		var messages, bundle []string
		for _, m := range req.Messages {
			messages = append(messages, m.Id)
		}
		for _, m := range req.Context {
			bundle = append(bundle, m.Id)
		}
		if !slices.Equal(messages, []string{"m1"}) || !slices.Equal(bundle, []string{"m0"}) {
			t.Errorf("the window carries %v with the context %v; want [m1] with [m0]", messages, bundle)
		}
	})
}

// seedReplyTarget writes the seeded chat around alice's message m1, which quotes q, from long before: nine of bob's
// messages between them, then bob's reply r1 to m1, and bob's x, which quotes nothing. It returns the rows' rowids, in
// that order.
func seedReplyTarget(t *testing.T, s *Store, more ...coredb.InsertMessageParams) []int64 {
	rows := []coredb.InsertMessageParams{makePart("alice", 1000, "Are we on?", "q", "", "")}
	for i := range 9 {
		rows = append(rows, makePart("bob", int64(2000+i*1000), strconv.Itoa(i), "f"+strconv.Itoa(i), "", ""))
	}
	rows = append(rows, makePart("alice", 11000, "Lunch?", "m1", "", "q"),
		makePart("bob", 12000, "Yes", "r1", "", "m1"), makePart("bob", 13000, "Later", "x", "", ""))
	var rowids []int64
	if err := s.Write(t.Context(), seedMessages(&rowids, append(rows, more...)...)); err != nil {
		t.Fatal(err)
	}
	return rowids
}

// listWindowIDs returns the network id of each message.
func listWindowIDs(messages []*apiv1.WindowMessage) []string {
	ids := make([]string, len(messages))
	for i, m := range messages {
		ids[i] = m.GetId()
	}
	return ids
}

// A generation's request carries the target with the context a window of it alone carries, the window.ContextMessages
// messages before it and the one it quotes from further back, then the replies that quote it, and nothing else; and
// it names their senders and the Space and chat it is for.
func TestAGenerationCarriesTheTargetWithWhatItIsReadWith(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		seedReplyTarget(t, s)
		req, err := s.BuildReplyWindow(t.Context(), seedKey, "space", ReplyTarget{ID: "m1"})
		if err != nil || req == nil {
			t.Fatalf("BuildReplyWindow returned a request = %t, error = %v", req != nil, err)
		}
		want := []string{"q", "f1", "f2", "f3", "f4", "f5", "f6", "f7", "f8", "r1"}
		if got := listWindowIDs(req.GetContext()); !slices.Equal(got, want) {
			t.Errorf("the context is %v; want %v", got, want)
		}
		if got := req.GetTarget(); got.GetId() != "m1" || got.GetReplyTo() != "q" || len(got.GetParts()) != 1 ||
			got.GetParts()[0].GetText() != "Lunch?" || got.GetRevision() != "" {
			t.Errorf("the target is %v; want m1 as first sent, quoting q", got)
		}
		var named []string
		for _, p := range req.GetParticipants() {
			named = append(named, p.GetId()+"="+p.GetName())
		}
		if !slices.Equal(named, []string{"alice=Alice", "bob=Bobby"}) || req.GetSpaceId() != "space" ||
			req.GetChatKey() != seedKey {
			t.Errorf("the request names %v in Space %q, chat %q; want alice and bob in the Space and chat asked",
				named, req.GetSpaceId(), req.GetChatKey())
		}
	})
}

// A generation is asked only for the message as it was listed: one edited since, replied to by the user, or deleted
// composes no request. An edit listed with its time goes at its revision.
func TestAGenerationIsForTheMessageAsItWasListed(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		change func(ctx context.Context, q *coredb.Queries, rowid int64) error
		listed int64
		want   bool
	}{
		"edited since": {change: func(ctx context.Context, q *coredb.Queries, rowid int64) error {
			return q.EditMessage(ctx, coredb.EditMessageParams{Text: "Dinner?", EditedTs: 20000, Rowid: rowid})
		}},
		"edited, and listed with the edit": {change: func(ctx context.Context, q *coredb.Queries, rowid int64) error {
			return q.EditMessage(ctx, coredb.EditMessageParams{Text: "Dinner?", EditedTs: 20000, Rowid: rowid})
		}, listed: 20000, want: true},
		"replied to by the user": {change: func(_ context.Context, q *coredb.Queries, _ int64) error {
			var rowids []int64
			reply := makePart("me", 20000, "Sure", "r2", "", "m1")
			reply.Status = corev1.MessageStatus_MESSAGE_STATUS_SENT
			return insertMessages(&rowids, reply)(q)
		}},
		"deleted": {change: func(ctx context.Context, q *coredb.Queries, _ int64) error {
			return q.MarkPartDeleted(ctx, coredb.MarkPartDeletedParams{ChatID: seedChatID,
				SourceID: sql.NullString{String: "m1", Valid: true}})
		}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				s := coreSQLite.Open(t)
				rowids := seedReplyTarget(t, s)
				if err := s.Write(t.Context(), func(q *coredb.Queries) error {
					return tc.change(t.Context(), q, rowids[10])
				}); err != nil {
					t.Fatal(err)
				}
				req, err := s.BuildReplyWindow(t.Context(), seedKey, "space", ReplyTarget{ID: "m1", EditedTs: tc.listed})
				if err != nil {
					t.Fatal(err)
				}
				if (req != nil) != tc.want {
					t.Fatalf("BuildReplyWindow returned a request = %t; want %t", req != nil, tc.want)
				}
				if tc.want && req.GetTarget().GetRevision() != "20000" {
					t.Errorf("the target goes at revision %q; want the edit's", req.GetTarget().GetRevision())
				}
			})
		})
	}
}

// A generation carries at most apiv1.GenerateRequest_ContextMaxItems messages of context, however many replies quote
// its target: the first of them, after what is read before it.
func TestAGenerationsContextStaysWithinItsBound(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		var replies []coredb.InsertMessageParams
		for i := range apiv1.GenerateRequest_ContextMaxItems {
			replies = append(replies, makePart("bob", int64(20000+i*1000), "Yes", "r-"+strconv.Itoa(i), "", "m1"))
		}
		seedReplyTarget(t, s, replies...)
		req, err := s.BuildReplyWindow(t.Context(), seedKey, "space", ReplyTarget{ID: "m1"})
		if err != nil || req == nil {
			t.Fatalf("BuildReplyWindow returned a request = %t, error = %v", req != nil, err)
		}
		got := listWindowIDs(req.GetContext())
		if len(got) != apiv1.GenerateRequest_ContextMaxItems || got[0] != "q" || got[len(got)-1] == "r-63" {
			t.Errorf("the context holds %d messages, from %v; want %d, the first replies after what precedes it",
				len(got), got[:min(len(got), 11)], apiv1.GenerateRequest_ContextMaxItems)
		}
	})
}
