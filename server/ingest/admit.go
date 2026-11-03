package ingest

import (
	"slices"
	"time"

	"telephone.computer/server/llm"
)

// Validating one call's memories, ported from v1's memory/validate.ts and calendar.ts: each memory is checked on its
// own, and an invalid one is dropped and its reason counted while the others stand. Every id the model writes must be
// a ref the call showed.

// Reason is why validation dropped a memory. v1's no_primary_citation is gone: a call shows only the window's own
// messages, so every citation the call admits is primary.
type Reason string

// The reasons, in the order the checks run.
const (
	// InvalidShape: the memory breaks the memory contract (MeetsContract).
	InvalidShape Reason = "invalid_shape"
	// CitationNotAdmitted: it cites a message the call did not show.
	CitationNotAdmitted Reason = "citation_not_admitted"
	// AttributionNotAdmitted: its speaker sent none of its cited messages, or its speaker or subject was not listed.
	AttributionNotAdmitted Reason = "attribution_not_admitted"
	// InvalidSupersession: it supersedes a memory the call did not give.
	InvalidSupersession Reason = "invalid_supersession"
	// CalendarNotAdmitted: a timed entry does not cite its zone's source, or an entry replaces one that is no current
	// entry of a memory it supersedes, or that another memory of the window already replaced.
	CalendarNotAdmitted Reason = "calendar_not_admitted"
	// OverLimit: the call returned more valid memories than it was asked for.
	OverLimit Reason = "over_limit"
)

// Scope is what one call's memories are checked against, by the refs the call showed.
type Scope struct {
	// Messages are the shown messages' send times and senders, by ref.
	Messages map[string]Evidence
	// Participants are the listed participants' refs.
	Participants map[string]bool
	// Memories are the given prior memories' refs.
	Memories map[string]bool
	// Heads are the current entries of the given prior memories: entry ref to its memory's ref.
	Heads map[string]string
	// MaxMemories is how many memories the call may return.
	MaxMemories int
}

// Evidence is a shown message as validation reads it.
type Evidence struct {
	SentAt time.Time
	Sender string
}

// ScopeOf is the scope of a call made with input.
func ScopeOf(input llm.ExtractInput) Scope {
	s := Scope{Messages: map[string]Evidence{}, Participants: map[string]bool{}, Memories: map[string]bool{},
		Heads: map[string]string{}, MaxMemories: input.MaxMemories}
	for _, m := range input.Messages {
		at, err := time.Parse(instant, m.SentAt)
		if err != nil { // never shown: a call's send times are canonical
			continue
		}
		s.Messages[m.ID] = Evidence{SentAt: at, Sender: m.Sender}
	}
	for _, p := range input.Participants {
		s.Participants[p.ID] = true
	}
	for _, m := range input.Memories {
		s.Memories[m.ID] = true
		for _, head := range m.Calendar {
			s.Heads[head.ID] = m.ID
		}
	}
	return s
}

// Admitted is a memory that passed every check, with the span of its cited messages' send times, end exclusive.
type Admitted struct {
	llm.Extracted
	SourceStart, SourceEnd time.Time
}

// Admit checks one call's memories in order against scope. claimed holds the prior calendar entries that earlier
// memories of the window replaced; admitted memories add theirs. Valid memories past scope.MaxMemories are dropped as
// OverLimit.
func Admit(memories []llm.Extracted, scope Scope, claimed map[string]bool) ([]Admitted, map[Reason]int) {
	var admitted []Admitted
	rejected := map[Reason]int{}
	for _, m := range memories {
		a, reason := check(m, scope, claimed)
		switch {
		case reason != "":
			rejected[reason]++
		case len(admitted) >= scope.MaxMemories:
			rejected[OverLimit]++
		default:
			for _, entry := range m.Calendar {
				if entry.PreviousEntryID != "" {
					claimed[entry.PreviousEntryID] = true
				}
			}
			admitted = append(admitted, a)
		}
	}
	return admitted, rejected
}

func check(m llm.Extracted, scope Scope, claimed map[string]bool) (Admitted, Reason) {
	if !MeetsContract(m) {
		return Admitted{}, InvalidShape
	}
	a := Admitted{Extracted: m}
	for i, ref := range m.SourceRefIDs {
		evidence, ok := scope.Messages[ref]
		if !ok {
			return Admitted{}, CitationNotAdmitted
		}
		if i == 0 || evidence.SentAt.Before(a.SourceStart) {
			a.SourceStart = evidence.SentAt
		}
		if end := evidence.SentAt.Add(time.Millisecond); i == 0 || end.After(a.SourceEnd) {
			a.SourceEnd = end
		}
	}
	if !attributed(m, scope) {
		return Admitted{}, AttributionNotAdmitted
	}
	for _, ref := range m.SupersedesIDs {
		if !scope.Memories[ref] {
			return Admitted{}, InvalidSupersession
		}
	}
	if !calendarAdmitted(m, scope, claimed) {
		return Admitted{}, CalendarNotAdmitted
	}
	return a, ""
}

// attributed says the speaker is a listed participant who sent one of the memory's cited messages (what one
// participant reports another said is the reporter's statement), and the subject, if any, is listed too.
func attributed(m llm.Extracted, scope Scope) bool {
	sent := slices.ContainsFunc(m.SourceRefIDs, func(ref string) bool { return scope.Messages[ref].Sender == m.SpeakerRef })
	return scope.Participants[m.SpeakerRef] && sent && (m.SubjectRef == "" || scope.Participants[m.SubjectRef])
}

// calendarAdmitted says each timed entry cites its zone's source among the memory's citations (C87), and each
// predecessor is a current entry of a prior memory this one supersedes, not already replaced: an entry has at most
// one successor.
func calendarAdmitted(m llm.Extracted, scope Scope, claimed map[string]bool) bool {
	for _, entry := range m.Calendar {
		if (entry.Kind == "instant" || entry.Kind == "range") && !slices.Contains(m.SourceRefIDs, entry.TimeZoneSourceRefID) {
			return false
		}
		if entry.PreviousEntryID == "" {
			continue
		}
		owner, ok := scope.Heads[entry.PreviousEntryID]
		if !ok || !slices.Contains(m.SupersedesIDs, owner) || claimed[entry.PreviousEntryID] {
			return false
		}
	}
	return true
}
