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

// decodeMembers decodes a JSON object whose keys are exactly keys.
func decodeMembers(raw json.RawMessage, keys ...string) (map[string]json.RawMessage, bool) {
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

func decodeText(raw json.RawMessage, least, most int) (string, bool) {
	var out string
	if json.Unmarshal(raw, &out) != nil || strings.HasPrefix(string(raw), "null") {
		return "", false
	}
	n := utf8.RuneCountInString(out)
	return out, n >= least && n <= most
}

func decodeID(raw json.RawMessage) (string, bool) { return decodeText(raw, 1, IDLengthMax) }

func decodeNullableID(raw json.RawMessage) (string, bool) {
	if string(raw) == "null" {
		return "", true
	}
	return decodeID(raw)
}

func decodeIDs(raw json.RawMessage, least, most int) ([]string, bool) {
	var items []json.RawMessage
	if json.Unmarshal(raw, &items) != nil || items == nil || len(items) < least || len(items) > most {
		return nil, false
	}
	out := make([]string, len(items))
	for i, item := range items {
		var ok bool
		if out[i], ok = decodeID(item); !ok {
			return nil, false
		}
	}
	return out, true
}

func decodeMatching(raw json.RawMessage, re *regexp.Regexp) (string, bool) {
	out, ok := decodeText(raw, 0, 1<<20)
	return out, ok && re.MatchString(out)
}

// writtenAnswer is a memory as an answer wrote it, and the length of its JSON there, which the memory contract bounds.
type writtenAnswer struct {
	ExtractMemory
	bytes int
}

func parseExtractAnswer(answer []byte) ([]writtenAnswer, bool) {
	top, ok := decodeMembers(answer, "memories")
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
	m, ok := decodeMembers(raw, "content", "sourceRefIds", "speakerRef", "subjectRef", "supersedesIds", "calendar")
	if !ok {
		return ExtractMemory{}, false
	}
	var out ExtractMemory
	var each [5]bool
	out.Content, each[0] = decodeText(m["content"], 1, MemoryBytesMax)
	out.SourceRefIDs, each[1] = decodeIDs(m["sourceRefIds"], 1, MemorySourcesMax)
	out.SpeakerRef, each[2] = decodeID(m["speakerRef"])
	out.SubjectRef, each[3] = decodeNullableID(m["subjectRef"])
	out.SupersedesIDs, each[4] = decodeIDs(m["supersedesIds"], 0, MemorySupersessionsMax)
	if each != [5]bool{true, true, true, true, true} {
		return ExtractMemory{}, false
	}
	var entries []json.RawMessage
	if json.Unmarshal(m["calendar"], &entries) != nil || entries == nil || len(entries) > CalendarEntriesMax {
		return ExtractMemory{}, false
	}
	out.Calendar = make([]CalendarEntry, len(entries))
	for i, entry := range entries {
		if out.Calendar[i], ok = parseCalendarEntry(entry); !ok {
			return ExtractMemory{}, false
		}
	}
	return out, true
}

// Each kind of entry has exactly its own keys, as v1's schemas held it.
func parseCalendarEntry(raw json.RawMessage) (CalendarEntry, bool) {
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
		m, ok := decodeMembers(raw, "kind", "previousEntryId", "fromDate", "toDate")
		if !ok {
			return CalendarEntry{}, false
		}
		out.PreviousEntryID, each[0] = decodeNullableID(m["previousEntryId"])
		out.FromDate, each[1] = decodeMatching(m["fromDate"], dateRE)
		out.ToDate, each[2] = decodeMatching(m["toDate"], dateRE)
		each[3], each[4] = true, true
	case CalendarInstant, CalendarRange:
		m, ok := decodeMembers(raw, "kind", "previousEntryId", "fromAt", "toAt", "timeZone", "timeZoneSourceRefId")
		if !ok {
			return CalendarEntry{}, false
		}
		out.PreviousEntryID, each[0] = decodeNullableID(m["previousEntryId"])
		out.FromAt, each[1] = decodeMatching(m["fromAt"], instantRE)
		out.ToAt, each[2] = decodeMatching(m["toAt"], instantRE)
		out.TimeZone, each[3] = decodeMatching(m["timeZone"], timeZoneRE)
		each[3] = each[3] && out.TimeZone != "" && utf8.RuneCountInString(out.TimeZone) <= TimeZoneLengthMax
		out.TimeZoneSourceRefID, each[4] = decodeID(m["timeZoneSourceRefId"])
	case CalendarCancel:
		m, ok := decodeMembers(raw, "kind", "previousEntryId")
		if !ok {
			return CalendarEntry{}, false
		}
		out.PreviousEntryID, each[0] = decodeID(m["previousEntryId"])
		each[1], each[2], each[3], each[4] = true, true, true, true
	default:
		return CalendarEntry{}, false
	}
	return out, each == [5]bool{true, true, true, true, true}
}

func parseClassifyAnswer(answer []byte) ([]classifyEntry, bool) {
	top, ok := decodeMembers(answer, "targets")
	if !ok {
		return nil, false
	}
	var items []json.RawMessage
	if json.Unmarshal(top["targets"], &items) != nil || items == nil {
		return nil, false
	}
	out := make([]classifyEntry, len(items))
	for i, item := range items {
		m, ok := decodeMembers(item, "id", "replyable")
		if !ok {
			return nil, false
		}
		var replyable *bool
		target, ok := decodeText(m["id"], 0, 1<<20)
		if !ok || json.Unmarshal(m["replyable"], &replyable) != nil || replyable == nil {
			return nil, false
		}
		out[i] = classifyEntry{id: target, replyable: *replyable}
	}
	return out, true
}

func parseTextAnswer(answer []byte) (string, bool) {
	m, ok := decodeMembers(answer, "text")
	if !ok {
		return "", false
	}
	out, ok := decodeText(m["text"], 0, 1<<20)
	out = strings.TrimSpace(out)
	n := utf8.RuneCountInString(out)
	return out, ok && n > 0 && n <= answerTextMax
}

// answerTextMax bounds a text answer: longer text is malformed, not a reading of one image.
const answerTextMax = 4_000

// parseReplyOptionsAnswer keeps an answer's options in order, trimmed, and drops blank, oversized and repeated ones. It
// never pads: a repeat folded away leaves a shorter set, which still fills the group. An answer with none left is
// unusable.
func parseReplyOptionsAnswer(answer []byte) ([]ReplyOption, bool) {
	top, ok := decodeMembers(answer, "options")
	if !ok {
		return nil, false
	}
	var items []json.RawMessage
	if json.Unmarshal(top["options"], &items) != nil || items == nil || len(items) > ReplyOptionsMax {
		return nil, false
	}
	var out []ReplyOption
	seen := map[string]bool{}
	for _, item := range items {
		m, ok := decodeMembers(item, "text")
		if !ok {
			return nil, false
		}
		text, ok := decodeText(m["text"], 0, 1<<20)
		if !ok {
			return nil, false
		}
		text = strings.TrimSpace(text)
		folded := foldReplyOption(text)
		if text == "" || utf8.RuneCountInString(text) > ReplyOptionTextMax || seen[folded] {
			continue
		}
		seen[folded] = true
		out = append(out, ReplyOption{Text: text})
	}
	return out, len(out) > 0
}

// foldReplyOption is what two options that are the same reply share: their text with case and white space
// folded.
func foldReplyOption(text string) string {
	return strings.Join(strings.Fields(strings.ToLower(text)), " ")
}
