package sync

import (
	"encoding/json"
	"io"
	"regexp"
)

// logFieldNames are the only field names a log line keeps (target §9): ids,
// kinds, states, codes, counts and durations. A field under any other name is
// dropped, so a call site cannot add message content by naming a new field.
var logFieldNames = map[string]bool{
	"network": true, "chatKey": true, "jobId": true, "generation": true, "index": true,
	"kind": true, "state": true, "code": true, "status": true,
	"count": true, "edits": true, "deletes": true, "attempts": true, "durationMs": true,
}

// logValue is the shape a logged string may take: an id, kind or code. Text
// with spaces or punctuation, as message content has, is dropped.
var logValue = regexp.MustCompile(`^[A-Za-z0-9_.:-]{0,128}$`)

// keptValue reports whether a field's value is one a log line may carry:
// an integer, a boolean, or an id-shaped string.
func keptValue(value any) bool {
	switch typed := value.(type) {
	case int, int32, int64, bool:
		return true
	case string:
		return logValue.MatchString(typed)
	}
	return false
}

// JSONLog writes the service's boundary outcomes to out as JSON lines,
// keeping only allowlisted fields with scalar, id-shaped values.
func JSONLog(out io.Writer) Logger {
	return func(event string, fields Fields) {
		line := map[string]any{"event": event}
		for key, value := range fields {
			if logFieldNames[key] && keptValue(value) {
				line[key] = value
			}
		}
		encoded, err := json.Marshal(line)
		if err == nil {
			_, _ = out.Write(append(encoded, '\n'))
		}
	}
}
