package llm

import (
	"encoding/json"
	"strings"
	"unicode/utf8"

	"telephone.computer/shared/sensitive"
)

// Decoding a model's answer, at the boundary: an answer that breaks its schema is unusable and is asked for again,
// and one that keeps it is typed from here on, and what the model wrote decodes straight into a sensitive.Text, so no
// string of it leaves this file. Ported from v1's arktype schemas, which reject unknown keys.

// decodeAnswerMembers decodes an object of an answer, or of a function call's arguments in it, whose keys are exactly
// keys.
func decodeAnswerMembers(raw json.RawMessage, keys ...string) (map[string]json.RawMessage, bool) {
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

func decodeAnswerText(raw json.RawMessage, least, most int) (string, bool) {
	var out string
	if json.Unmarshal(raw, &out) != nil || strings.HasPrefix(string(raw), "null") {
		return "", false
	}
	n := utf8.RuneCountInString(out)
	return out, n >= least && n <= most
}

func decodeID(raw json.RawMessage) (string, bool) { return decodeAnswerText(raw, 1, RefLengthMax) }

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

// writtenAnswer is a memory as an answer wrote it, and the length of its JSON there, which the memory contract bounds.
type writtenAnswer struct {
	ExtractMemory
	bytes int
}

func parseExtractAnswer(answer []byte) ([]writtenAnswer, bool) {
	top, ok := decodeAnswerMembers(answer, "memories")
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
	m, ok := decodeAnswerMembers(raw, "content", "sourceRefIds", "speakerRef", "subjectRef", "supersedesIds")
	if !ok {
		return ExtractMemory{}, false
	}
	var out ExtractMemory
	var each [5]bool
	var content string
	content, each[0] = decodeAnswerText(m["content"], 1, MemoryBytesMax)
	out.Content = sensitive.NewText(content)
	out.SourceRefIDs, each[1] = decodeIDs(m["sourceRefIds"], 1, MemorySourcesMax)
	out.SpeakerRef, each[2] = decodeID(m["speakerRef"])
	out.SubjectRef, each[3] = decodeNullableID(m["subjectRef"])
	out.SupersedesIDs, each[4] = decodeIDs(m["supersedesIds"], 0, MemorySupersessionsMax)
	return out, each == [5]bool{true, true, true, true, true}
}

func parseClassifyAnswer(answer []byte) ([]classifyEntry, bool) {
	top, ok := decodeAnswerMembers(answer, "targets")
	if !ok {
		return nil, false
	}
	var items []json.RawMessage
	if json.Unmarshal(top["targets"], &items) != nil || items == nil {
		return nil, false
	}
	out := make([]classifyEntry, len(items))
	for i, item := range items {
		m, ok := decodeAnswerMembers(item, "id", "replyable")
		if !ok {
			return nil, false
		}
		var replyable *bool
		target, ok := decodeAnswerText(m["id"], 0, 1<<20)
		if !ok || json.Unmarshal(m["replyable"], &replyable) != nil || replyable == nil {
			return nil, false
		}
		out[i] = classifyEntry{id: target, replyable: *replyable}
	}
	return out, true
}

func parseTextAnswer(answer []byte) (string, bool) {
	m, ok := decodeAnswerMembers(answer, "text")
	if !ok {
		return "", false
	}
	out, ok := decodeAnswerText(m["text"], 0, 1<<20)
	out = strings.TrimSpace(out)
	n := utf8.RuneCountInString(out)
	return out, ok && n > 0 && n <= answerTextMax
}

// answerTextMax bounds a text answer: longer text is malformed, not a reading of one image.
const answerTextMax = 4_000

// parseReplyOptionsAnswer keeps an answer's options in order, trimmed, and drops blank, oversized and repeated ones. It
// never pads: a repeat folded away leaves a shorter set, which still fills the group. An answer with none left is
// unusable. Each option's cited refs are admitted against shown (admitCitedRefs): a list past ReplyOptionMemoriesMax
// loses its tail, never the option, and one past replyOptionCitedDecodeMax makes the answer unusable.
func parseReplyOptionsAnswer(answer []byte, shown map[string]bool) ([]ReplyOption, bool) {
	top, ok := decodeAnswerMembers(answer, "options")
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
		m, ok := decodeAnswerMembers(item, "text", "memories")
		if !ok {
			return nil, false
		}
		text, ok := decodeAnswerText(m["text"], 0, replyOptionTextDecodeMax)
		if !ok {
			return nil, false
		}
		refs, ok := decodeIDs(m["memories"], 0, replyOptionCitedDecodeMax)
		if !ok {
			return nil, false
		}
		text = strings.TrimSpace(text)
		folded := foldReplyOption(text)
		if text == "" || utf8.RuneCountInString(text) > ReplyOptionTextMax || seen[folded] {
			continue
		}
		seen[folded] = true
		out = append(out, ReplyOption{Text: sensitive.NewText(text), Memories: admitCitedRefs(refs, shown)})
	}
	return out, len(out) > 0
}

// parseJudgeAnswer holds an answer to suggestion_scores_v1: one to ReplyOptionsMax integer scores and a distinctness,
// each in range.
func parseJudgeAnswer(answer []byte) (JudgeScores, bool) {
	top, ok := decodeAnswerMembers(answer, "scores", "distinctness")
	if !ok {
		return JudgeScores{}, false
	}
	var items []json.RawMessage
	var distinctness int
	if json.Unmarshal(top["scores"], &items) != nil || json.Unmarshal(top["distinctness"], &distinctness) != nil ||
		len(items) == 0 || len(items) > ReplyOptionsMax || !isJudgeScore(distinctness) {
		return JudgeScores{}, false
	}
	out := JudgeScores{Distinctness: distinctness}
	for _, item := range items {
		var score int
		if json.Unmarshal(item, &score) != nil || !isJudgeScore(score) {
			return JudgeScores{}, false
		}
		out.Options = append(out.Options, score)
	}
	return out, true
}

func isJudgeScore(s int) bool { return s >= JudgeScoreMin && s <= JudgeScoreMax }
