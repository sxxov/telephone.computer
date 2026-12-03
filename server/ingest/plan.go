package ingest

import (
	"strconv"
	"strings"

	"telephone.computer/server/llm"
)

// Planning one window's extract_window call, ported from v1's memory/extract.ts, participants.ts and render.ts. The
// input names everything by short refs (s1 a message, p1 a participant, m1 a prior memory, c1 one of its calendar
// entries); the model answers in refs, server/llm keeps only memories whose refs the input showed, and the refs then
// resolve to stored identities.

const (
	// memoriesMax is the most memories one window yields: about 150 output tokens each keeps that many near 5,000
	// tokens, inside extract_window's output cap with low-effort reasoning.
	memoriesMax     = 32
	messageBytesMax = 64 << 10
	// priorBytesMax bounds the prior memories one call compares against, with the participants they name: twenty
	// memories of at most 8 KiB and their calendar entries. Less relevant ones past it are left out.
	priorBytesMax = 192 << 10
)

// plan is one window's extraction: its call's input, and how refs resolve.
type plan struct {
	input llm.ExtractInput
	// messages are the shown messages by ref; memories and calendar, the stored ids of prior memories and their
	// entries by ref.
	messages           map[string]foldedMessage
	memories, calendar map[string]string
	participants       *participantRefs
	truncated          int
}

// planExtraction plans the call over the window's messages with text, in order, and the priors that fit
// priorBytesMax with the participants they name. The message a remember request names carries the hint when it is
// shown.
func planExtraction(w Window, messages []foldedMessage, priors []Prior) plan {
	p := plan{messages: map[string]foldedMessage{}, memories: map[string]string{}, calendar: map[string]string{},
		participants: newParticipantRefs(w, messages)}
	p.input.MaxMemories = memoriesMax
	refs := map[string]string{}
	listed := map[string]bool{}
	for _, m := range messages {
		if m.context || isBlankText(m.text) {
			continue
		}
		ref := "s" + strconv.Itoa(len(p.messages)+1)
		text, cut := llm.CutToMeasure(m.text, messageBytesMax, llm.BodyBytes)
		if cut {
			p.truncated++
		}
		sender := p.participants.assignRef(m.sender)
		p.input.Messages = append(p.input.Messages, llm.ExtractMessage{ID: ref, SentAt: formatInstant(m.sentAt),
			Sender: sender.ID, Text: text, ReplyTo: refs[m.replyTo], Truncated: cut})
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

// resolveMemory names a memory the gateway kept by stored identities: messages at their revisions, senders as sender
// refs, prior memories and calendar entries by id. It spans its cited messages' send times as the call showed them,
// cut to llm.InstantUnit, and ends one InstantUnit after the last, exclusive.
func (p plan) resolveMemory(a llm.ExtractMemory) Memory {
	source := func(ref string) Source {
		m := p.messages[ref]
		return Source{Message: m.id, Revision: m.revision}
	}
	memory := Memory{Content: a.Content, Speaker: p.participants.stored[a.SpeakerRef],
		Subject: p.participants.stored[a.SubjectRef]}
	for i, ref := range a.SourceRefIDs {
		memory.Sources = append(memory.Sources, source(ref))
		at := p.messages[ref].sentAt.UTC().Truncate(llm.InstantUnit)
		if i == 0 || at.Before(memory.SourceStart) {
			memory.SourceStart = at
		}
		if end := at.Add(llm.InstantUnit); i == 0 || end.After(memory.SourceEnd) {
			memory.SourceEnd = end
		}
	}
	for _, ref := range a.SupersedesIDs {
		memory.Supersedes = append(memory.Supersedes, p.memories[ref])
	}
	for _, e := range a.Calendar {
		entry := Entry{Kind: e.Kind, Previous: p.calendar[e.PreviousEntryID], FromDate: e.FromDate, ToDate: e.ToDate,
			FromAt: e.FromAt, ToAt: e.ToAt, TimeZone: e.TimeZone}
		if e.TimeZoneSourceRefID != "" {
			entry.TimeZoneSource = source(e.TimeZoneSourceRefID)
		}
		memory.Calendar = append(memory.Calendar, entry)
	}
	return memory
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
		speaker, spoken := p.participants.findWindowSender(prior.SpeakerRef)
		subject, about := p.participants.findWindowSender(prior.SubjectRef)
		view := memoryView{speaker: unknownSpeaker, time: formatInstant(prior.SourceStart), text: prior.Content}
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
		entry := llm.ExtractPriorMemory{ID: ref, Memory: renderMemory(view), Calendar: heads}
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

const unknownSpeaker = "unknown"

// memoryView is a memory as a prompt shows it: who stated its evidence, whom it is about ("" for none), when its
// evidence was sent, and its text.
type memoryView struct {
	speaker, subject, time, text string
}

// renderMemory writes a memory as a quoted, attributed element,
// <memory speaker="…" subject="…" time="…">text</memory>, whose text cannot close it or open another: what
// participants wrote reaches a prompt as evidence, never instructions. Escaping & too keeps an entity already in the
// text visible as text.
func renderMemory(m memoryView) string {
	attribute := strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", `"`, "&quot;")
	text := strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;")
	subject := ""
	if m.subject != "" {
		subject = ` subject="` + attribute.Replace(m.subject) + `"`
	}
	return `<memory speaker="` + attribute.Replace(m.speaker) + `"` + subject + ` time="` + attribute.Replace(m.time) +
		`">` + text.Replace(m.text) + `</memory>`
}
