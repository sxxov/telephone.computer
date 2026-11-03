package replay

import (
	"bytes"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
)

// steppingClock reads a quarter second later each time, from just before
// the session's start.
func steppingClock() func() time.Time {
	at := sessionAt.Add(-time.Second)
	return func() time.Time {
		at = at.Add(250 * time.Millisecond)
		return at
	}
}

func recordSession(t *testing.T, key []byte) []byte {
	t.Helper()
	var out bytes.Buffer
	recorder := NewRecorder(&out, key, steppingClock())
	for _, seen := range fakeSession(t) {
		if err := recorder.Record(seen.kind, seen.value); err != nil {
			t.Fatal(err)
		}
	}
	return out.Bytes()
}

func readSession(t *testing.T) []Entry {
	t.Helper()
	entries, err := ReadRecording(bytes.NewReader(recordSession(t, testKey)))
	if err != nil {
		t.Fatal(err)
	}
	return entries
}

// A fake session records as one typed line per observation, scrubbed: no
// number, LID, id, name, word, key or date of it is left, and the recording
// is the reviewed golden. Its diff is the review artefact when the scrubber
// changes (go test -run FakeSession -update, then the review tool).
func TestAFakeSessionRecordsAsTypedScrubbedLines(t *testing.T) {
	t.Parallel()
	recording := recordSession(t, testKey)
	compareGolden(t, "testdata/fake-session.jsonl", recording)
	text := string(recording)
	found := tokens(text)
	for _, original := range originals() {
		if strings.Contains(text, original) || found[original] {
			t.Errorf("%q survived the scrub", original)
		}
	}
	session := fakeSession(t)
	entries, err := ReadRecording(bytes.NewReader(recording))
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != len(session) {
		t.Fatalf("%d lines for %d observations", len(entries), len(session))
	}
	for i, entry := range entries {
		if entry.Kind != session[i].kind || entry.Type != typeTag(session[i].value) || entry.Seq != i || entry.Decoded == nil {
			t.Errorf("line %d = %s %s seq %d; want %s %s", i, entry.Kind, entry.Type, entry.Seq, session[i].kind, typeTag(session[i].value))
		}
		if i > 0 && entry.AtMS != entries[i-1].AtMS+250 {
			t.Errorf("line %d at %d ms; want a quarter second after the line before", i, entry.AtMS)
		}
	}
}

func TestTheSameSessionAndKeyGiveTheSameRecording(t *testing.T) {
	t.Parallel()
	if !bytes.Equal(recordSession(t, testKey), recordSession(t, testKey)) {
		t.Fatal("the same session and key gave two recordings")
	}
	if bytes.Equal(recordSession(t, testKey), recordSession(t, []byte("another recording's key"))) {
		t.Fatal("two keys gave the same recording")
	}
}

// What refers to what survives the scrub: a reply, an edit, a reaction, a
// revoke and the receipts still name their messages; the LID and phone
// number still pair; the mention still names the mentioned JID; the history
// inside the notification is the downloaded chunk, scrubbed alike.
func TestAScrubbedSessionKeepsItsReferences(t *testing.T) {
	t.Parallel()
	entries := readSession(t)
	notice := entries[1].Decoded.(*events.Message).Message.GetProtocolMessage().GetHistorySyncNotification()
	chunk := entries[2].Decoded.(*events.HistorySync).Data
	inline, err := DecodeHistory(notice.GetInitialHistBootstrapInlinePayload())
	if err != nil {
		t.Fatal(err)
	}
	if !proto.Equal(inline, chunk) {
		t.Fatalf("the inline history and the downloaded chunk scrubbed apart:\n%v\n%v", inline, chunk)
	}
	conversation := chunk.GetConversations()[0]
	historyKey := conversation.GetMessages()[0].GetMessage().GetKey()
	asks := entries[3].Decoded.(*events.Message)
	quote := asks.Message.GetExtendedTextMessage().GetContextInfo()
	mapping := chunk.GetPhoneNumberToLidMappings()[0]
	mentioned, err := types.ParseJID(quote.GetMentionedJID()[0])
	if err != nil {
		t.Fatal(err)
	}
	checks := map[string][2]string{
		"reply target":       {quote.GetStanzaID(), historyKey.GetID()},
		"chat":               {asks.Info.Chat.String(), conversation.GetID()},
		"LID of the mapping": {mapping.GetLidJID(), asks.Info.Sender.String()},
		"PN of the mapping":  {mapping.GetPnJID(), asks.Info.SenderAlt.String()},
		"mention":            {strings.Fields(asks.Message.GetExtendedTextMessage().GetText())[0], "@" + mentioned.User},
		"quoted copy":        {quote.GetQuotedMessage().GetConversation(), conversation.GetMessages()[0].GetMessage().GetMessage().GetConversation()},
		"own LID":            {quote.GetParticipant(), entries[10].Decoded.(*events.Receipt).Sender.String()},
		"edit target":        {entries[5].Decoded.(*events.Message).Message.GetProtocolMessage().GetKey().GetID(), historyKey.GetID()},
		"reaction target":    {entries[6].Decoded.(*events.Message).Message.GetReactionMessage().GetKey().GetID(), historyKey.GetID()},
		"revoke target":      {entries[7].Decoded.(*events.Message).Message.GetProtocolMessage().GetKey().GetID(), historyKey.GetID()},
		"delivered":          {entries[8].Decoded.(*events.Receipt).MessageIDs[0], asks.Info.ID},
		"read":               {strings.Join(entries[9].Decoded.(*events.Receipt).MessageIDs, ","), asks.Info.ID + "," + entries[4].Decoded.(*events.Message).Info.ID},
		"push name":          {entries[15].Decoded.(*events.PushName).NewPushName, asks.Info.PushName},
		"history push name":  {chunk.GetPushnames()[0].GetPushname(), asks.Info.PushName},
		"pinned chat":        {entries[11].Decoded.(*events.Pin).JID.String(), asks.Info.Chat.String()},
	}
	for what, pair := range checks {
		if pair[0] != pair[1] || pair[0] == "" {
			t.Errorf("%s: %q and %q; want the same scrubbed value", what, pair[0], pair[1])
		}
	}
}

