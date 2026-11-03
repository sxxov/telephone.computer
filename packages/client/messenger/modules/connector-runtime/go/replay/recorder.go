package replay

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"reflect"
	"sync"
	"time"
)

// FormatVersion is the recording format's version, on every line.
const FormatVersion = 1

// maxLine bounds one line when a recording is read back: a history chunk of
// a large account runs to a few megabytes.
const maxLine = 256 << 20

// Line is one recorded observation. A recording is these lines, one JSON
// object per line, in the order they were observed.
type Line struct {
	Version int    `json:"v"`
	Seq     int    `json:"seq"`
	AtMS    int64  `json:"at_ms"` // since the recording started
	Kind    string `json:"kind"`
	Type    string `json:"type"` // the Go type, for example "*events.Message"
	Reason  string `json:"reason,omitempty"`
	Value   any    `json:"value,omitempty"`
}

// Recorder scrubs each observed value and appends it to a recording. Nothing
// is written before it is scrubbed: the raw value lives only for the call.
type Recorder struct {
	mu    sync.Mutex
	out   io.Writer
	scrub *Scrubber
	clock func() time.Time
	start time.Time
	seq   int
}

// NewRecorder records to out. key is the recording's secret for the keyed
// hash: it must be random and must never be written anywhere, so the
// mapping cannot be reversed or linked to another recording.
func NewRecorder(out io.Writer, key []byte, clock func() time.Time) *Recorder {
	start := clock()
	return &Recorder{out: out, scrub: NewScrubber(key, start), clock: clock, start: start}
}

// Record scrubs value and appends it as one line of the given kind, with one
// write. A value of a type the recording format does not list (a new
// whatsmeow event after a bump), or one that cannot be encoded, is withheld:
// its line names the type and why, never the content, so the review sees it.
func (r *Recorder) Record(kind string, value any) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	line := Line{Version: FormatVersion, Seq: r.seq, AtMS: r.clock().Sub(r.start).Milliseconds(), Kind: kind, Type: typeTag(value)}
	r.seq++
	if _, listed := recordedTypes[line.Type]; !listed {
		line.Kind, line.Reason = KindWithheld, kind+": unlisted type"
	} else if encoded, err := encode(reflect.ValueOf(r.scrub.Scrub(value))); err != nil {
		line.Kind, line.Reason = KindWithheld, kind+": encode"
	} else {
		line.Value = encoded
	}
	data, err := marshalLine(line)
	if err != nil {
		return err
	}
	_, err = r.out.Write(data)
	return err
}

// Report is the scrubber's report so far: what it did, by field path.
func (r *Recorder) Report() map[string]int {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.scrub.Report()
}

func marshalLine(line Line) ([]byte, error) {
	var out bytes.Buffer
	encoder := json.NewEncoder(&out)
	encoder.SetEscapeHTML(false)
	err := encoder.Encode(line)
	return out.Bytes(), err
}

// Entry is one line read back, with its value decoded into the type it was
// recorded as (nil for a withheld line).
type Entry struct {
	Line
	Decoded any
}

// ReadRecording reads a recording back into typed values, ready for a player
// to hand to the protocol library's interface.
func ReadRecording(in io.Reader) ([]Entry, error) {
	scanner := bufio.NewScanner(in)
	scanner.Buffer(make([]byte, 64<<10), maxLine)
	var entries []Entry
	for scanner.Scan() {
		entry, err := readLine(scanner.Bytes())
		if err != nil {
			return nil, fmt.Errorf("replay: line %d: %w", len(entries)+1, err)
		}
		entries = append(entries, entry)
	}
	return entries, scanner.Err()
}

func readLine(raw []byte) (Entry, error) {
	var line Line
	data, err := parseJSON(raw)
	if err != nil {
		return Entry{}, err
	}
	if err := json.Unmarshal(raw, &line); err != nil {
		return Entry{}, err
	}
	if line.Version != FormatVersion {
		return Entry{}, fmt.Errorf("format version %d", line.Version)
	}
	if line.Kind == KindWithheld {
		return Entry{Line: line}, nil
	}
	t, ok := recordedTypes[line.Type]
	if !ok {
		return Entry{}, fmt.Errorf("unknown type %q", line.Type)
	}
	value, err := decode(t, data.(map[string]any)["value"])
	if err != nil {
		return Entry{}, err
	}
	line.Value = nil
	return Entry{Line: line, Decoded: value.Interface()}, nil
}
