package replay

import (
	"bytes"
	"fmt"
	"net/url"
	"slices"
	"strings"
	"testing"
	"unicode/utf8"

	"go.mau.fi/whatsmeow"
	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/encoding/protojson"
)

// recordedAgain is a case recorded again with key, read back.
func recordedAgain(t *testing.T, entries []Entry, key []byte) []Entry {
	t.Helper()
	again, err := ReadRecording(bytes.NewReader(recordAgain(t, entries, key)))
	if err != nil {
		t.Fatal(err)
	}
	if len(again) != len(entries) {
		t.Fatalf("%d lines for %d observations", len(again), len(entries))
	}
	return again
}

// A case recorded again is one typed line per observation, in order, a
// quarter second apart, and no keyed value of it (a JID's user, an id, a
// name, a secret) is left: another key maps each anew.
func TestARecordedCaseRecordsAgainAsTypedScrubbedLines(t *testing.T) {
	t.Parallel()
	eachCase(t, func(t *testing.T, path string) {
		_, entries := readCase(t, path)
		recording := recordAgain(t, entries, testKey)
		again := recordedAgain(t, entries, testKey)
		for i, entry := range again {
			if entry.Kind != entries[i].Kind || entry.Type != entries[i].Type || entry.Seq != i || entry.Decoded == nil {
				t.Errorf("line %d = %s %s seq %d; want %s %s", i, entry.Kind, entry.Type, entry.Seq, entries[i].Kind, entries[i].Type)
			}
			if i > 0 && entry.AtMS != again[i-1].AtMS+250 {
				t.Errorf("line %d at %d ms; want a quarter second after the line before", i, entry.AtMS)
			}
		}
		text := searchable(t, recording, again)
		found := tokens(text)
		checked := 0
		for _, entry := range entries {
			for _, value := range keyedValues(entry.Decoded) {
				_, original, _ := strings.Cut(value, " ")
				if utf8.RuneCountInString(original) < 6 {
					continue
				}
				checked++
				if found[original] || strings.Contains(text, original) {
					t.Errorf("%s survived a second scrub", value)
				}
			}
		}
		if checked == 0 {
			t.Error("the case holds no keyed value")
		}
	})
}

// searchable is a recording's text with each inline history it holds,
// decoded: compressed, its values would not show.
func searchable(t *testing.T, recording []byte, entries []Entry) string {
	t.Helper()
	text := []string{string(recording)}
	for _, entry := range entries {
		if history := decodedInlineHistory(t, entry.Decoded); history != nil {
			text = append(text, protojson.Format(history))
		}
	}
	return strings.Join(text, "\n")
}

func TestTheSameCaseAndKeyGiveTheSameRecording(t *testing.T) {
	t.Parallel()
	_, entries := recordedCase(t, "app-sends")
	if !bytes.Equal(recordAgain(t, entries, testKey), recordAgain(t, entries, testKey)) {
		t.Fatal("the same case and key gave two recordings")
	}
	if bytes.Equal(recordAgain(t, entries, testKey), recordAgain(t, entries, []byte("another recording's key"))) {
		t.Fatal("two keys gave the same recording")
	}
}

// What refers to what survives a second scrub: each keyed value maps to one
// value wherever it appears (a receipt's message id and its send's, a
// reply's target, a chat and its sender, the LID map and the history's
// chats), and two values never merge into one. Each reference a case's line
// holds, it holds recorded again; every kind is held by some case.
func TestARecordedCaseKeepsItsReferences(t *testing.T) {
	t.Parallel()
	held := map[string]int{}
	eachCase(t, func(t *testing.T, path string) {
		_, entries := readCase(t, path)
		again := recordedAgain(t, entries, testKey)
		checkKeyedReferences(t, entries, again)
		for i := range entries {
			switch before := entries[i].Decoded.(type) {
			case *SendResult:
				checkPairs(t, i, sendPairs(entries, before), sendPairs(again, sameLine[*SendResult](t, again, i)), held)
			case *events.Message, *events.HistorySync:
				checkPairs(t, i, historyPairs(t, entries, i), historyPairs(t, again, i), held)
			}
		}
	})
	for _, what := range []string{"send's chat", "receipt", "reply target", "quoted chat", "quoted copy", "inline history", "mapped LID"} {
		if held[what] == 0 {
			t.Errorf("no recorded case holds a %s", what)
		}
	}
}

