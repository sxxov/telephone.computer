package llm

import "slices"

// Checking one call's memories, ported from v1's memory/validate.ts: each memory is checked on its
// own, and an invalid one is dropped and its reason counted while the others stand. Every id the model writes must be
// a ref the call showed. A reply option's cited refs are checked the same way, against every ref its answer showed
// (admitCitedRefs).

// AdmitReason is why the checks dropped a memory. v1's no_primary_citation is gone: a call shows only the window's own
// messages, so every citation the call admits is primary.
type AdmitReason string

// The reasons, in the order the checks run.
const (
	// InvalidShape: the memory breaks the memory contract.
	InvalidShape AdmitReason = "invalid_shape"
	// CitationNotAdmitted: it cites a message the call did not show.
	CitationNotAdmitted AdmitReason = "citation_not_admitted"
	// AttributionNotAdmitted: its speaker sent none of its cited messages, or its speaker or subject was not listed.
	AttributionNotAdmitted AdmitReason = "attribution_not_admitted"
	// InvalidSupersession: it supersedes a memory the call did not give.
	InvalidSupersession AdmitReason = "invalid_supersession"
	// OverLimit: the call returned more valid memories than it was asked for.
	OverLimit AdmitReason = "over_limit"
)

// admitScope is the refs one call showed, which its memories are checked against.
type admitScope struct {
	// senders are the shown messages' senders, by ref.
	senders map[string]string
	// participants are the listed participants' refs; memories, the given prior memories'.
	participants, memories map[string]bool
	// maxMemories is how many memories the call may return.
	maxMemories int
}

func buildAdmitScope(input ExtractInput) admitScope {
	s := admitScope{senders: map[string]string{}, participants: map[string]bool{}, memories: map[string]bool{},
		maxMemories: input.MaxMemories}
	for _, m := range input.Messages {
		s.senders[m.ID] = m.Sender
	}
	for _, p := range input.Participants {
		s.participants[p.ID] = true
	}
	for _, m := range input.Memories {
		s.memories[m.ID] = true
	}
	return s
}

func admitMemories(answer []writtenAnswer, s admitScope) ExtractOutput {
	var out ExtractOutput
	for _, m := range answer {
		reason := findDropReason(m, s)
		if reason == "" && len(out.Memories) >= s.maxMemories {
			reason = OverLimit
		}
		if reason != "" {
			out.Dropped = append(out.Dropped, ExtractDrop{Memory: m.ExtractMemory, Reason: reason})
			continue
		}
		out.Memories = append(out.Memories, m.ExtractMemory)
	}
	return out
}

func findDropReason(m writtenAnswer, s admitScope) AdmitReason {
	if !meetsContract(m) {
		return InvalidShape
	}
	for _, ref := range m.SourceRefIDs {
		if _, ok := s.senders[ref]; !ok {
			return CitationNotAdmitted
		}
	}
	if !isAttributed(m.ExtractMemory, s) {
		return AttributionNotAdmitted
	}
	for _, ref := range m.SupersedesIDs {
		if !s.memories[ref] {
			return InvalidSupersession
		}
	}
	return ""
}

// isAttributed says the speaker is a listed participant who sent one of the memory's cited messages (what one
// participant reports another said is the reporter's statement), and the subject, if any, is listed too.
func isAttributed(m ExtractMemory, s admitScope) bool {
	sent := slices.ContainsFunc(m.SourceRefIDs, func(ref string) bool { return s.senders[ref] == m.SpeakerRef })
	return s.participants[m.SpeakerRef] && sent && (m.SubjectRef == "" || s.participants[m.SubjectRef])
}

// admitCitedRefs keeps, of refs in the answer's order, each one shown holds, once, up to ReplyOptionMemoriesMax.
func admitCitedRefs(refs []string, shown map[string]bool) []string {
	var out []string
	for _, ref := range refs {
		if len(out) < ReplyOptionMemoriesMax && shown[ref] && !slices.Contains(out, ref) {
			out = append(out, ref)
		}
	}
	return out
}