// Structure survives: lengths, scripts and punctuation of text, the types,
// MIME types and reactions that are tokens, and the intervals between times,
// with the times themselves moved to the scrubbed epoch.
func TestAScrubbedSessionKeepsItsShapes(t *testing.T) {
	t.Parallel()
	entries := readSession(t)
	asks := entries[3].Decoded.(*events.Message)
	photo := entries[4].Decoded.(*events.Message)
	image := photo.Message.GetImageMessage()
	text := asks.Message.GetExtendedTextMessage().GetText()
	history := entries[2].Decoded.(*events.HistorySync).Data.GetConversations()[0].GetMessages()[0].GetMessage()
	sent := entries[16].Decoded.(*SendResult)
	if utf8.RuneCountInString(text) != utf8.RuneCountInString(question) || text[len(text)-11:len(text)-10] != " " {
		t.Errorf("text %q lost the shape of the question", text)
	}
	if image.GetMimetype() != "image/jpeg" || image.GetFileLength() != 48213 || len(image.GetMediaKey()) != 32 ||
		!strings.HasPrefix(image.GetURL(), "https://mmg.whatsapp.net/") || photo.Info.MediaType != "image" {
		t.Errorf("the image lost its structure: %v %+v", image, photo.Info)
	}
	if asks.Info.Type != "text" || asks.Info.AddressingMode != types.AddressingModeLID || asks.Info.Sender.Server != types.HiddenUserServer {
		t.Errorf("the message lost its structure: %+v", asks.Info)
	}
	if entries[6].Decoded.(*events.Message).Message.GetReactionMessage().GetText() != "\U0001F44D" ||
		entries[10].Decoded.(*events.Receipt).Type != types.ReceiptTypeReadSelf {
		t.Error("a reaction's emoji or a receipt's type changed")
	}
	if !strings.HasPrefix(sent.Response.ID, "3EB0") || len(sent.Response.ID) != 22 || entries[17].Decoded.(*SendResult).Error != "server_error_429" {
		t.Errorf("the send results lost their shape: %+v", sent)
	}
	if photo.Info.Timestamp.Sub(asks.Info.Timestamp) != 10*time.Second ||
		asks.Info.Timestamp.Sub(time.Unix(int64(history.GetMessageTimestamp()), 0)) != 48*time.Hour+10*time.Second {
		t.Errorf("intervals changed: %v, %v, %d", asks.Info.Timestamp, photo.Info.Timestamp, history.GetMessageTimestamp())
	}
	if asks.Info.Timestamp.Year() != Epoch.Year() || asks.Info.Timestamp.Location() != time.UTC {
		t.Errorf("time %v is not on the scrubbed epoch in UTC", asks.Info.Timestamp)
	}
}

// A value of a type the format does not list, or one the codec cannot
// write, is withheld: its line names the type and why, never the content,
// and the recording stays readable.
func TestTheRecorderWithholdsWhatItCannotRecord(t *testing.T) {
	t.Parallel()
	var out bytes.Buffer
	recorder := NewRecorder(&out, testKey, steppingClock())
	unlisted := &struct{ Note string }{Note: "Alice's number is 60198765432"}
	unwritable := &events.ConnectFailure{Raw: &waBinary.Node{Tag: "failure", Content: struct{ Note string }{"Alice"}}}
	for _, value := range []any{unlisted, unwritable, &events.Connected{}} {
		if err := recorder.Record(KindEvent, value); err != nil {
			t.Fatal(err)
		}
	}
	if strings.Contains(out.String(), "Alice") || strings.Contains(out.String(), "60198765432") {
		t.Fatalf("a withheld line carries content: %s", out.String())
	}
	entries, err := ReadRecording(&out)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 3 || entries[0].Kind != KindWithheld || entries[0].Reason != "event: unlisted type" ||
		entries[1].Kind != KindWithheld || entries[1].Reason != "event: encode" || entries[1].Decoded != nil ||
		entries[2].Kind != KindEvent {
		t.Fatalf("entries = %+v", entries)
	}
}
