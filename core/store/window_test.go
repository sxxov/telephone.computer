package store

import (
	"bytes"
	"database/sql"
	"testing"

	"google.golang.org/protobuf/proto"

	coredb "telephone.computer/core/store/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// forgedText and forgedSender are the copy each window case's reply carries: words and a sender its own sender may have made up, since a
// network passes on whatever copy the reply's sender sends.
const forgedText, forgedSender = "I never said this", "mallory"

// carried is the row m with the forged copy, and the media its media_json holds, where media is set.
func carried(m coredb.Message, fromMe bool, media string) coredb.Message {
	m.QuoteSender, m.QuoteFromMe, m.QuoteText, m.QuoteMediaJson = forgedSender, fromMe, forgedText, media
	return m
}

// stored is a part in a chat: of the message id, sent by sender at sortTS, replying to replyTo, or none.
func stored(id, partID, sender string, sortTS int64, text, replyTo string) coredb.Message {
	return coredb.Message{SourceID: sql.NullString{String: id, Valid: true}, Part: partID, Sender: sender,
		SortTs: sortTS, Text: text, ReplyTo: replyTo}
}

// A reply's carried copy of the message it quotes is no part of any memory window: each case's rows compose the same
// window with their copies as without them, and no byte of the window holds the copy's words or its sender.
func TestAMemoryWindowCarriesNoReplysCopyOfWhatItQuotes(t *testing.T) {
	t.Parallel()
	for name, rows := range map[string][]coredb.Message{
		"a reply whose target the window holds": {stored("q", "", "alice", 1000, "Lunch at 12?", ""),
			carried(stored("r", "", "bob", 2000, "Sounds good", "q"), false, "")},
		"a reply whose target the phone lacks": {carried(stored("r", "", "bob", 2000, "Sounds good", "q"), false, "")},
		"a reply that puts words in the user's mouth": {
			carried(stored("r", "", "bob", 2000, "You said it", "q"), true, "")},
		"a reply quoting a document by its name": {carried(stored("r", "", "bob", 2000, "Sounds good", "q"), false,
			`{"msgtype":"m.file","filename":"`+forgedText+`.pdf","info":{"mimetype":"application/pdf"}}`)},
		"a reply of several parts, each with the copy": {
			carried(stored("r", "a", "bob", 2000, "first", "q"), false, ""),
			carried(stored("r", "b", "bob", 2000, "second", "q"), false, "")},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			plain := make([]coredb.Message, len(rows))
			for i, m := range rows {
				m.QuoteSender, m.QuoteFromMe, m.QuoteText, m.QuoteMediaJson = "", false, "", ""
				plain[i] = m
			}
			got := WindowMessages(rows)
			window, err := proto.Marshal(&apiv1.UploadWindowRequest{Messages: got})
			if err != nil {
				t.Fatal(err)
			}
			if want := WindowMessages(plain); !proto.Equal(
				&apiv1.UploadWindowRequest{Messages: got}, &apiv1.UploadWindowRequest{Messages: want}) {
				t.Errorf("the window is %v with the copies, %v without them", got, want)
			}
			if bytes.Contains(window, []byte(forgedText)) || bytes.Contains(window, []byte(forgedSender)) {
				t.Errorf("the window %v holds the copy's words or sender", got)
			}
		})
	}
}
