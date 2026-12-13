package ingest

import (
	"context"
	"strconv"

	"telephone.computer/server/llm"
	"telephone.computer/shared/window"
)

// Replyability (RFC §7.5 step 6; SU-1, C47), ported from v1's suggest/replyability.ts and pipeline/replyability.ts: a
// window's incoming messages are classified together, after its context bundle and with its other messages as
// context, named by refs as extraction names them. The gateway keeps only answers for refs a call listed as targets,
// once each, and counts the rest; a target the answer leaves out stays unflagged.

// The classification call's bounds. A window takes one call unless it passes one of them.
const (
	// targetsMax is how many targets one call classifies: about 12 output tokens each keeps that many near 1,200
	// tokens, inside the task's output cap with low-effort reasoning.
	targetsMax = 100
	// replyBytesMax bounds the messages and senders one call carries, as v1's 128 KiB request did with the prompt and
	// the schema; a window past it takes several calls.
	replyBytesMax = 96 << 10
	// replyTextBytesMax bounds one message's text: its opening shows whether it asks for a reply.
	replyTextBytesMax = 4 << 10
)

// replyEntry is one message with text under refs.
type replyEntry struct {
	message     llm.ExtractMessage
	participant llm.ExtractParticipant
	id          string
	// target says the message is incoming and the window's own, so it is classified.
	target bool
}

// span is one call's messages: entries from first to end, after context earlier ones repeated before them.
type span struct{ context, first, end int }

func classifyReplyability(ctx context.Context, models *llm.Gateway, w Window, messages []foldedMessage,
	result *Result,
) error {
	entries, owners, withoutText := listReplyEntries(w, messages)
	result.Counts.WithoutText = withoutText
	for i, s := range splitSpans(entries, owners) {
		input, targets := buildClassifyInput(entries, owners, s)
		if len(targets) == 0 {
			continue
		}
		var answers llm.ClassifyAnswers
		err := retryCall(func(attempt int) error {
			var err error
			step := "classify." + strconv.Itoa(i) + "." + strconv.Itoa(attempt)
			answers, err = models.Classify(ctx, identifyCall(w.Tenant, w.Key, step), input)
			return err
		})
		if err != nil {
			return err
		}
		for _, ref := range input.Targets {
			if answers.Replyable[ref] {
				result.Replyable = append(result.Replyable, targets[ref])
			}
		}
		result.Counts.Targets += len(input.Targets)
		result.Counts.Foreign += answers.Foreign
		result.Counts.Duplicate += answers.Duplicate
		result.Counts.Unanswered += answers.Unanswered
	}
	return nil
}

// listReplyEntries returns the context bundle's and the window's messages with text, in order, and the owner's named
// identities, which every call lists so the model knows who the owner is even when the owner wrote nothing. It counts
// the window's incoming messages without text to judge.
func listReplyEntries(w Window, messages []foldedMessage) ([]replyEntry, []llm.ExtractParticipant, int) {
	var entries []replyEntry
	participants, refs := newParticipantRefs(w, messages), map[string]string{}
	withoutText := 0
	for _, m := range messages {
		self := isSelf(w, m.sender)
		if isBlankText(m.text) {
			if !self && !m.context {
				withoutText++
			}
			continue
		}
		ref := "s" + strconv.Itoa(len(entries)+1)
		text, cut := llm.CutToMeasure(m.text, replyTextBytesMax, llm.BodyBytes)
		participant := participants.assignRef(m.sender)
		entries = append(entries, replyEntry{
			message: llm.ExtractMessage{ID: ref, SentAt: formatInstant(m.sentAt), Sender: participant.ID, Text: text,
				ReplyTo: refs[m.replyTo], Truncated: cut},
			participant: participant, id: m.id, target: !self && !m.context,
		})
		refs[m.id] = ref
	}
	var owners []llm.ExtractParticipant
	for _, id := range w.Self {
		if w.Names[id].CountBytes() > 0 {
			owners = append(owners, participants.assignRef(id))
		}
	}
	return entries, owners, withoutText
}

// spanBytes counts the request bytes of one call's messages: each message, and each sender once.
type spanBytes struct {
	senders map[string]bool
	bytes   int
}

func newSpanBytes(owners []llm.ExtractParticipant, entries []replyEntry) *spanBytes {
	s := &spanBytes{senders: map[string]bool{}}
	for _, owner := range owners {
		s.bytes += llm.MeasureBody(owner)
		s.senders[owner.ID] = true
	}
	for _, e := range entries {
		s.add(e)
	}
	return s
}

func (s *spanBytes) measureWith(e replyEntry) int {
	if s.senders[e.participant.ID] {
		return s.bytes + llm.MeasureBody(e.message)
	}
	return s.bytes + llm.MeasureBody(e.message) + llm.MeasureBody(e.participant)
}

func (s *spanBytes) add(e replyEntry) {
	s.bytes = s.measureWith(e)
	s.senders[e.participant.ID] = true
}

// splitSpans splits the entries into calls of at most targetsMax targets and replyBytesMax; each later call opens with
// the window.ContextMessages messages before it, which it does not classify.
func splitSpans(entries []replyEntry, owners []llm.ExtractParticipant) []span {
	var out []span
	current, size, targets := span{}, newSpanBytes(owners, nil), 0
	for i, e := range entries {
		if i > current.first && (e.target && targets >= targetsMax || size.measureWith(e) > replyBytesMax) {
			out = append(out, span{context: current.context, first: current.first, end: i})
			context := min(window.ContextMessages, i)
			current, size, targets = span{context: context, first: i}, newSpanBytes(owners, entries[i-context:i]), 0
		}
		size.add(e)
		if e.target {
			targets++
		}
	}
	if len(entries) > current.first {
		out = append(out, span{context: current.context, first: current.first, end: len(entries)})
	}
	return out
}

// buildClassifyInput returns one span's input, and its targets' message ids by ref.
func buildClassifyInput(entries []replyEntry, owners []llm.ExtractParticipant, s span) (llm.ClassifyInput,
	map[string]string,
) {
	var input llm.ClassifyInput
	targets := map[string]string{}
	listed := map[string]bool{}
	for i, e := range entries[s.first-s.context : s.end] {
		input.Messages = append(input.Messages, e.message)
		if !listed[e.participant.ID] {
			listed[e.participant.ID] = true
			input.Participants = append(input.Participants, e.participant)
		}
		if e.target && i >= s.context {
			input.Targets = append(input.Targets, e.message.ID)
			targets[e.message.ID] = e.id
		}
	}
	for _, owner := range owners {
		if !listed[owner.ID] {
			listed[owner.ID] = true
			input.Participants = append(input.Participants, owner)
		}
	}
	return input, targets
}
