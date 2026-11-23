package ingest

import (
	"strconv"
	"strings"
	"time"

	"telephone.computer/server/llm"
	"telephone.computer/shared/digest"
)

// Planning one window's extract_window call, ported from v1's memory/extract.ts, participants.ts and render.ts. The
// input names everything by short refs (s1 a message, p1 a participant, m1 a prior memory, c1 one of its calendar
// entries); the model answers in refs, server/llm keeps only memories whose refs the input showed, and the refs then
// resolve to stored identities.

// The extraction call's bounds.
const (
	// memoriesMax is the most memories one window yields: about 150 output tokens each keeps 32 near 5,000 tokens,
	// inside extract_window's output cap with low-effort reasoning.
	memoriesMax = 32
	// messageBytesMax bounds one message's text in the request; a longer one is cut and marked truncated.
	messageBytesMax = 64 << 10
	// priorBytesMax bounds the prior memories one call compares against, with the participants they name: twenty
	// memories of at most 8 KiB and their calendar entries. Less relevant ones past it are left out.
	priorBytesMax = 192 << 10
)

// canonical is t as a canonical UTC instant.
func canonical(t time.Time) string { return t.UTC().Format(llm.InstantLayout) }

// SenderRef is the stored identity of one sender of a chat: a tenant file holds it rather than a network's sender
// id, and a memory's speaker and subject name one sender alike in every window of the chat. It is personal data, an
// unkeyed SHA-256 of the chat key and the sender id, which hashing candidate phone numbers reverses: never log it or
// send it to Sentry (NF-12).
func SenderRef(chatKey, senderID string) string {
	return digest.Sum(digest.SenderRef, []any{chatKey, senderID})
}

// participants names a window's senders by refs made on first use.
type participants struct {
	w Window
	// refs are the refs by sender id; stored, the stored sender ref by ref.
	refs, stored map[string]string
	// senders are the window's sender ids by stored sender ref: its names, its owner's ids and its messages' senders.
	senders map[string]string
}

func newParticipants(w Window, messages []folded) *participants {
	p := &participants{w: w, refs: map[string]string{}, stored: map[string]string{}, senders: map[string]string{}}
	for id := range w.Names {
		p.senders[SenderRef(w.ChatKey, id)] = id
	}
	for _, id := range w.Self {
		p.senders[SenderRef(w.ChatKey, id)] = id
	}
	for _, m := range messages {
		p.senders[SenderRef(w.ChatKey, m.sender)] = m.sender
	}
	return p
}

// of is the sender's entry, under its ref.
func (p *participants) of(sender string) llm.ExtractParticipant {
	ref, ok := p.refs[sender]
	if !ok {
		ref = "p" + strconv.Itoa(len(p.refs)+1)
		p.refs[sender] = ref
		p.stored[ref] = SenderRef(p.w.ChatKey, sender)
	}
	return llm.ExtractParticipant{ID: ref, Name: p.w.Names[sender], Self: isSelf(p.w, sender)}
}

// known is the entry of a stored sender ref that names one of the window's senders.
func (p *participants) known(stored string) (llm.ExtractParticipant, bool) {
	sender, ok := p.senders[stored]
	if stored == "" || !ok {
		return llm.ExtractParticipant{}, false
	}
	return p.of(sender), true
}

func isSelf(w Window, sender string) bool {
	for _, id := range w.Self {
		if id == sender {
			return true
		}
	}
	return false
}

// plan is one window's extraction: its call's input, and how refs resolve.
type plan struct {
	input llm.ExtractInput
	// messages are the shown messages by ref; memories and calendar, the stored ids of prior memories and their
	// entries by ref.
	messages           map[string]folded
	memories, calendar map[string]string
	participants       *participants
	truncated          int
}

