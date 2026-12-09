package store

import (
	"bytes"
	"database/sql"
	"fmt"
	"slices"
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
		call := func(id string, sortTS int64) coredb.InsertMessageParams {
			m := makePart("alice", sortTS, "Incoming call", id, "", "")
			m.Kind = corev1.RowKind_ROW_KIND_CALL
			return m
		}
		var rowids []int64
		if err := s.Write(t.Context(), seedMessages(&rowids, makePart("alice", 1000, "before", "m0", "", ""),
			call("call-1", 2000), makePart("alice", 3000, "lunch?", "m1", "", ""), call("call-2", 4000))); err != nil {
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
