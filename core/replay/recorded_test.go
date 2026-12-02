package replay

import (
	"bytes"
	"encoding/base64"
	"fmt"
	"strconv"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"

	"telephone.computer/core/harness/recordings"
)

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
