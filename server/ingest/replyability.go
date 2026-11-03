package ingest

import (
	"context"
	"strconv"

	"telephone.computer/server/llm"
	"telephone.computer/shared/window"
)

// Replyability (RFC §7.5 step 7; SU-1, C47), ported from v1's suggest/replyability.ts and pipeline/replyability.ts: a
// window's incoming messages are classified together, after its context bundle and with its other messages as
// context, named by refs as extraction names them. Only refs a call listed as targets are kept: a foreign or repeated
// id is dropped and counted, and a target the answer leaves out stays unflagged and counted.

// The classification call's bounds. A window takes one call unless it passes one of them.
const (
	// targetsMax is how many targets one call classifies: about 12 output tokens each keeps 100 near 1,200 tokens,
	// inside the task's output cap with low-effort reasoning.
	targetsMax = 100
	// replyBytesMax bounds the messages and senders one call carries; with the prompt and the schema a request stays
	// inside the task's bound.
	replyBytesMax = 96 << 10
	// replyTextBytesMax bounds one message's text: its opening shows whether it asks for a reply.
	replyTextBytesMax = 4 << 10
)

// replyEntry is one message with text under refs.
type replyEntry struct {
	message     llm.Message
	participant llm.Participant
	id          string
	// target says the message is incoming and the window's own, so it is classified.
	target bool
}

// span is one call's messages: entries from first to end, after context earlier ones repeated before them.
type span struct{ context, first, end int }

// classify flags the window's incoming messages that need a reply.
func classify(ctx context.Context, models *llm.Gateway, w Window, messages []folded, result *Result) error {
	entries, owners, withoutText := replyEntries(w, messages)
	result.Counts.WithoutText = withoutText
	for i, s := range spans(entries, owners) {
		input, targets := callOf(entries, owners, s)
		if len(targets) == 0 {
			continue
		}
		var out llm.ClassifyOutput
		err := retried(func(attempt int) error {
			var err error
			out, err = models.Classify(ctx, call(w, "classify."+strconv.Itoa(i)+"."+strconv.Itoa(attempt)), input)
			return err
		})
		if err != nil {
			return err
		}
		answers := CheckReplyability(out, input.Targets)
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

// replyEntries are the context bundle's and the window's messages with text, in order, and the owner's named
// identities, which every call lists so the model knows who the owner is even when the owner wrote nothing. It counts
// the window's incoming messages without text to judge.
func replyEntries(w Window, messages []folded) ([]replyEntry, []llm.Participant, int) {
	var entries []replyEntry
	senders, refs := map[string]string{}, map[string]string{}
	senderRef := func(id string) string {
		if _, ok := senders[id]; !ok {
			senders[id] = "p" + strconv.Itoa(len(senders)+1)
		}
		return senders[id]
	}
	withoutText := 0
	for _, m := range messages {
		self := isSelf(w, m.sender)
		if blank(m.text) {
			if !self && !m.context {
				withoutText++
			}
			continue
		}
		ref := "s" + strconv.Itoa(len(entries)+1)
		text, cut := llm.Cut(m.text, replyTextBytesMax)
		entries = append(entries, replyEntry{
			message: llm.Message{ID: ref, SentAt: canonical(m.sentAt), Sender: senderRef(m.sender), Text: text,
				ReplyTo: refs[m.replyTo], Truncated: cut},
			participant: llm.Participant{ID: senderRef(m.sender), Name: w.Names[m.sender], Self: self},
			id:          m.id, target: !self && !m.context,
		})
		refs[m.id] = ref
	}
	var owners []llm.Participant
	for _, id := range w.Self {
		if name := w.Names[id]; name != "" {
			owners = append(owners, llm.Participant{ID: senderRef(id), Name: name, Self: true})
		}
	}
	return entries, owners, withoutText
}

// spanBytes counts the request bytes of one call's messages: each message, and each sender once.
type spanBytes struct {
	senders map[string]bool
	bytes   int
}

func newSpanBytes(owners []llm.Participant, entries []replyEntry) *spanBytes {
	s := &spanBytes{senders: map[string]bool{}}
	for _, owner := range owners {
		s.bytes += llm.Size(owner)
		s.senders[owner.ID] = true
	}
	for _, e := range entries {
		s.add(e)
	}
	return s
}

func (s *spanBytes) with(e replyEntry) int {
	if s.senders[e.participant.ID] {
		return s.bytes + llm.Size(e.message)
	}
	return s.bytes + llm.Size(e.message) + llm.Size(e.participant)
}

func (s *spanBytes) add(e replyEntry) {
	s.bytes = s.with(e)
	s.senders[e.participant.ID] = true
}

// spans splits the entries into calls of at most targetsMax targets and replyBytesMax; each later call opens with
// the window.ContextMessages messages before it, which it does not classify.
func spans(entries []replyEntry, owners []llm.Participant) []span {
	var out []span
	current, size, targets := span{}, newSpanBytes(owners, nil), 0
	for i, e := range entries {
		if i > current.first && (e.target && targets >= targetsMax || size.with(e) > replyBytesMax) {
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

// callOf is one span's input, and its targets' message ids by ref.
func callOf(entries []replyEntry, owners []llm.Participant, s span) (llm.ClassifyInput, map[string]string) {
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

// Answers is what one classify_replyability answer says of its call's targets.
type Answers struct {
	// Replyable is each answered target's first answer, by ref.
	Replyable map[string]bool
	// Foreign counts answers naming no target: an outgoing or context message, or an invented id. Duplicate counts
	// repeated answers for one target; Unanswered, targets with none.
	Foreign, Duplicate, Unanswered int
}

// CheckReplyability keeps out's answers for targets, once each, and counts the rest.
func CheckReplyability(out llm.ClassifyOutput, targets []string) Answers {
	answers := Answers{Replyable: map[string]bool{}}
	asked := map[string]bool{}
	for _, ref := range targets {
		asked[ref] = true
	}
	for _, answer := range out.Targets {
		_, answered := answers.Replyable[answer.ID]
		switch {
		case !asked[answer.ID]:
			answers.Foreign++
		case answered:
			answers.Duplicate++
		default:
			answers.Replyable[answer.ID] = answer.Replyable
		}
	}
	answers.Unanswered = len(asked) - len(answers.Replyable)
	return answers
}
