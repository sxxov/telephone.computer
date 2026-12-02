package llm

import "slices"

// Checking one call's memories, ported from v1's memory/validate.ts and calendar.ts: each memory is checked on its
// own, and an invalid one is dropped and its reason counted while the others stand. Every id the model writes must be
// a ref the call showed.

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
	// CalendarNotAdmitted: an entry replaces one that is no current entry of a memory it supersedes, or that another
	// memory of the window already replaced.
	CalendarNotAdmitted AdmitReason = "calendar_not_admitted"
	// OverLimit: the call returned more valid memories than it was asked for.
	OverLimit AdmitReason = "over_limit"
)

// scope is what one call's memories are checked against, by the refs the call showed.
type scope struct {
	// senders are the shown messages' senders, by ref.
	senders map[string]string
	// participants are the listed participants' refs; memories, the given prior memories'.
	participants, memories map[string]bool
	// heads are the current entries of the given prior memories: entry ref to its memory's ref.
	heads map[string]string
	// maxMemories is how many memories the call may return.
	maxMemories int
}

// findAdmitScope is the scope of a call made with input.
func findAdmitScope(input ExtractInput) scope {
	s := scope{senders: map[string]string{}, participants: map[string]bool{}, memories: map[string]bool{},
		heads: map[string]string{}, maxMemories: input.MaxMemories}
	for _, m := range input.Messages {
		s.senders[m.ID] = m.Sender
	}
	for _, p := range input.Participants {
		s.participants[p.ID] = true
	}
	for _, m := range input.Memories {
		s.memories[m.ID] = true
		for _, head := range m.Calendar {
			s.heads[head.ID] = m.ID
		}
	}
	return s
}

// admit checks one answer's memories in order against s. An entry replaces at most one prior entry, so each memory
// admitted claims the entries it replaces. Valid memories past s.maxMemories are dropped as OverLimit.
func admit(answer []writtenAnswer, s scope) ExtractOutput {
	var out ExtractOutput
	claimed := map[string]bool{}
	for _, m := range answer {
		reason := check(m, s, claimed)
		if reason == "" && len(out.Memories) >= s.maxMemories {
			reason = OverLimit
		}
		if reason != "" {
			out.Dropped = append(out.Dropped, ExtractDrop{Memory: m.ExtractMemory, Reason: reason})
			continue
		}
		for _, entry := range m.Calendar {
			if entry.PreviousEntryID != "" {
				claimed[entry.PreviousEntryID] = true
			}
		}
		out.Memories = append(out.Memories, m.ExtractMemory)
	}
	return out
}

// check is why m is dropped, or "".
func check(m writtenAnswer, s scope, claimed map[string]bool) AdmitReason {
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
	if !isCalendarAdmitted(m.ExtractMemory, s, claimed) {
		return CalendarNotAdmitted
	}
	return ""
}

// isAttributed says the speaker is a listed participant who sent one of the memory's cited messages (what one
// participant reports another said is the reporter's statement), and the subject, if any, is listed too.
func isAttributed(m ExtractMemory, s scope) bool {
	sent := slices.ContainsFunc(m.SourceRefIDs, func(ref string) bool { return s.senders[ref] == m.SpeakerRef })
	return s.participants[m.SpeakerRef] && sent && (m.SubjectRef == "" || s.participants[m.SubjectRef])
}

// isCalendarAdmitted says each predecessor is a current entry of a prior memory this one supersedes, not already
// replaced: an entry has at most one successor. That a timed entry cites its zone's source is the contract's (C87).
func isCalendarAdmitted(m ExtractMemory, s scope, claimed map[string]bool) bool {
	for _, entry := range m.Calendar {
		if entry.PreviousEntryID == "" {
			continue
		}
		owner, ok := s.heads[entry.PreviousEntryID]
		if !ok || !slices.Contains(m.SupersedesIDs, owner) || claimed[entry.PreviousEntryID] {
			return false
		}
	}
	return true
}
