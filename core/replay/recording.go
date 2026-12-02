package replay

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
)

// RecordingVersion is the recording format's version, on every line.
const RecordingVersion = 1

// RecordingLine is one recorded observation. A recording is these lines, one JSON
// object per line, in the order they were observed.
type RecordingLine struct {
	Version int    `json:"v"`
	Seq     int    `json:"seq"`
	AtMS    int64  `json:"at_ms"` // since the recording started
	Kind    string `json:"kind"`
	Type    string `json:"type"` // the Go type, for example "*events.Message"
	Reason  string `json:"reason,omitempty"`
	Value   any    `json:"value,omitempty"`
}

func marshalRecordingLine(line RecordingLine) ([]byte, error) {
	var out bytes.Buffer
	encoder := json.NewEncoder(&out)
	encoder.SetEscapeHTML(false)
	err := encoder.Encode(line)
	return out.Bytes(), err
}

// RecordingEntry is one line read back, with its value decoded into the type it was
// recorded as (nil for a withheld line).
type RecordingEntry struct {
	RecordingLine
	Decoded any
}

// ReadRecording reads a recording back into typed values, ready for a player
// to hand to the protocol library's interface. A line that does not decode
// fails the whole recording, named by its number and the stage that refused
// it, never by what it holds.
func ReadRecording(in io.Reader) ([]RecordingEntry, error) {
	var entries []RecordingEntry
	err := visitRecordingLines(in, func(n int, raw []byte) error {
		entry, err := readRecordingLine(raw)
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

// visitRecordingLines hands each line of a recording to fn, numbered from 1, until fn
// fails. A line is bounded by maxRecordingLine; raw is valid only during the call.
func visitRecordingLines(in io.Reader, fn func(n int, raw []byte) error) error {
	scanner := bufio.NewScanner(in)
	scanner.Buffer(make([]byte, 64<<10), maxRecordingLine)
	for n := 1; scanner.Scan(); n++ {
		if err := fn(n, scanner.Bytes()); err != nil {
			return err
		}
	}
	return scanner.Err()
}

// readRecordingLine decodes one line of a recording. Its errors quote nothing of it.
func readRecordingLine(raw []byte) (RecordingEntry, error) {
	var line RecordingLine
	data, err := decodeJSON(raw)
	if err != nil {
		return RecordingEntry{}, errNotJSON
	}
	if err := json.Unmarshal(raw, &line); err != nil {
		return RecordingEntry{}, errNotLine
	}
	if line.Version != RecordingVersion {
		return RecordingEntry{}, errVersion
	}
	if line.Kind == KindWithheld {
		return RecordingEntry{RecordingLine: line}, nil
	}
	t, ok := recordedTypes[line.Type]
	if !ok {
		return RecordingEntry{}, errUnlisted
	}
	value, err := decode(t, data.(map[string]any)["value"])
	if err != nil {
		return RecordingEntry{}, fmt.Errorf("a value that does not decode as the listed %s", t)
	}
	line.Value = nil
	return RecordingEntry{RecordingLine: line, Decoded: value.Interface()}, nil
}

// maxRecordingLine bounds one line when a recording is read back: a history chunk of
// a large account runs to a few megabytes.
const maxRecordingLine = 256 << 20
