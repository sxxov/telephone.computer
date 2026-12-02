package replay

import (
	"io"
	"reflect"
	"sync"
	"time"
)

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
	buildLine := r.buildLine(kind, value)
	if _, listed := recordedTypes[buildLine.Type]; !listed {
		buildLine = withholdLine(buildLine, "unlisted type")
	} else if encoded, err := encode(reflect.ValueOf(r.scrub.Scrub(value))); err != nil {
		buildLine = withholdLine(buildLine, "encode")
	} else {
		buildLine.Value = encoded
	}
	return r.write(buildLine)
}

// Withhold appends a withheld line for an observation that was not recorded
// (the tap's call panicked): its type and the reason, never its content. The
// review lists it and Approve refuses the recording, so a recording with a
// hole is never committed.
func (r *Recorder) Withhold(kind string, value any, reason string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.write(withholdLine(r.buildLine(kind, value), reason))
}

func (r *Recorder) buildLine(kind string, value any) RecordingLine {
	return RecordingLine{Version: RecordingVersion, Seq: r.seq, AtMS: time.Since(r.start).Milliseconds(), Kind: kind, Type: formatTypeTag(value)}
}

// withholdLine turns a line into the withheld line that stands for it: its type,
// and its kind with why, never its value.
func withholdLine(line RecordingLine, reason string) RecordingLine {
	line.Kind, line.Reason, line.Value = KindWithheld, line.Kind+": "+reason, nil
	return line
}

// write appends one line. A line that reaches it uses up its sequence number
// even if it never lands (its write failed or panicked), so the review sees
// the gap; a value whose scrub panicked never reaches it, and the withheld
// line that marks it takes its number.
func (r *Recorder) write(line RecordingLine) error {
	r.seq++
	data, err := marshalRecordingLine(line)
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
