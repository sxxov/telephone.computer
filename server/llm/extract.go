package llm

import (
	"context"

	"telephone.computer/shared/sensitive"
)

// extract_window (C98): one window's evidence and its prior memories in, 0..k memories out, each with its citations,
// speaker and subject, and supersessions. Ported from v1's server/common/llm/extract-window.ts, less its calendar
// entries: nothing stores one (D15), so a memory's dates live in its text.

// ExtractInput is one extract_window call's input. Messages, participants and prior memories are named by short refs
// (s1, p1, m1), which ingest resolves; the model answers in them, and every ref it writes is checked against them.
type ExtractInput struct {
	// MaxMemories is the most memories the call may return.
	MaxMemories  int
	Participants []ExtractParticipant
	Messages     []ExtractMessage
	// Memories are the chat's prior memories, most relevant first.
	Memories []ExtractPriorMemory
	// Remember is the ref of the message the user asked to remember, or "".
	Remember string
}

// ExtractParticipant is a sender as a call lists it.
type ExtractParticipant struct {
	ID string
	// Name is the display name the device knows, or empty: content, since a participant names themselves.
	Name sensitive.Text
	// Self says the participant is the chat's owner.
	Self bool
}

// ExtractMessage is a window message as a call shows it.
type ExtractMessage struct {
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

// ExtractPriorMemory is a prior memory as a call shows it: quoted, attributed data (ingest renders it).
type ExtractPriorMemory struct {
	ID     string
	Memory sensitive.Text
}

// ExtractOutput is what an answer yields: the memories that passed every check, and those dropped with their reasons,
// each in the answer's order.
type ExtractOutput struct {
	Memories []ExtractMemory
	Dropped  []ExtractDrop
}

// ExtractDrop is a memory the checks dropped, and why.
type ExtractDrop struct {
	Memory ExtractMemory
	Reason AdmitReason
}

// ExtractMemory is one memory as the model wrote it. Its content is the model's text: derived from the window, and
// kept, so it stays sensitive up to the row that keeps it (ingest.AddMemory).
type ExtractMemory struct {
	Content      sensitive.Text
	SourceRefIDs []string
	SpeakerRef   string
	// SubjectRef is "" when the memory is about no listed participant.
	SubjectRef    string
	SupersedesIDs []string
}

// Extract asks extract_window for one window's memories, and checks each against the memory contract and the refs
// input shows: one that fails is dropped with its reason, and the others stand.
func (g *Gateway) Extract(ctx context.Context, call Call, input ExtractInput) (ExtractOutput, error) {
	user, err := encodeExtract(input)
	if err != nil {
		return ExtractOutput{}, err
	}
	var answer []writtenAnswer
	err = g.askStructuredResponse(ctx, call, ExtractWindow, findPrompt(ExtractWindow).text, user, func(raw []byte) bool {
		var ok bool
		answer, ok = parseExtractAnswer(raw)
		return ok
	})
	if err != nil {
		return ExtractOutput{}, err
	}
	return admitMemories(answer, buildAdmitScope(input)), nil
}
