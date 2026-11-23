package llm

import (
	"encoding/json"
	"regexp"
	"strings"
	"unicode/utf8"
)

// Decoding a model's answer, at the boundary: an answer that breaks its schema is unusable and is asked for again,
// and one that keeps it is typed from here on. Ported from v1's arktype schemas, which reject unknown keys.

var (
	dateRE     = regexp.MustCompile(datePattern)
	instantRE  = regexp.MustCompile(instantPattern)
	timeZoneRE = regexp.MustCompile(TimeZonePattern)
)

// members decodes a JSON object whose keys are exactly keys.
func members(raw json.RawMessage, keys ...string) (map[string]json.RawMessage, bool) {
	var out map[string]json.RawMessage
	if json.Unmarshal(raw, &out) != nil || out == nil || len(out) != len(keys) {
		return nil, false
	}
	for _, key := range keys {
		if _, ok := out[key]; !ok {
			return nil, false
		}
	}
	return out, true
}

// text decodes a JSON string of at most most characters, more than least.
func text(raw json.RawMessage, least, most int) (string, bool) {
	var out string
	if json.Unmarshal(raw, &out) != nil || strings.HasPrefix(string(raw), "null") {
		return "", false
	}
	n := utf8.RuneCountInString(out)
	return out, n >= least && n <= most
}

// id decodes an id: a string of 1 to IDLengthMax characters.
func id(raw json.RawMessage) (string, bool) { return text(raw, 1, IDLengthMax) }

// nullableID decodes an id or null, which is "".
func nullableID(raw json.RawMessage) (string, bool) {
	if string(raw) == "null" {
		return "", true
	}
	return id(raw)
}

// ids decodes an array of least to most ids.
func ids(raw json.RawMessage, least, most int) ([]string, bool) {
	var items []json.RawMessage
	if json.Unmarshal(raw, &items) != nil || items == nil || len(items) < least || len(items) > most {
		return nil, false
	}
	out := make([]string, len(items))
	for i, item := range items {
		var ok bool
		if out[i], ok = id(item); !ok {
			return nil, false
		}
	}
	return out, true
}

// matching decodes a string that re matches.
func matching(raw json.RawMessage, re *regexp.Regexp) (string, bool) {
	out, ok := text(raw, 0, 1<<20)
	return out, ok && re.MatchString(out)
}

// writtenAnswer is a memory as an answer wrote it, and the length of its JSON there, which the memory contract bounds.
type writtenAnswer struct {
	ExtractMemory
	bytes int
}

// parseExtractAnswer decodes extract_window's answer: its memories, in its order.
func parseExtractAnswer(answer []byte) ([]writtenAnswer, bool) {
	top, ok := members(answer, "memories")
	if !ok {
		return nil, false
	}
	var items []json.RawMessage
	if json.Unmarshal(top["memories"], &items) != nil || items == nil || len(items) > MemoriesMax {
		return nil, false
	}
	out := make([]writtenAnswer, len(items))
	for i, item := range items {
		if out[i].ExtractMemory, ok = parseMemory(item); !ok {
			return nil, false
		}
		out[i].bytes = len(item)
	}
	return out, true
}

func parseMemory(raw json.RawMessage) (ExtractMemory, bool) {
	m, ok := members(raw, "content", "sourceRefIds", "speakerRef", "subjectRef", "supersedesIds", "calendar")
	if !ok {
		return ExtractMemory{}, false
	}
	var out ExtractMemory
	var each [5]bool
	out.Content, each[0] = text(m["content"], 1, MemoryBytesMax)
	out.SourceRefIDs, each[1] = ids(m["sourceRefIds"], 1, MemorySourcesMax)
	out.SpeakerRef, each[2] = id(m["speakerRef"])
	out.SubjectRef, each[3] = nullableID(m["subjectRef"])
	out.SupersedesIDs, each[4] = ids(m["supersedesIds"], 0, MemorySupersessionsMax)
	if each != [5]bool{true, true, true, true, true} {
		return ExtractMemory{}, false
	}
	var entries []json.RawMessage
	if json.Unmarshal(m["calendar"], &entries) != nil || entries == nil || len(entries) > CalendarEntriesMax {
		return ExtractMemory{}, false
	}
	out.Calendar = make([]CalendarEntry, len(entries))
	for i, entry := range entries {
		if out.Calendar[i], ok = parseEntry(entry); !ok {
			return ExtractMemory{}, false
		}
	}
	return out, true
}

