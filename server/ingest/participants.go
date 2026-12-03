package ingest

import (
	"strconv"

	"telephone.computer/server/llm"
)

// participantRefs names a window's senders by refs made on first use.
type participantRefs struct {
	w Window
	// refs are the refs by sender id; stored, the stored sender ref by ref.
	refs, stored map[string]string
	// senders are the window's sender ids by stored sender ref: its names, its owner's ids and its messages' senders.
	senders map[string]string
}

func newParticipantRefs(w Window, messages []foldedMessage) *participantRefs {
	p := &participantRefs{w: w, refs: map[string]string{}, stored: map[string]string{}, senders: map[string]string{}}
	for id := range w.Names {
		p.senders[FormatSenderRef(w.ChatKey, id)] = id
	}
	for _, id := range w.Self {
		p.senders[FormatSenderRef(w.ChatKey, id)] = id
	}
	for _, m := range messages {
		p.senders[FormatSenderRef(w.ChatKey, m.sender)] = m.sender
	}
	return p
}

func (p *participantRefs) assignRef(sender string) llm.ExtractParticipant {
	ref, ok := p.refs[sender]
	if !ok {
		ref = "p" + strconv.Itoa(len(p.refs)+1)
		p.refs[sender] = ref
		p.stored[ref] = FormatSenderRef(p.w.ChatKey, sender)
	}
	return llm.ExtractParticipant{ID: ref, Name: p.w.Names[sender], Self: isSelf(p.w, sender)}
}

func (p *participantRefs) findWindowSender(stored string) (llm.ExtractParticipant, bool) {
	sender, ok := p.senders[stored]
	if stored == "" || !ok {
		return llm.ExtractParticipant{}, false
	}
	return p.assignRef(sender), true
}