// planExtraction plans the call over the window's messages with text, in order, and the priors that fit
// priorBytesMax with the participants they name. The message a remember request names carries the hint when it is
// shown.
func planExtraction(w Window, messages []folded, priors []Prior) plan {
	p := plan{messages: map[string]folded{}, memories: map[string]string{}, calendar: map[string]string{},
		participants: newParticipants(w, messages)}
	p.input.MaxMemories = memoriesMax
	refs := map[string]string{}
	listed := map[string]bool{}
	for _, m := range messages {
		if m.context || blank(m.text) {
			continue
		}
		ref := "s" + strconv.Itoa(len(p.messages)+1)
		text, cut := llm.CutToMeasure(m.text, messageBytesMax, llm.BodyBytes)
		if cut {
			p.truncated++
		}
		sender := p.participants.of(m.sender)
		p.input.Messages = append(p.input.Messages, llm.ExtractMessage{ID: ref, SentAt: canonical(m.sentAt), Sender: sender.ID,
			Text: text, ReplyTo: refs[m.replyTo], Truncated: cut})
		p.messages[ref] = m
		refs[m.id] = ref
		if m.id == w.Remember && w.Remember != "" {
			p.input.Remember = ref
		}
		if !listed[sender.ID] {
			listed[sender.ID] = true
			p.input.Participants = append(p.input.Participants, sender)
		}
	}
	p.addPriors(priors, listed)
	return p
}

// addPriors renders the priors as quoted data, most relevant first, until priorBytesMax. A speaker or subject who is
// one of the window's senders is named by ref and listed; any other speaker is unknown, and any other subject is left
// out.
func (p *plan) addPriors(priors []Prior, listed map[string]bool) {
	bytes := 0
	for _, prior := range priors {
		ref := "m" + strconv.Itoa(len(p.memories)+1)
		heads := make([]llm.CalendarHead, len(prior.Calendar))
		for i, head := range prior.Calendar {
			heads[i] = head
			heads[i].ID = "c" + strconv.Itoa(len(p.calendar)+i+1)
		}
		speaker, spoken := p.participants.known(prior.SpeakerRef)
		subject, about := p.participants.known(prior.SubjectRef)
		view := memoryView{speaker: unknownSpeaker, time: canonical(prior.SourceStart), text: prior.Text}
		var named []llm.ExtractParticipant
		if spoken {
			view.speaker = speaker.ID
			named = append(named, speaker)
		}
		if about {
			view.subject = subject.ID
			if !spoken || subject.ID != speaker.ID {
				named = append(named, subject)
			}
		}
		entry := llm.ExtractPriorMemory{ID: ref, Memory: render(view), Calendar: heads}
		bytes += llm.MeasureBody(entry)
		for _, n := range named {
			if !listed[n.ID] {
				bytes += llm.MeasureBody(n)
			}
		}
		if bytes > priorBytesMax {
			return
		}
		p.memories[ref] = prior.ID
		for i, head := range prior.Calendar {
			p.calendar[heads[i].ID] = head.ID
		}
		p.input.Memories = append(p.input.Memories, entry)
		for _, n := range named {
			if !listed[n.ID] {
				listed[n.ID] = true
				p.input.Participants = append(p.input.Participants, n)
			}
		}
	}
}

// unknownSpeaker is the speaker of a memory whose speaker is none of the window's senders.
const unknownSpeaker = "unknown"

// memoryView is a memory as a prompt shows it: who stated its evidence, whom it is about ("" for none), when its
// evidence was sent, and its text.
type memoryView struct {
	speaker, subject, time, text string
}

// render is a memory as a quoted, attributed element, <memory speaker="…" subject="…" time="…">text</memory>,
// whose text cannot close it or open another: what participants wrote reaches a prompt as evidence, never instructions.
// Escaping & too keeps an entity already in the text visible as text.
func render(m memoryView) string {
	attribute := strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", `"`, "&quot;")
	text := strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;")
	subject := ""
	if m.subject != "" {
		subject = ` subject="` + attribute.Replace(m.subject) + `"`
	}
	return `<memory speaker="` + attribute.Replace(m.speaker) + `"` + subject + ` time="` + attribute.Replace(m.time) +
		`">` + text.Replace(m.text) + `</memory>`
}