// parseEntry decodes one calendar entry by its kind, each kind with exactly its own keys.
func parseEntry(raw json.RawMessage) (CalendarEntry, bool) {
	var head struct {
		Kind CalendarKind `json:"kind"`
	}
	if json.Unmarshal(raw, &head) != nil {
		return CalendarEntry{}, false
	}
	out := CalendarEntry{Kind: head.Kind}
	var each [5]bool
	switch head.Kind {
	case CalendarDate:
		m, ok := members(raw, "kind", "previousEntryId", "fromDate", "toDate")
		if !ok {
			return CalendarEntry{}, false
		}
		out.PreviousEntryID, each[0] = nullableID(m["previousEntryId"])
		out.FromDate, each[1] = matching(m["fromDate"], dateRE)
		out.ToDate, each[2] = matching(m["toDate"], dateRE)
		each[3], each[4] = true, true
	case CalendarInstant, CalendarRange:
		m, ok := members(raw, "kind", "previousEntryId", "fromAt", "toAt", "timeZone", "timeZoneSourceRefId")
		if !ok {
			return CalendarEntry{}, false
		}
		out.PreviousEntryID, each[0] = nullableID(m["previousEntryId"])
		out.FromAt, each[1] = matching(m["fromAt"], instantRE)
		out.ToAt, each[2] = matching(m["toAt"], instantRE)
		out.TimeZone, each[3] = matching(m["timeZone"], timeZoneRE)
		each[3] = each[3] && out.TimeZone != "" && utf8.RuneCountInString(out.TimeZone) <= TimeZoneLengthMax
		out.TimeZoneSourceRefID, each[4] = id(m["timeZoneSourceRefId"])
	case CalendarCancel:
		m, ok := members(raw, "kind", "previousEntryId")
		if !ok {
			return CalendarEntry{}, false
		}
		out.PreviousEntryID, each[0] = id(m["previousEntryId"])
		each[1], each[2], each[3], each[4] = true, true, true, true
	default:
		return CalendarEntry{}, false
	}
	return out, each == [5]bool{true, true, true, true, true}
}

// parseClassifyAnswer decodes classify_replyability's answer: one answer per entry, in its order.
func parseClassifyAnswer(answer []byte) ([]classifyEntry, bool) {
	top, ok := members(answer, "targets")
	if !ok {
		return nil, false
	}
	var items []json.RawMessage
	if json.Unmarshal(top["targets"], &items) != nil || items == nil {
		return nil, false
	}
	out := make([]classifyEntry, len(items))
	for i, item := range items {
		m, ok := members(item, "id", "replyable")
		if !ok {
			return nil, false
		}
		var replyable *bool
		target, ok := text(m["id"], 0, 1<<20)
		if !ok || json.Unmarshal(m["replyable"], &replyable) != nil || replyable == nil {
			return nil, false
		}
		out[i] = classifyEntry{id: target, replyable: *replyable}
	}
	return out, true
}

// parseTextAnswer decodes a text answer: trimmed, not empty, and at most textLengthMax characters.
func parseTextAnswer(answer []byte) (string, bool) {
	m, ok := members(answer, "text")
	if !ok {
		return "", false
	}
	out, ok := text(m["text"], 0, 1<<20)
	out = strings.TrimSpace(out)
	n := utf8.RuneCountInString(out)
	return out, ok && n > 0 && n <= answerTextMax
}

// answerTextMax bounds a text answer: longer text is malformed, not a reading of one image.
const answerTextMax = 4_000
