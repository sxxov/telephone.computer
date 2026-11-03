package replay

import (
	"bytes"
	"encoding/base64"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/types"
)

// The seed cases (testdata/whatsapp/<case>), recorded from the test number
// with the Mac companion and reviewed, are the recorder's test input: real
// sessions, already scrubbed. A test records a case again with another key,
// which must map every keyed value anew and keep everything else.

// recordedCase reads one case: its bytes and its typed lines.
func recordedCase(t *testing.T, name string) ([]byte, []Entry) {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("testdata", "whatsapp", name, "recording.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	entries, err := ReadRecording(bytes.NewReader(raw))
	if err != nil {
		t.Fatalf("%s: %v", name, err)
	}
	return raw, entries
}

// recordedCases names every committed case.
func recordedCases(t *testing.T) []string {
	t.Helper()
	paths, err := filepath.Glob(filepath.Join("testdata", "whatsapp", "*", "recording.jsonl"))
	if err != nil || len(paths) == 0 {
		t.Fatalf("recorded cases: %v, %d", err, len(paths))
	}
	names := make([]string, len(paths))
	for i, path := range paths {
		names[i] = filepath.Base(filepath.Dir(path))
	}
	return names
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
		k.user(value[:max(strings.LastIndexByte(value, '@'), 0)])
	case rule == mapID || rule == mapName || rule == mapSecret:
		k.add(rule, value)
	}
	return value
}

// user adds a JID's user, before its agent and device, as the scrubber maps
// it; the status broadcast and PSA users stay as they are.
func (k *keyed) user(part string) {
	if cut := strings.IndexAny(part, ".:"); cut >= 0 {
		part = part[:cut]
	}
	if part != "" && part != types.StatusBroadcastJID.User && part != types.PSAJID.User {
		k.add(mapJID, part)
	}
}

func (k *keyed) jid(jid types.JID, f field) types.JID {
	k.user(jid.User)
	return jid
}

func (k *keyed) bytes(w walker, value []byte, f field, depth int) []byte {
	if f.path == inlineHistoryPath && len(value) > 0 {
		if _, ok := inlineHistory(w, value, depth); ok {
			return value
		}
	}
	if len(value) > 0 {
		k.add(mapSecret, base64.StdEncoding.EncodeToString(value))
	}
	return value
}

func (k *keyed) integer(n int64, f field, limit uint64) int64    { return n }
func (k *keyed) unsigned(n uint64, f field, limit uint64) uint64 { return n }
func (k *keyed) float(n float64, f field) float64                { return n }
func (k *keyed) time(at time.Time, f field) time.Time            { return at }
func (k *keyed) err(err error, f field) error                    { return err }
func (k *keyed) mapKey(key, path string) string                  { return key }
func (k *keyed) drop(path string)                                {}
