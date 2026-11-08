package replay

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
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
	start time.Time
	seq   int
}

// NewRecorder records to out, each line at its time since now. key is the
// recording's secret for the keyed hash: it must be random and must never be
// written anywhere, so the mapping cannot be reversed or linked to another
// recording. base is the time the scrubber moves onto Epoch: the time the
// recording starts, or Epoch itself for values already scrubbed, so their
// times stay as they are.
func NewRecorder(out io.Writer, key []byte, base time.Time) *Recorder {
	return &Recorder{out: out, scrub: NewScrubber(key, base), start: time.Now()}
}

// Record scrubs value and appends it as one line of the given kind, with one
// write. A value of a type the recording format does not list (a new
// whatsmeow event after a bump), or one that cannot be encoded, is withheld:
// its line names the type and why, never the content, so the review sees it.
func (r *Recorder) Record(kind string, value any) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	line := r.line(kind, value)
	if _, listed := recordedTypes[line.Type]; !listed {
		line = withheld(line, "unlisted type")
	} else if encoded, err := encode(reflect.ValueOf(r.scrub.Scrub(value))); err != nil {
		line = withheld(line, "encode")
	} else {
		line.Value = encoded
	}
	return r.write(line)
}

// Withhold appends a withheld line for an observation that was not recorded
// (the tap's call panicked): its type and the reason, never its content. The
// review lists it and Approve refuses the recording, so a recording with a
// hole is never committed.
func (r *Recorder) Withhold(kind string, value any, reason string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.write(withheld(r.line(kind, value), reason))
}

func (r *Recorder) line(kind string, value any) Line {
	return Line{Version: FormatVersion, Seq: r.seq, AtMS: time.Since(r.start).Milliseconds(), Kind: kind, Type: typeTag(value)}
}

// withheld turns a line into the withheld line that stands for it: its type,
// and its kind with why, never its value.
func withheld(line Line, reason string) Line {
	line.Kind, line.Reason, line.Value = KindWithheld, line.Kind+": "+reason, nil
	return line
}

// write appends one line. A line that reaches it uses up its sequence number
// even if it never lands (its write failed or panicked), so the review sees
// the gap; a value whose scrub panicked never reaches it, and the withheld
// line that marks it takes its number.
func (r *Recorder) write(line Line) error {
	r.seq++
	data, err := marshalLine(line)
	if err == nil {
		_, err = r.out.Write(data)
	}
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
// to hand to the protocol library's interface. A line that does not decode
// fails the whole recording, named by its number and the stage that refused
// it, never by what it holds.
func ReadRecording(in io.Reader) ([]Entry, error) {
	var entries []Entry
	err := eachLine(in, func(n int, raw []byte) error {
		entry, err := readLine(raw)
		if err != nil {
			return fmt.Errorf("replay: line %d: %w", n, err)
		}
		entries = append(entries, entry)
		return nil
	})
	if err != nil {
		return nil, err
	}
	return entries, nil
}

// eachLine hands each line of a recording to fn, numbered from 1, until fn
// fails. A line is bounded by maxLine; raw is valid only during the call.
func eachLine(in io.Reader, fn func(n int, raw []byte) error) error {
	scanner := bufio.NewScanner(in)
	scanner.Buffer(make([]byte, 64<<10), maxLine)
	for n := 1; scanner.Scan(); n++ {
		if err := fn(n, scanner.Bytes()); err != nil {
			return err
		}
	}
	return scanner.Err()
}

// A line that does not decode is refused by the stage that refused it, never
// by what it holds: the decoders' own errors quote the line (a JSON
// character, a key, a type's name, a time's or a number's text), and a
// recording is read where its content must not travel.
var (
	errNotJSON  = errors.New("not one JSON value")
	errNotLine  = errors.New("not a line of the format")
	errVersion  = fmt.Errorf("not format version %d", FormatVersion)
	errUnlisted = errors.New("a type the format does not list")
)

// readLine decodes one line of a recording. Its errors quote nothing of it.
func readLine(raw []byte) (Entry, error) {
	var line Line
	data, err := parseJSON(raw)
	if err != nil {
		return Entry{}, errNotJSON
	}
	if err := json.Unmarshal(raw, &line); err != nil {
		return Entry{}, errNotLine
	}
	if line.Version != FormatVersion {
		return Entry{}, errVersion
	}
	if line.Kind == KindWithheld {
		return Entry{Line: line}, nil
	}
	t, ok := recordedTypes[line.Type]
	if !ok {
		return Entry{}, errUnlisted
	}
	value, err := decode(t, data.(map[string]any)["value"])
	if err != nil {
		return Entry{}, fmt.Errorf("a value that does not decode as the listed %s", t)
	}
	line.Value = nil
	return Entry{Line: line, Decoded: value.Interface()}, nil
}