// checkKeyedReferences checks that each keyed value of a case maps to one
// value recorded again, and that no two map to the same one.
func checkKeyedReferences(t *testing.T, entries, again []Entry) {
	t.Helper()
	forward, backward := map[string]string{}, map[string]string{}
	repeated := 0
	for i := range entries {
		before, after := keyedValues(entries[i].Decoded), keyedValues(again[i].Decoded)
		if len(before) != len(after) {
			t.Fatalf("line %d: %d keyed values became %d", i, len(before), len(after))
		}
		for j := range before {
			if kind, _, _ := strings.Cut(before[j], " "); !strings.HasPrefix(after[j], kind+" ") {
				t.Fatalf("line %d: %s became %s", i, before[j], after[j])
			}
			if seen, ok := forward[before[j]]; ok {
				repeated++
				if seen != after[j] {
					t.Errorf("line %d: %s maps to %s and to %s", i, before[j], seen, after[j])
				}
			}
			if seen, ok := backward[after[j]]; ok && seen != before[j] {
				t.Errorf("line %d: %s and %s both map to %s", i, seen, before[j], after[j])
			}
			forward[before[j]], backward[after[j]] = after[j], before[j]
		}
	}
	if repeated == 0 {
		t.Error("the case holds no reference")
	}
}

// checkPairs checks that every pair of values that named the same thing on
// line i still does recorded again, and counts it as held, by its kind (a
// pair's name before any " #").
func checkPairs(t *testing.T, i int, before, after map[string][2]string, held map[string]int) {
	t.Helper()
	for what, pair := range before {
		if pair[0] != pair[1] || pair[0] == "" {
			continue
		}
		kind, _, _ := strings.Cut(what, " #")
		held[kind]++
		if again := after[what]; again[0] != again[1] || again[0] == "" {
			t.Errorf("line %d: the %s held as %q and became %q", i, what, pair, again)
		}
	}
}

// sendPairs are the pairs of values a case's send refers to others by,
// which match when the reference holds: its chat and its response's, its id
// and its receipt's, and, for a reply to a send in the case, the quote's
// target, chat and copy and those of the send it quotes.
func sendPairs(entries []Entry, send *SendResult) map[string][2]string {
	quote := send.Message.GetExtendedTextMessage().GetContextInfo()
	pairs := map[string][2]string{
		"send's chat": {send.To.String(), send.Response.Chat.String()},
		"receipt":     {send.Response.ID, ""},
	}
	for _, entry := range entries {
		switch value := entry.Decoded.(type) {
		case *events.Receipt:
			if slices.Contains(value.MessageIDs, send.Response.ID) {
				pairs["receipt"] = [2]string{send.Response.ID, send.Response.ID}
			}
		case *SendResult:
			if quote.GetStanzaID() != "" && value.Response.ID == quote.GetStanzaID() {
				pairs["reply target"] = [2]string{quote.GetStanzaID(), value.Response.ID}
				pairs["quoted chat"] = [2]string{quote.GetParticipant(), value.To.String()}
				pairs["quoted copy"] = [2]string{messageText(quote.GetQuotedMessage()), messageText(value.Message)}
			}
		}
	}
	return pairs
}

// messageText is a text message's text, plain or extended.
func messageText(message *waE2E.Message) string {
	if text := message.GetConversation(); text != "" {
		return text
	}
	return message.GetExtendedTextMessage().GetText()
}

// historyPairs are the pairs of values the history on line i refers to
// others by: an inline history's type and its notification's, and each LID
// mapping and the chat of its chunk it names.
func historyPairs(t *testing.T, entries []Entry, i int) map[string][2]string {
	t.Helper()
	pairs := map[string][2]string{}
	switch value := entries[i].Decoded.(type) {
	case *events.Message:
		if history := decodedInlineHistory(t, value); history != nil {
			notice := value.Message.GetProtocolMessage().GetHistorySyncNotification()
			pairs["inline history"] = [2]string{history.GetSyncType().String(), notice.GetSyncType().String()}
		}
	case *events.HistorySync:
		chats := map[string]bool{}
		for _, conversation := range value.Data.GetConversations() {
			chats[conversation.GetID()] = true
		}
		for j, mapping := range value.Data.GetPhoneNumberToLidMappings() {
			named := ""
			if chats[mapping.GetLidJID()] {
				named = mapping.GetLidJID()
			}
			pairs[fmt.Sprintf("mapped LID #%d", j)] = [2]string{mapping.GetLidJID(), named}
		}
	}
	return pairs
}

