package replay

import (
	"bytes"
	"encoding/base64"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
)

// The seed cases (cases.go), recorded from the test number
// with the Mac companion and reviewed, are the recorder's test input: real
// sessions, already scrubbed. A test records a case again with another key,
// which must map every keyed value anew and keep everything else.

// recordedCase reads the named case: its bytes and its typed lines.
func recordedCase(t *testing.T, name string) ([]byte, []Entry) {
	t.Helper()
	return readCase(t, CasePath("testdata", name))
}

// decodedInlineHistory is the inline history a recorded value carries,
// decoded, or nil when it carries none.
func decodedInlineHistory(t *testing.T, value any) *waHistorySync.HistorySync {
	t.Helper()
	message, ok := value.(*events.Message)
	if !ok {
		return nil
	}
	blob := message.Message.GetProtocolMessage().GetHistorySyncNotification().GetInitialHistBootstrapInlinePayload()
	if len(blob) == 0 {
		return nil
	}
	history, err := DecodeHistory(blob)
	if err != nil {
		t.Fatal(err)
	}
	return history
}

// readCase reads the recording at path.
func readCase(t *testing.T, path string) ([]byte, []Entry) {
	t.Helper()
	raw, entries, err := ReadCase(path)
	if err != nil {
		t.Fatalf("%s: %v", path, err)
	}
	return raw, entries
}

// eachCase runs check on every committed recording, one subtest per
// recording, named by its path under testdata.
func eachCase(t *testing.T, check func(t *testing.T, path string)) {
	t.Helper()
	paths, err := Cases("testdata")
	if err != nil || len(paths) == 0 {
		t.Fatalf("recorded cases: %v, %d", err, len(paths))
	}
	for _, path := range paths {
		name, err := filepath.Rel("testdata", path)
		if err != nil {
			t.Fatal(err)
		}
		t.Run(name, func(t *testing.T) { check(t, path) })
	}
}

// sameLine is line i of a case recorded again, as T, the type the line had.
func sameLine[T any](t *testing.T, again []Entry, i int) T {
	t.Helper()
	value, ok := again[i].Decoded.(T)
	if !ok {
		t.Fatalf("line %d became %s when recorded again", i, again[i].Type)
	}
	return value
}

// steppingClock reads a quarter second later each time, from Epoch, where a
// case's clock starts: recording a case again keeps its times.
func steppingClock() func() time.Time {
	at := Epoch.Add(-250 * time.Millisecond)
	return func() time.Time {
		at = at.Add(250 * time.Millisecond)
		return at
	}
}

// recordAgain records a case's lines again, as the tap would have recorded
// them, with key.
func recordAgain(t *testing.T, entries []Entry, key []byte) []byte {
	t.Helper()
	var out bytes.Buffer
	recorder := NewRecorder(&out, key, steppingClock())
	for _, entry := range entries {
		if entry.Decoded == nil {
			t.Fatalf("line %d is withheld: %s", entry.Seq, entry.Reason)
		}
		if err := recorder.Record(entry.Kind, entry.Decoded); err != nil {
			t.Fatal(err)
		}
	}
	return out.Bytes()
}

// keyed collects, in walk order, every value a scrub maps by its key, with
// its treatment: JID users, ids, names and secrets, the inline history's
// included. Kept tokens, filler text and times are not keyed.
type keyed struct{ values []string }

// keyedValues are value's keyed values, in walk order.
func keyedValues(value any) []string {
	collected := &keyed{}
	walker{leaf: collected}.value(value)
	return collected.values
}

func (k *keyed) add(rule treatment, value string) {
	k.values = append(k.values, string(rule)+" "+value)
}

func (k *keyed) str(value string, f field) string {
	if value == "" {
		return value
	}
	rule := classify(f, value)
	switch {
	case isTimeString(rule, f, value):
	case rule == mapJID:
		user, _ := splitJIDString(value)
		k.user(user)
	case rule == mapID || rule == mapName || rule == mapSecret:
		k.add(rule, value)
	}
	return value
}

// user adds a JID's user, unless the scrubber leaves it as it is.
func (k *keyed) user(user string) {
	if user != "" && !whatsAppOwnUser(user) {
		k.add(mapJID, user)
	}
}

func (k *keyed) jid(jid types.JID, f field) types.JID {
	k.user(jid.User)
	return jid
}

func (k *keyed) bytes(value []byte, f field) []byte {
	if len(value) > 0 {
		k.add(mapSecret, base64.StdEncoding.EncodeToString(value))
	}
	return value
}

// integer adds an integer id, in decimal, as the scrubber maps it.
func (k *keyed) integer(n int64, f field, limit uint64) int64 {
	if integerRule(f, n, limit) == mapID {
		k.add(mapID, strconv.FormatInt(n, 10))
	}
	return n
}

func (k *keyed) unsigned(n uint64, f field, limit uint64) uint64 {
	if unsignedRule(f, n, limit) == mapID {
		k.add(mapID, strconv.FormatUint(n, 10))
	}
	return n
}

func (k *keyed) float(n float64, f field) float64     { return n }
func (k *keyed) time(at time.Time, f field) time.Time { return at }
func (k *keyed) err(err error, f field) error         { return err }
func (k *keyed) mapKey(key, path string) string       { return key }
func (k *keyed) drop(path string)                     {}
func (k *keyed) history(path string)                  {}
