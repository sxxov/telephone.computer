package replay

import (
	"bytes"
	"fmt"
	"strings"
	"testing"
	"unicode/utf8"

	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/types"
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
	for _, name := range recordedCases(t) {
		_, entries := recordedCase(t, name)
		recording := recordAgain(t, entries, testKey)
		again := recordedAgain(t, entries, testKey)
		for i, entry := range again {
			if entry.Kind != entries[i].Kind || entry.Type != entries[i].Type || entry.Seq != i || entry.Decoded == nil {
				t.Errorf("%s line %d = %s %s seq %d; want %s %s", name, i, entry.Kind, entry.Type, entry.Seq, entries[i].Kind, entries[i].Type)
			}
			if i > 0 && entry.AtMS != again[i-1].AtMS+250 {
				t.Errorf("%s line %d at %d ms; want a quarter second after the line before", name, i, entry.AtMS)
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
					t.Errorf("%s: %s survived a second scrub", name, value)
				}
			}
		}
		if checked == 0 {
			t.Errorf("%s holds no keyed value", name)
		}
	}
}

// searchable is a recording's text with each inline history it holds,
// decoded: compressed, its values would not show.
func searchable(t *testing.T, recording []byte, entries []Entry) string {
	t.Helper()
	text := []string{string(recording)}
	for _, entry := range entries {
		message, ok := entry.Decoded.(*events.Message)
		if !ok {
			continue
		}
		if blob := message.Message.GetProtocolMessage().GetHistorySyncNotification().GetInitialHistBootstrapInlinePayload(); len(blob) > 0 {
			history, err := DecodeHistory(blob)
			if err != nil {
				t.Fatal(err)
			}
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
// chats), and two values never merge into one.
func TestARecordedCaseKeepsItsReferences(t *testing.T) {
	t.Parallel()
	for _, name := range recordedCases(t) {
		_, entries := recordedCase(t, name)
		again := recordedAgain(t, entries, testKey)
		forward, backward := map[string]string{}, map[string]string{}
		repeated := 0
		for i := range entries {
			before, after := keyedValues(entries[i].Decoded), keyedValues(again[i].Decoded)
			if len(before) != len(after) {
				t.Fatalf("%s line %d: %d keyed values became %d", name, i, len(before), len(after))
			}
			for j := range before {
				if kind, _, _ := strings.Cut(before[j], " "); !strings.HasPrefix(after[j], kind+" ") {
					t.Fatalf("%s line %d: %s became %s", name, i, before[j], after[j])
				}
				if seen, ok := forward[before[j]]; ok {
					repeated++
					if seen != after[j] {
						t.Errorf("%s line %d: %s maps to %s and to %s", name, i, before[j], seen, after[j])
					}
				}
				if seen, ok := backward[after[j]]; ok && seen != before[j] {
					t.Errorf("%s line %d: %s and %s both map to %s", name, i, seen, before[j], after[j])
				}
				forward[before[j]], backward[after[j]] = after[j], before[j]
			}
		}
		if repeated == 0 {
			t.Errorf("%s holds no reference", name)
		}
	}
	checkSendReferences(t)
	checkHistoryReferences(t)
}

// checkSendReferences names app-sends' references: the reply quotes the
// text send, and each send has its receipt.
func checkSendReferences(t *testing.T) {
	_, entries := recordedCase(t, "app-sends")
	again := recordedAgain(t, entries, testKey)
	var sends []*SendResult
	receipts := map[string]bool{}
	for _, entry := range again {
		switch value := entry.Decoded.(type) {
		case *SendResult:
			sends = append(sends, value)
		case *events.Receipt:
			receipts[value.MessageIDs[0]] = true
		}
	}
	if len(sends) != 5 {
		t.Fatalf("%d sends in app-sends, want 5", len(sends))
	}
	first, reply := sends[0], sends[len(sends)-1]
	quote := reply.Message.GetExtendedTextMessage().GetContextInfo()
	checks := map[string][2]string{
		"reply target": {quote.GetStanzaID(), first.Response.ID},
		"quoted chat":  {quote.GetParticipant(), first.To.String()},
		"quoted copy":  {quote.GetQuotedMessage().GetConversation(), first.Message.GetExtendedTextMessage().GetText()},
		"send's chat":  {first.Response.Chat.String(), first.To.String()},
	}
	for what, pair := range checks {
		if pair[0] != pair[1] || pair[0] == "" {
			t.Errorf("%s: %q and %q; want the same scrubbed value", what, pair[0], pair[1])
		}
	}
	for _, send := range sends {
		if !receipts[send.Response.ID] {
			t.Errorf("send %s has no receipt", send.Response.ID)
		}
	}
}

// checkHistoryReferences names pairing-history's: each inline history still
// decodes as its notification's type, and the RECENT chunk's LID map still
// names its chats.
func checkHistoryReferences(t *testing.T) {
	_, entries := recordedCase(t, "pairing-history")
	again := recordedAgain(t, entries, testKey)
	inline, mapped := 0, 0
	for _, entry := range again {
		switch value := entry.Decoded.(type) {
		case *events.Message:
			notice := value.Message.GetProtocolMessage().GetHistorySyncNotification()
			if len(notice.GetInitialHistBootstrapInlinePayload()) == 0 {
				continue
			}
			history, err := DecodeHistory(notice.GetInitialHistBootstrapInlinePayload())
			if err != nil || history.GetSyncType().String() != notice.GetSyncType().String() {
				t.Errorf("inline %s history: %v, %v", notice.GetSyncType(), history.GetSyncType(), err)
			}
			inline++
		case *events.HistorySync:
			chats := map[string]bool{}
			for _, conversation := range value.Data.GetConversations() {
				chats[conversation.GetID()] = true
			}
			for _, mapping := range value.Data.GetPhoneNumberToLidMappings() {
				if chats[mapping.GetLidJID()] {
					mapped++
				}
			}
		}
	}
	if inline != 3 || mapped != 23 {
		t.Errorf("%d inline histories (want 3), %d mapped LIDs naming a chat (want 23)", inline, mapped)
	}
}

// Structure survives a second scrub: every line has the same fields, every
// number is the same (sizes, counts, durations, and times, since the case's
// clock starts on Epoch as the recording's does), every string has the same
// length in runes, and kept tokens are the same. The inline history is
// compressed anew, so only its decoding is compared (by the references).
func TestARecordedCaseKeepsItsShapes(t *testing.T) {
	t.Parallel()
	for _, name := range recordedCases(t) {
		_, entries := recordedCase(t, name)
		again := recordedAgain(t, entries, testKey)
		for i := range entries {
			sameShape(t, fmt.Sprintf("%s line %d", name, i), entries[i].Value, again[i].Value)
		}
	}
	_, entries := recordedCase(t, "app-sends")
	again := recordedAgain(t, entries, testKey)
	image := again[6].Decoded.(*SendResult)
	if image.Message.GetImageMessage().GetMimetype() != "image/jpeg" || !strings.HasPrefix(image.Message.GetImageMessage().GetURL(), "https://mmg.whatsapp.net/") ||
		!strings.HasPrefix(image.Response.ID, "3EB0") || image.To.Server != types.HiddenUserServer || image.Response.Timestamp.Year() != Epoch.Year() {
		t.Errorf("the image send lost its structure: %+v", image)
	}
	if again[3].Decoded.(*events.Receipt).Type != types.ReceiptTypeSender || again[10].Decoded.(*MatrixResult).Event != "matrixreaction" {
		t.Error("a receipt's type or a Matrix result's event changed")
	}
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