// Structure survives a second scrub: every line has the same fields, every
// number is the same (sizes, counts, durations, and times, since the case's
// clock starts on Epoch as the recording's does), every string has the same
// length in runes, and kept tokens are the same. The inline history is
// compressed anew, so only its decoding is compared (by the references).
// Every send keeps its chat's server, its time, the web prefix of its id,
// and its media's MIME type and host; every receipt its type; every Matrix
// result its event and error.
func TestARecordedCaseKeepsItsShapes(t *testing.T) {
	t.Parallel()
	held := map[string]int{}
	eachCase(t, func(t *testing.T, path string) {
		_, entries := readCase(t, path)
		again := recordedAgain(t, entries, testKey)
		for i := range entries {
			sameShape(t, fmt.Sprintf("line %d", i), entries[i].Value, again[i].Value)
			switch before := entries[i].Decoded.(type) {
			case *SendResult:
				held["send"]++
				if checkSendShape(t, i, before, sameLine[*SendResult](t, again, i)) {
					held["media send"]++
				}
			case *events.Receipt:
				held["receipt"]++
				if after := sameLine[*events.Receipt](t, again, i); after.Type != before.Type {
					t.Errorf("line %d: a %q receipt became %q", i, before.Type, after.Type)
				}
			case *MatrixResult:
				held["Matrix result"]++
				if after := sameLine[*MatrixResult](t, again, i); *after != *before {
					t.Errorf("line %d: the Matrix result %+v became %+v", i, *before, *after)
				}
			}
		}
	})
	for _, what := range []string{"send", "media send", "receipt", "Matrix result"} {
		if held[what] == 0 {
			t.Errorf("no recorded case holds a %s", what)
		}
	}
}

// checkSendShape checks that a send recorded again keeps its structure, and
// says whether it carries media.
func checkSendShape(t *testing.T, i int, before, after *SendResult) bool {
	t.Helper()
	if after.To.Server != before.To.Server || !after.Response.Timestamp.Equal(before.Response.Timestamp) ||
		strings.HasPrefix(after.Response.ID, whatsmeow.WebMessageIDPrefix) != strings.HasPrefix(before.Response.ID, whatsmeow.WebMessageIDPrefix) {
		t.Errorf("line %d: the send to %s at %s, id %s, became one to %s at %s, id %s", i,
			before.To.Server, before.Response.Timestamp, before.Response.ID, after.To.Server, after.Response.Timestamp, after.Response.ID)
	}
	mime, link := sendMedia(before.Message)
	if mime == "" {
		return false
	}
	if gotMIME, gotLink := sendMedia(after.Message); gotMIME != mime || mediaHost(t, gotLink) != mediaHost(t, link) {
		t.Errorf("line %d: the media %s at %s became %s at %s", i, mime, mediaHost(t, link), gotMIME, mediaHost(t, gotLink))
	}
	return true
}

// sendMedia is a send's media's MIME type and URL, whatever its kind.
func sendMedia(message *waE2E.Message) (mime, link string) {
	switch {
	case message.GetImageMessage() != nil:
		return message.GetImageMessage().GetMimetype(), message.GetImageMessage().GetURL()
	case message.GetVideoMessage() != nil:
		return message.GetVideoMessage().GetMimetype(), message.GetVideoMessage().GetURL()
	case message.GetAudioMessage() != nil:
		return message.GetAudioMessage().GetMimetype(), message.GetAudioMessage().GetURL()
	case message.GetDocumentMessage() != nil:
		return message.GetDocumentMessage().GetMimetype(), message.GetDocumentMessage().GetURL()
	}
	return "", ""
}

// mediaHost is a media URL's scheme and host.
func mediaHost(t *testing.T, link string) string {
	t.Helper()
	parsed, err := url.Parse(link)
	if err != nil {
		t.Fatal(err)
	}
	return parsed.Scheme + "://" + parsed.Host
}

func sameShape(t *testing.T, at string, before, after any) {
	t.Helper()
	switch b := before.(type) {
	case map[string]any:
		a, ok := after.(map[string]any)
		if !ok || len(a) != len(b) {
			t.Errorf("%s: fields %v became %v", at, b, after)
			return
		}
		for key, value := range b {
			if key != "initialHistBootstrapInlinePayload" {
				sameShape(t, at+"."+key, value, a[key])
			}
		}
	case []any:
		a, ok := after.([]any)
		if !ok || len(a) != len(b) {
			t.Errorf("%s: %d items became %v", at, len(b), after)
			return
		}
		for i := range b {
			sameShape(t, at, b[i], a[i])
		}
	case string:
		if a, ok := after.(string); !ok || utf8.RuneCountInString(a) != utf8.RuneCountInString(b) {
			t.Errorf("%s: %q became %v", at, b, after)
		}
	default:
		if before != after {
			t.Errorf("%s: %v became %v", at, before, after)
		}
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
