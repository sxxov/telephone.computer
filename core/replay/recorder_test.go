package replay

import (
	"bytes"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"
	"unicode/utf8"

	"go.mau.fi/whatsmeow"
	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/encoding/protojson"

	"telephone.computer/core/harness/recordings"
	"telephone.computer/shared/harness/sink"
)

// A case recorded again is one typed line per observation, in order, a quarter second apart, and no keyed value of it
// (a JID's user, an id, a name, a secret) is left, however short: another key maps each anew.
func TestARecordedCaseRecordsAgainAsTypedScrubbedLines(t *testing.T) {
	t.Parallel()
	recordings.CheckEach(t, func(t *testing.T, _ string, seed []byte) {
		entries, err := ReadRecording(bytes.NewReader(seed))
		if err != nil {
			t.Fatal(err)
		}
		recording, again, err := recordCaseAgain(t, entries, testKey)
		if err != nil {
			t.Fatal(err)
		}
		for i, entry := range again {
			if entry.Kind != entries[i].Kind || entry.Type != entries[i].Type || entry.Seq != i || entry.Decoded == nil {
				t.Errorf("line %d = %s %s seq %d; want %s %s", i, entry.Kind, entry.Type, entry.Seq, entries[i].Kind, entries[i].Type)
			}
			if i > 0 && entry.AtMS != again[i-1].AtMS+lineGap.Milliseconds() {
				t.Errorf("line %d at %d ms; want a quarter second after the line before", i, entry.AtMS)
			}
		}
		text, err := expandHistories(recording, again)
		if err != nil {
			t.Fatal(err)
		}
		found := listTokens(text)
		checked := 0
		for _, entry := range entries {
			for _, value := range collectKeyedValues(entry.Decoded) {
				_, original, _ := strings.Cut(value, " ")
				if utf8.RuneCountInString(original) < 6 {
					continue // a short value can recur by chance; references are checked at every width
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

// expandHistories returns a recording's text with each inline history it holds, decoded: compressed, its values would
// not show.
func expandHistories(recording []byte, entries []RecordingEntry) (string, error) {
	text := []string{string(recording)}
	for _, entry := range entries {
		history, err := decodeInlineHistory(entry.Decoded)
		if err != nil {
			return "", err
		}
		if history != nil {
			text = append(text, protojson.Format(history))
		}
	}
	return strings.Join(text, "\n"), nil
}

// Whoever holds a recording's key can reverse every mapping in it, so neither the recording nor its report holds the
// key in any form an encoder could give it.
func TestARecordingAndItsReportHoldNoFormOfTheKey(t *testing.T) {
	t.Parallel()
	entries, err := seedCase(t, "app-sends")
	if err != nil {
		t.Fatal(err)
	}
	key := []byte("this recording's own key, never written")
	var out bytes.Buffer
	recorder := NewRecorder(&out, key, Epoch)
	for _, entry := range entries {
		if err := recorder.Record(entry.Kind, entry.Decoded); err != nil {
			t.Fatal(err)
		}
	}
	report, err := json.Marshal(recorder.Report())
	if err != nil {
		t.Fatal(err)
	}
	written := out.String() + string(report)
	for _, form := range []string{
		string(key), hex.EncodeToString(key), base64.StdEncoding.EncodeToString(key),
		base64.RawURLEncoding.EncodeToString(key), "own key",
	} {
		if strings.Contains(written, form) {
			t.Errorf("the recording or its report holds the key as %q", form)
		}
	}
}

func TestTheSameCaseAndKeyGiveTheSameRecording(t *testing.T) {
	t.Parallel()
	entries, err := seedCase(t, "app-sends")
	if err != nil {
		t.Fatal(err)
	}
	first, firstErr := recordAgain(t, entries, testKey)
	second, secondErr := recordAgain(t, entries, testKey)
	other, otherErr := recordAgain(t, entries, []byte("another recording's key"))
	if err := errors.Join(firstErr, secondErr, otherErr); err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(first, second) {
		t.Fatal("the same case and key gave two recordings")
	}
	if bytes.Equal(first, other) {
		t.Fatal("two keys gave the same recording")
	}
}

// What refers to what survives a second scrub: each keyed value maps to one value wherever it appears (a receipt's
// message id and its send's, a reply's target, a chat and its sender, the LID map and the history's chats), and two
// values never merge into one, at any width. Each reference a case's line holds, it holds recorded again; every kind is
// held by some case.
func TestARecordedCaseKeepsItsReferences(t *testing.T) {
	t.Parallel()
	held := newTally()
	recordings.CheckEach(t, func(t *testing.T, _ string, seed []byte) {
		counts := map[string]int{}
		defer held.add(counts)
		entries, err := ReadRecording(bytes.NewReader(seed))
		if err != nil {
			t.Fatal(err)
		}
		_, again, err := recordCaseAgain(t, entries, testKey)
		if err != nil {
			t.Fatal(err)
		}
		if err := checkKeyedReferences(entries, again); err != nil {
			t.Error(err)
		}
		for i := range entries {
			var before, after map[string][2]string
			switch value := entries[i].Decoded.(type) {
			case *SendResult:
				sent, err := decodeLine[*SendResult](again, i)
				if err != nil {
					t.Fatal(err)
				}
				before, after = collectSendPairs(entries, value), collectSendPairs(again, sent)
			case *events.Message, *events.HistorySync:
				before, err = collectHistoryPairs(entries, i)
				if err == nil {
					after, err = collectHistoryPairs(again, i)
				}
				if err != nil {
					t.Fatal(err)
				}
			}
			if err := checkPairsHeld(i, before, after, counts); err != nil {
				t.Error(err)
			}
		}
	})
	for _, what := range held.listMissing([]string{"send's chat", "receipt", "reply target", "quoted chat", "quoted copy", "inline history", "mapped LID"}) {
		t.Errorf("no recorded case holds a %s", what)
	}
}

// checkKeyedReferences checks that each keyed value of a case maps to one value recorded again, and that no two, of any
// width, map to the same one.
func checkKeyedReferences(entries, again []RecordingEntry) error {
	forward, backward := map[string]string{}, map[string]string{}
	repeated := 0
	var problems []error
	for i := range entries {
		before, after := collectKeyedValues(entries[i].Decoded), collectKeyedValues(again[i].Decoded)
		if len(before) != len(after) {
			return fmt.Errorf("line %d: %d keyed values became %d", i, len(before), len(after))
		}
		for j := range before {
			if kind, _, _ := strings.Cut(before[j], " "); !strings.HasPrefix(after[j], kind+" ") {
				return fmt.Errorf("line %d: %s became %s", i, before[j], after[j])
			}
			if seen, ok := forward[before[j]]; ok {
				repeated++
				if seen != after[j] {
					problems = append(problems, fmt.Errorf("line %d: %s maps to %s and to %s", i, before[j], seen, after[j]))
				}
			}
			if seen, ok := backward[after[j]]; ok && seen != before[j] {
				problems = append(problems, fmt.Errorf("line %d: %s and %s both map to %s", i, seen, before[j], after[j]))
			}
			forward[before[j]], backward[after[j]] = after[j], before[j]
		}
	}
	if repeated == 0 {
		problems = append(problems, errors.New("the case holds no reference"))
	}
	return errors.Join(problems...)
}

// checkPairsHeld checks that every pair of values that named the same thing on line i still does recorded again, and
// counts it as held, by its kind (a pair's name before any " #").
func checkPairsHeld(i int, before, after map[string][2]string, held map[string]int) error {
	var problems []error
	for what, pair := range before {
		if pair[0] != pair[1] || pair[0] == "" {
			continue
		}
		kind, _, _ := strings.Cut(what, " #")
		held[kind]++
		if again := after[what]; again[0] != again[1] || again[0] == "" {
			problems = append(problems, fmt.Errorf("line %d: the %s held as %q and became %q", i, what, pair, again))
		}
	}
	return errors.Join(problems...)
}

// collectSendPairs returns the pairs of values a case's send refers to others by, which match when the reference
// holds: its chat and its response's, its id and its receipt's, and, for a reply to a send in the case, the quote's
// target, chat and copy and those of the send it quotes.
func collectSendPairs(entries []RecordingEntry, send *SendResult) map[string][2]string {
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
				pairs["quoted copy"] = [2]string{readMessageText(quote.GetQuotedMessage()), readMessageText(value.Message)}
			}
		}
	}
	return pairs
}

// readMessageText returns a text message's text, plain or extended.
func readMessageText(message *waE2E.Message) string {
	if text := message.GetConversation(); text != "" {
		return text
	}
	return message.GetExtendedTextMessage().GetText()
}

// collectHistoryPairs returns the pairs of values the history on line i refers to others by: an inline history's type
// and its notification's, and each LID mapping and the chat of its chunk it names.
func collectHistoryPairs(entries []RecordingEntry, i int) (map[string][2]string, error) {
	pairs := map[string][2]string{}
	switch value := entries[i].Decoded.(type) {
	case *events.Message:
		history, err := decodeInlineHistory(value)
		if err != nil {
			return nil, err
		}
		if history != nil {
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
	return pairs, nil
}

// Structure survives a second scrub: every line has the same fields, every number is the same (sizes, counts,
// durations, and times, since the case's clock starts on Epoch as the recording's does), every string has the same
// length in runes, and kept tokens are the same. The inline history is compressed anew, so only its decoding is
// compared (by the references). Every send keeps its chat's server, its time, the web prefix of its id, and its
// media's MIME type and host; every receipt its type; every Matrix result its event and error.
func TestARecordedCaseKeepsItsShapes(t *testing.T) {
	t.Parallel()
	held := newTally()
	recordings.CheckEach(t, func(t *testing.T, _ string, seed []byte) {
		counts := map[string]int{}
		defer held.add(counts)
		entries, err := ReadRecording(bytes.NewReader(seed))
		if err != nil {
			t.Fatal(err)
		}
		_, again, err := recordCaseAgain(t, entries, testKey)
		if err != nil {
			t.Fatal(err)
		}
		for i := range entries {
			if err := compareShape(fmt.Sprintf("line %d", i), entries[i].Value, again[i].Value); err != nil {
				t.Error(err)
			}
			if err := compareLine(i, entries[i], again, counts); err != nil {
				t.Error(err)
			}
		}
	})
	for _, what := range held.listMissing([]string{"send", "media send", "receipt", "Matrix result"}) {
		t.Errorf("no recorded case holds a %s", what)
	}
}

// compareLine checks line i of a case against the line recorded again by its type, and counts what it held.
func compareLine(i int, entry RecordingEntry, again []RecordingEntry, held map[string]int) error {
	switch before := entry.Decoded.(type) {
	case *SendResult:
		after, err := decodeLine[*SendResult](again, i)
		if err != nil {
			return err
		}
		held["send"]++
		media, err := compareSend(i, before, after)
		if media {
			held["media send"]++
		}
		return err
	case *events.Receipt:
		held["receipt"]++
		after, err := decodeLine[*events.Receipt](again, i)
		if err == nil && after.Type != before.Type {
			err = fmt.Errorf("line %d: a %q receipt became %q", i, before.Type, after.Type)
		}
		return err
	case *MatrixResult:
		held["Matrix result"]++
		after, err := decodeLine[*MatrixResult](again, i)
		if err == nil && *after != *before {
			err = fmt.Errorf("line %d: the Matrix result %+v became %+v", i, *before, *after)
		}
		return err
	}
	return nil
}

// compareSend checks that a send recorded again keeps its structure, and reports whether it carries media.
func compareSend(i int, before, after *SendResult) (bool, error) {
	var problems []error
	if after.To.Server != before.To.Server || !after.Response.Timestamp.Equal(before.Response.Timestamp) ||
		strings.HasPrefix(after.Response.ID, whatsmeow.WebMessageIDPrefix) != strings.HasPrefix(before.Response.ID, whatsmeow.WebMessageIDPrefix) {
		problems = append(problems, fmt.Errorf("line %d: the send to %s at %s, id %s, became one to %s at %s, id %s", i,
			before.To.Server, before.Response.Timestamp, before.Response.ID, after.To.Server, after.Response.Timestamp, after.Response.ID))
	}
	mime, link := readSentMedia(before.Message)
	if mime == "" {
		return false, errors.Join(problems...)
	}
	gotMIME, gotLink := readSentMedia(after.Message)
	host, gotHost := parseMediaHost(link), parseMediaHost(gotLink)
	if gotMIME != mime || host != gotHost {
		problems = append(problems, fmt.Errorf("line %d: the media %s at %s became %s at %s", i, mime, host, gotMIME, gotHost))
	}
	return true, errors.Join(problems...)
}

// readSentMedia returns a send's media's MIME type and URL, whatever its kind.
func readSentMedia(message *waE2E.Message) (mime, link string) {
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

// parseMediaHost returns a media URL's scheme and host, or what it holds when it is no URL.
func parseMediaHost(link string) string {
	parsed, err := url.Parse(link)
	if err != nil {
		return "unparsable " + link
	}
	return parsed.Scheme + "://" + parsed.Host
}

// compareShape checks that after has before's fields, lengths and numbers, at.
func compareShape(at string, before, after any) error {
	switch b := before.(type) {
	case map[string]any:
		a, ok := after.(map[string]any)
		if !ok || len(a) != len(b) {
			return fmt.Errorf("%s: fields %v became %v", at, b, after)
		}
		var problems []error
		for key, value := range b {
			if key != "initialHistBootstrapInlinePayload" {
				problems = append(problems, compareShape(at+"."+key, value, a[key]))
			}
		}
		return errors.Join(problems...)
	case []any:
		a, ok := after.([]any)
		if !ok || len(a) != len(b) {
			return fmt.Errorf("%s: %d items became %v", at, len(b), after)
		}
		var problems []error
		for i := range b {
			problems = append(problems, compareShape(at, b[i], a[i]))
		}
		return errors.Join(problems...)
	case string:
		if a, ok := after.(string); !ok || utf8.RuneCountInString(a) != utf8.RuneCountInString(b) {
			return fmt.Errorf("%s: %q became %v", at, b, after)
		}
	default:
		if before != after {
			return fmt.Errorf("%s: %v became %v", at, before, after)
		}
	}
	return nil
}

// A value of a type the format does not list, or one the codec cannot write, is withheld: its line names the type and
// why, never the content (the sentinel, in any form), and the recording stays readable.
func TestTheRecorderWithholdsWhatItCannotRecord(t *testing.T) {
	t.Parallel()
	var out bytes.Buffer
	recorder := NewRecorder(&out, testKey, testBase)
	unlisted := &struct{ Note string }{Note: sink.Sentinel}
	unwritable := &events.ConnectFailure{Raw: &waBinary.Node{Tag: "failure", Content: struct{ Note string }{sink.Sentinel}}}
	for _, value := range []any{unlisted, unwritable, &events.Connected{}} {
		if err := recorder.Record(KindEvent, value); err != nil {
			t.Fatal(err)
		}
	}
	if form, ok := sink.FindSentinel(out.String()); ok {
		t.Fatalf("a withheld line carries content, %s: %s", form, out.String())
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

// A line that does not decode fails the whole recording, read or reviewed, named by its number and quoting nothing.
// Each recorded line, with the sentinel planted in turn as each string it holds and as a key beside each object's own
// (its type and its fields' names among them), follows a good line: where it does not decode, neither error holds the
// sentinel in any form, and both name line 2.
func TestALineThatDoesNotDecodeIsNamedByItsNumberAlone(t *testing.T) {
	t.Parallel()
	recordings.CheckEach(t, func(t *testing.T, _ string, seed []byte) {
		lines := bytes.SplitAfter(bytes.TrimSuffix(seed, []byte("\n")), []byte("\n"))
		failed := 0
		for _, raw := range lines {
			planted, err := plantEverywhere(bytes.TrimSuffix(raw, []byte("\n")))
			if err != nil {
				t.Fatal(err)
			}
			for _, line := range planted {
				recording := append(append(slices.Clone(lines[0]), line...), '\n')
				entries, readErr := ReadRecording(bytes.NewReader(recording))
				if readErr == nil {
					continue
				}
				_, reviewErr := ReviewRecording(recording, nil)
				for _, err := range []error{readErr, reviewErr} {
					if form, ok := sink.FindSentinel(fmt.Sprint(err)); ok || err == nil || !strings.Contains(err.Error(), "line 2:") {
						t.Fatalf("a line that does not decode, %s, failed as %v (the sentinel %s)", line, err, form)
					}
				}
				if entries != nil {
					t.Fatalf("a line that does not decode left %d entries", len(entries))
				}
				failed++
			}
		}
		if failed == 0 {
			t.Error("no planted line failed to decode")
		}
	})
}

// plantEverywhere returns a recorded line with the sentinel planted at each place its JSON allows, one at a time: as
// each string it holds, and as a key beside each object's own.
func plantEverywhere(raw []byte) ([][]byte, error) {
	line, err := decodeJSON(raw)
	if err != nil {
		return nil, err
	}
	var planted [][]byte
	for _, place := range listPlaces(line) {
		place(sink.Sentinel)
		encoded, err := json.Marshal(line)
		if err != nil {
			return nil, err
		}
		planted = append(planted, encoded)
		place(nil)
	}
	return planted, nil
}

// listPlaces returns the places in a line's JSON the sentinel can be planted, each a func that plants it, or with nil
// restores what was there: each string, and a key beside each object's own.
func listPlaces(node any) []func(sentinel any) {
	var found []func(any)
	switch node := node.(type) {
	case map[string]any:
		found = append(found, func(sentinel any) {
			if sentinel == nil {
				delete(node, sink.Sentinel)
			} else {
				node[sink.Sentinel] = true
			}
		})
		for _, key := range slices.Sorted(maps.Keys(node)) {
			found = append(found, listPlacesIn(node[key], func(value any) { node[key] = value })...)
		}
	case []any:
		for i, item := range node {
			found = append(found, listPlacesIn(item, func(value any) { node[i] = value })...)
		}
	}
	return found
}

// listPlacesIn returns the places in value, which set puts back where it sits: value itself if it is a string, and the
// places inside it.
func listPlacesIn(value any, set func(any)) []func(any) {
	text, ok := value.(string)
	if !ok {
		return listPlaces(value)
	}
	return []func(any){func(sentinel any) {
		if sentinel == nil {
			set(text)
		} else {
			set(sentinel)
		}
	}}
}

// The seed cases (core/harness/recordings), recorded from the test number with the Mac companion and reviewed, are the
// recorder's test input: real sessions, already scrubbed. A test records a case again with another key, which must map
// every keyed value anew and keep everything else.

// whatsApp is the network the seed cases here are WhatsApp's under.
const whatsApp = "whatsapp"

// seedCase is the typed lines of WhatsApp's named seed case: recordings.ReadCase finds and reads it, and ReadRecording,
// the one decoder, decodes it.
func seedCase(t testing.TB, name string) ([]RecordingEntry, error) {
	return ReadRecording(bytes.NewReader(recordings.ReadCase(t, whatsApp, name)))
}

// decodeInlineHistory returns the inline history a recorded value carries, decoded, or nil when it carries none.
func decodeInlineHistory(value any) (*waHistorySync.HistorySync, error) {
	message, ok := value.(*events.Message)
	if !ok {
		return nil, nil
	}
	blob := message.Message.GetProtocolMessage().GetHistorySyncNotification().GetInitialHistBootstrapInlinePayload()
	if len(blob) == 0 {
		return nil, nil
	}
	return DecodeHistory(blob)
}

// tally adds up what the cases held, by kind, as they run in parallel: each case counts into a map of its own and adds
// it once its check is done.
type tally struct {
	mu   sync.Mutex
	held map[string]int
}

func newTally() *tally { return &tally{held: map[string]int{}} }

func (t *tally) add(counts map[string]int) {
	t.mu.Lock()
	defer t.mu.Unlock()
	for kind, n := range counts {
		t.held[kind] += n
	}
}

// listMissing lists the kinds of want that no case held.
func (t *tally) listMissing(want []string) []string {
	t.mu.Lock()
	defer t.mu.Unlock()
	var listMissing []string
	for _, kind := range want {
		if t.held[kind] == 0 {
			listMissing = append(listMissing, kind)
		}
	}
	return listMissing
}

// decodeLine decodes line i of a case recorded again as T, the type the line had.
func decodeLine[T any](again []RecordingEntry, i int) (T, error) {
	value, ok := again[i].Decoded.(T)
	if !ok {
		return value, fmt.Errorf("line %d became %s when recorded again", i, again[i].Type)
	}
	return value, nil
}

// lineGap is how far apart a case's lines are recorded again.
const lineGap = 250 * time.Millisecond

// recordAgain records a case's lines again, as the tap would have recorded them, with key: in a synctest bubble, a
// line every quarter second on its clock. The scrub's base is Epoch, where a case's clock starts, so recording a case
// again keeps its times.
func recordAgain(t *testing.T, entries []RecordingEntry, key []byte) ([]byte, error) {
	var out bytes.Buffer
	var err error
	synctest.Test(t, func(*testing.T) {
		recorder := NewRecorder(&out, key, Epoch)
		for _, entry := range entries {
			time.Sleep(lineGap)
			if entry.Decoded == nil {
				err = fmt.Errorf("line %d is withheld: %s", entry.Seq, entry.Reason)
				return
			}
			if err = recorder.Record(entry.Kind, entry.Decoded); err != nil {
				return
			}
		}
	})
	if err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

// recordCaseAgain records a case again with key and reads it back, one line for each of entries.
func recordCaseAgain(t *testing.T, entries []RecordingEntry, key []byte) ([]byte, []RecordingEntry, error) {
	recording, err := recordAgain(t, entries, key)
	if err != nil {
		return nil, nil, err
	}
	again, err := ReadRecording(bytes.NewReader(recording))
	if err == nil && len(again) != len(entries) {
		err = fmt.Errorf("%d lines for %d observations", len(again), len(entries))
	}
	return recording, again, err
}

// keyed collects, in walk order, every value a scrub maps by its key, with its treatment: JID users, ids, names and
// secrets, the inline history's included. Kept tokens, filler text and times are not keyed.
type keyed struct{ values []string }

// collectKeyedValues collects value's keyed values, in walk order.
func collectKeyedValues(value any) []string {
	collected := &keyed{}
	valueWalk{leaf: collected}.walkValue(value)
	return collected.values
}

func (k *keyed) add(rule treatment, value string) {
	k.values = append(k.values, string(rule)+" "+value)
}

func (k *keyed) visitString(value string, f field) string {
	if value == "" {
		return value
	}
	rule := classify(f, value)
	switch {
	case isTimeString(rule, f, value):
	case rule == mapJID:
		user, _ := splitJIDString(value)
		k.addUser(user)
	case rule == mapID || rule == mapName || rule == mapSecret:
		k.add(rule, value)
	}
	return value
}

// addUser adds a JID's user, unless the scrubber leaves it as it is.
func (k *keyed) addUser(user string) {
	if user != "" && !isWhatsAppOwnUser(user) {
		k.add(mapJID, user)
	}
}

func (k *keyed) visitJID(jid types.JID, f field) types.JID {
	k.addUser(jid.User)
	return jid
}

func (k *keyed) visitBytes(value []byte, f field) []byte {
	if len(value) > 0 {
		k.add(mapSecret, base64.StdEncoding.EncodeToString(value))
	}
	return value
}

// visitInteger adds an integer id, in decimal, as the scrubber maps it.
func (k *keyed) visitInteger(n int64, f field, limit uint64) int64 {
	if classifyInteger(f, n, limit) == mapID {
		k.add(mapID, strconv.FormatInt(n, 10))
	}
	return n
}

func (k *keyed) visitUnsigned(n uint64, f field, limit uint64) uint64 {
	if classifyUnsigned(f, n, limit) == mapID {
		k.add(mapID, strconv.FormatUint(n, 10))
	}
	return n
}

func (k *keyed) visitFloat(n float64, f field) float64     { return n }
func (k *keyed) visitTime(at time.Time, f field) time.Time { return at }
func (k *keyed) visitError(err error, f field) error       { return err }
func (k *keyed) mapKey(key, path string) string            { return key }
func (k *keyed) drop(path string)                          {}
func (k *keyed) noteHistory(path string)                   {}
func (k *keyed) visitSecret(value []byte) []byte           { return value }
func (k *keyed) noteSealed(path string)                    {}
