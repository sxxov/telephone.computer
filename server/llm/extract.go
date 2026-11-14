package llm

import (
	"context"
	"time"

	"telephone.computer/shared/sensitive"
)

// extract_window (C98): one window's evidence and its prior memories in, 0..k memories out, each with its citations,
// speaker and subject, supersessions and calendar entries. Ported from v1's server/common/llm/extract-window.ts.

// The memory contract's bounds, which the schema asks of the model and parseExtract holds each answer to.
const (
	// IDLengthMax bounds every id and ref the model writes.
	IDLengthMax = 256
	// MemoryBytesMax bounds a memory's content, in UTF-8 bytes.
	MemoryBytesMax = 8 << 10
	// MemorySourcesMax bounds a memory's citations.
	MemorySourcesMax = 100
	// MemorySupersessionsMax bounds the prior memories one memory replaces.
	MemorySupersessionsMax = 100
	// CalendarEntriesMax bounds a memory's calendar entries.
	CalendarEntriesMax = 32
	// MemoriesMax bounds one call's memories: a window's commit holds at most this many.
	MemoriesMax = 128
	// TimeZoneLengthMax bounds a calendar entry's zone.
	TimeZoneLengthMax = 100
)

const (
	// InstantLayout is the canonical UTC instant with milliseconds that a call's send times and calendar entries are
	// written in, as instantPattern matches it.
	InstantLayout = "2006-01-02T15:04:05.000Z"
	// InstantUnit is InstantLayout's precision: an instant it writes is a whole number of them.
	InstantUnit = time.Millisecond
)

// The patterns the schema gives the model for calendar values; the memory contract checks the dates and zones
// properly.
const (
	datePattern    = "^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$"
	instantPattern = `^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]\.[0-9]{3}Z$`
	// TimeZonePattern is UTC, a signed offset or an IANA name.
	TimeZonePattern = `^(?:UTC|\+(?:(?:0[0-9]|1[0-3]):[0-5][0-9]|14:00)|-(?:(?:0[1-9]|1[0-3]):[0-5][0-9]|00:(?:0[1-9]|[1-5][0-9])|14:00)|[A-Za-z0-9._+-]+(?:/[A-Za-z0-9._+-]+)+)$`
)

// ExtractInput is one extract_window call's input. Messages, participants and prior memories are named by short refs
// (s1, p1, m1, c1), which ingest resolves; the model answers in them, and every ref it writes is checked against them.
type ExtractInput struct {
	// MaxMemories is the most memories the call may return.
	MaxMemories  int
	Participants []Participant
	Messages     []Message
	// Memories are the chat's prior memories, most relevant first.
	Memories []PriorMemory
	// Remember is the ref of the message the user asked to remember, or "".
	Remember string
}

// Participant is a sender as a call lists it.
type Participant struct {
	ID string
	// Name is the display name the device knows, or empty: content, since a participant names themselves.
	Name sensitive.Text
	// Self says the participant is the chat's owner.
	Self bool
}

// Message is a window message as a call shows it.
type Message struct {
	ID string
	// SentAt is a canonical UTC instant with milliseconds.
	SentAt string
	Sender string
	Text   sensitive.Text
	// ReplyTo is the ref of an earlier message of the call this one quotes, or "".
	ReplyTo string
	// Truncated says Text was cut to the request's bound.
	Truncated bool
}

// PriorMemory is a prior memory as a call shows it: quoted, attributed data (ingest renders it), with its current
// calendar entries.
type PriorMemory struct {
	ID       string
	Memory   string
	Calendar []CalendarHead
}

// CalendarHead is a prior memory's current calendar entry: a date range, or a timed one with its zone.
type CalendarHead struct {
	ID                     string
	Kind                   CalendarKind
	FromDate, ToDate       string
	FromAt, ToAt, TimeZone string
}

// CalendarKind is what a calendar entry states.
type CalendarKind string

// The calendar kinds, as the schema names them.
const (
	// CalendarDate is a range of whole days, end exclusive.
	CalendarDate CalendarKind = "date"
	// CalendarInstant is one moment in a zone.
	CalendarInstant CalendarKind = "instant"
	// CalendarRange is a timed range in a zone, end exclusive.
	CalendarRange CalendarKind = "range"
	// CalendarCancel cancels the entry it replaces.
	CalendarCancel CalendarKind = "cancel"
)

// ExtractOutput is what an answer yields: the memories that passed every check, and those dropped with their reasons,
// each in the answer's order.
type ExtractOutput struct {
	Memories []Extracted
	Dropped  []Dropped
}

// Dropped is a memory the checks dropped, and why.
type Dropped struct {
	Memory Extracted
	Reason Reason
}

// Extracted is one memory as the model wrote it. Its content is the model's text: derived from the window, and kept.
type Extracted struct {
	Content      string
	SourceRefIDs []string
	SpeakerRef   string
	// SubjectRef is "" when the memory is about no listed participant.
	SubjectRef    string
	SupersedesIDs []string
	Calendar      []CalendarEntry
}

// CalendarEntry is one calendar entry a memory states: kind date (FromDate, ToDate), instant or range (FromAt, ToAt,
// TimeZone, TimeZoneSourceRefID), or cancel. PreviousEntryID is the prior entry it replaces, or "".
type CalendarEntry struct {
	Kind                CalendarKind
	PreviousEntryID     string
	FromDate, ToDate    string
	FromAt, ToAt        string
	TimeZone            string
	TimeZoneSourceRefID string
}

// Extract asks extract_window for one window's memories, and checks each against the memory contract and the refs
// input shows: one that fails is dropped with its reason, and the others stand.
func (g *Gateway) Extract(ctx context.Context, call Call, input ExtractInput) (ExtractOutput, error) {
	user, err := wireExtract(input)
	if err != nil {
		return ExtractOutput{}, err
	}
	var answer []written
	err = g.structured(ctx, call, ExtractWindow, user, func(raw []byte) bool {
		var ok bool
		answer, ok = parseExtract(raw)
		return ok
	})
	if err != nil {
		return ExtractOutput{}, err
	}
	return admit(answer, scopeOf(input)), nil
}
