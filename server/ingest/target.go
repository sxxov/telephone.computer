package ingest

import (
	"slices"

	"telephone.computer/server/llm"
	"telephone.computer/shared/sensitive"
)

// A target's input to generate_suggestion, as v1's suggestionInput built it: the target cut to its bound, the nearest
// messages before it quoted as data within theirs and shown oldest first, and the earliest replies within theirs.

const (
	// targetReplyLanguage is v1's: the options answer in the target's own language.
	targetReplyLanguage = "the language of the target message"
	// v1's request bounds, in a request body's bytes: the target's text, the messages before it together, and its
	// replies together. With the target and the replies, the messages keep a call's input near v1's 24 KiB.
	targetBytesMax        = 4_000
	targetRecentBytesMax  = 6 << 10
	targetRepliesBytesMax = 1 << 10
)

// Target is a message to write reply options for, with its bundle as the device sent it (D5), decoded and admitted
// at the API.
type Target struct {
	// Tenant names the account the work is for, in usage records.
	Tenant string
	// Key starts each model call's idempotency key.
	Key     string
	Message Message
	// Context is the messages before the target and the ones it quotes; Replies, the messages that reply to it.
	// Their media is not read.
	Context, Replies []Message
	// Names are the senders' display names by sender id, as the device knows them: content, since they go into the
	// prompt. Self are the owner's own sender ids.
	Names map[string]sensitive.Text
	Self  []string
}

// identifyTargetCall names one model call of t's answer.
func identifyTargetCall(t Target, step string) llm.Call {
	return llm.Call{Tenant: t.Tenant, Key: t.Key + "." + step}
}

// quoteTarget is t's input before any search: the target's text, its context in timeline order, nearest kept first,
// and its replies, earliest kept first. A message with no text is left out.
func quoteTarget(t Target) llm.ReplyOptionsInput {
	target, _ := llm.CutToMeasure(foldTargetText(t.Message), targetBytesMax, llm.BodyBytes)
	before := slices.Clone(t.Context)
	slices.SortStableFunc(before, func(a, b Message) int { return a.SentAt.Compare(b.SentAt) })
	var nearestFirst []sensitive.Text
	for i := len(before) - 1; i >= 0; i-- {
		if text := foldTargetText(before[i]); !isBlankText(text) {
			nearestFirst = append(nearestFirst, renderMessage(formatTargetSender(t, before[i].Sender),
				formatInstant(before[i].SentAt), text))
		}
	}
	recent := keepTextsWithin(nearestFirst, targetRecentBytesMax)
	slices.Reverse(recent)
	replies := slices.Clone(t.Replies)
	slices.SortStableFunc(replies, func(a, b Message) int { return a.SentAt.Compare(b.SentAt) })
	var texts []sensitive.Text
	for _, m := range replies {
		if text := foldTargetText(m); !isBlankText(text) {
			texts = append(texts, text)
		}
	}
	return llm.ReplyOptionsInput{ReplyLanguage: targetReplyLanguage, Target: target, RecentMessages: recent,
		ObservedReplies: keepTextsWithin(texts, targetRepliesBytesMax)}
}

// foldTargetText is a bundle message's text: its parts' text, a line apart; its media is not read.
func foldTargetText(m Message) sensitive.Text {
	texts := make([]sensitive.Text, len(m.Parts))
	for i, p := range m.Parts {
		texts[i] = p.Text
	}
	return foldText(texts)
}

// The sender labels v1 gave the messages before a target: the person the options are written for, and a sender the
// device names no one.
const (
	targetSelfSender    = "the user"
	targetUnnamedSender = "a participant"
)

// formatTargetSender is a sender of t's bundle as the prompt names them: the user, their display name, or a
// participant.
func formatTargetSender(t Target, sender string) sensitive.Text {
	if slices.Contains(t.Self, sender) {
		return sensitive.NewText(targetSelfSender)
	}
	if name, ok := t.Names[sender]; ok && !isBlankText(name) {
		return name
	}
	return sensitive.NewText(targetUnnamedSender)
}
