// Package ingest is the memory pipeline (RFC §7.5): one window's messages in, its memories, their citations and
// embeddings, and its replyable messages out. RunPipeline is a pure function of its arguments: it reads no file, holds
// no state between calls and keeps none at package level (RFC §7.4); the gateway is its one way out, and the caller's
// ContextFn its one way to the tenant's memories.
//
// Ported from v1's ingest worker (server/ingest-worker/src/pipeline) and its memory module (server/common/memory),
// with two changes the RFC makes: a window is cut to the token budget (shared/window.TokensMax), so extraction is
// one call per window, and the device's context bundle replaces its context tools (C32).
//
// Content arrives as sensitive values and leaves only as new ones, as requests through server/llm, or as what the
// model wrote: a memory's content, which is the product.
package ingest

import (
	"context"
	"time"

	"telephone.computer/server/llm"
	"telephone.computer/shared/digest"
	"telephone.computer/shared/sensitive"
)

// Window is one window as the pipeline reads it, decoded and admitted at the API (RFC §7.3): its messages past the
// processed set and the deleted sources, in order.
type Window struct {
	// Tenant names the account the work is for, in usage records.
	Tenant string
	// Key is the window_key; each model call's idempotency key starts with it.
	Key     string
	ChatKey string
	// Messages are the messages to process.
	Messages []Message
	// Context is the window's context bundle (C32): the messages before it and the ones it quotes. Replyability reads
	// them before its targets; nothing is extracted from them, and their media is not read.
	Context []Message
	// Names are the participants' display names by sender id, as the device knows them: content, since they go into
	// the prompts.
	Names map[string]sensitive.Text
	// Self are the owner's own sender ids.
	Self []string
	// Remember is the id of the message Remember this asks to keep (ME-5), or "".
	Remember string
}

// Message is one message at one revision.
type Message struct {
	ID       string
	Revision string
	SentAt   time.Time
	Sender   string
	// ReplyTo is the id of the message this one quotes, or "".
	ReplyTo string
	Parts   []Part
}

// Part is one part of a message: its text, and its media when it carries one.
type Part struct {
	Text  sensitive.Text
	Media Media
}

// Media is a part's attachment, or the zero Media for none.
type Media struct {
	// Type is the media type the device declared.
	Type  string
	Bytes sensitive.Media
	// Seconds is a voice note's length as the device measured it, or 0 when unknown.
	Seconds float64
}

// Prior is one of the chat's active memories, as the tenant file holds it.
type Prior struct {
	ID string
	// Text is the memory's content.
	Text string
	// SpeakerRef and SubjectRef are stored sender refs (SenderRef), or "" for none.
	SpeakerRef, SubjectRef string
	// SourceStart is when its first cited message was sent.
	SourceStart time.Time
	// Calendar are its current entries, by their stored ids.
	Calendar []llm.CalendarHead
}

// ContextFn returns the chat's active memories nearest query, an embedding of the window's text, most relevant first.
type ContextFn func(ctx context.Context, query []float32) ([]Prior, error)

// Result is what one window yields, ready for the tenant and control transactions.
type Result struct {
	// Model and Prompt are extract_window's model and prompt revision, which the receipt keeps.
	Model, Prompt string
	Memories      []Memory
	// Replyable are the ids of the incoming messages that need a reply, in window order.
	Replyable []string
	Counts    Counts
}

// Memory is one admitted memory, its refs resolved to stored identities.
type Memory struct {
	Content string
	Sources []Source
	// Speaker and Subject are stored sender refs; Subject is "" when the memory is about no participant.
	Speaker, Subject string
	// Supersedes are the ids of the prior memories it replaces.
	Supersedes []string
	Calendar   []Entry
	// SourceStart and SourceEnd span its cited messages' send times, end exclusive.
	SourceStart, SourceEnd time.Time
	// Vector is the content's embedding.
	Vector []float32
}

// Source is one cited message at one revision.
type Source struct {
	Message, Revision string
}

// Entry is one calendar entry: kind date (FromDate, ToDate), instant or range (FromAt, ToAt, TimeZone and the
// message that states the zone), or cancel. Previous is the stored id of the entry it replaces, or "".
type Entry struct {
	Kind             llm.CalendarKind
	Previous         string
	FromDate, ToDate string
	FromAt, ToAt     string
	TimeZone         string
	TimeZoneSource   Source
}

// Counts are content-free counts of what the window left out and how its calls answered.
type Counts struct {
	// MediaSkipped counts media parts that gave no text; TextTruncated, message texts cut to the request's bound.
	MediaSkipped, TextTruncated int
	// Rejected counts the memories the gateway dropped, by reason.
	Rejected map[llm.AdmitReason]int
	// Replyability's: targets classified, incoming messages without text to judge, and answers that named no
	// target, repeated one or left one out.
	Targets, WithoutText, Foreign, Duplicate, Unanswered int
}

// RunPipeline runs the pipeline over w (RFC §7.5): media to text, the window's embedding and its prior memories, one
// extract_window call, whose memories the gateway checks, the new memories' embeddings, and classify_replyability. A
// failed call fails the window with the gateway's error, a *llm.Failure the caller reads with llm.ReadFailureKind: a
// spend limit defers the window (C143), and the device sends it again.
func RunPipeline(ctx context.Context, models *llm.Gateway, w Window, recall ContextFn) (Result, error) {
	model, prompt := models.ReadRevision(llm.ExtractWindow)
	result := Result{Model: model, Prompt: prompt, Counts: Counts{Rejected: map[llm.AdmitReason]int{}}}
	messages, skipped, err := normalize(ctx, models, w)
	if err != nil {
		return Result{}, err
	}
	result.Counts.MediaSkipped = skipped
	if err := extract(ctx, models, w, messages, recall, &result); err != nil {
		return Result{}, err
	}
	if err := classifyReplyability(ctx, models, w, messages, &result); err != nil {
		return Result{}, err
	}
	return result, nil
}

// call names one model call of w.
func call(w Window, step string) llm.Call { return llm.Call{Tenant: w.Tenant, Key: w.Key + "." + step} }

// attempts is how often an unusable answer (malformed, refused or cut short) is asked for again: a second sample
// often succeeds, and a second failure fails the window, so a bad window costs at most two calls a step.
const attempts = 2

// retryCall makes a call until it answers, or fails other than with an unusable answer, or attempts run out.
func retryCall(do func(attempt int) error) error {
	var err error
	for attempt := 1; attempt <= attempts; attempt++ {
		err = do(attempt)
		if kind := llm.ReadFailureKind(err); kind != llm.InvalidOutput && kind != llm.Refused {
			return err
		}
	}
	return err
}

// formatCanonical formats t as a canonical UTC instant.
func formatCanonical(t time.Time) string { return t.UTC().Format(llm.InstantLayout) }

// FormatSenderRef is the stored identity of one sender of a chat: a tenant file holds it rather than a network's sender
// id, and a memory's speaker and subject name one sender alike in every window of the chat. It is personal data, an
// unkeyed SHA-256 of the chat key and the sender id, which hashing candidate phone numbers reverses: never log it or
// send it to Sentry (NF-12).
func FormatSenderRef(chatKey, senderID string) string {
	return digest.Sum(digest.SenderRef, []any{chatKey, senderID})
}

func isSelf(w Window, sender string) bool {
	for _, id := range w.Self {
		if id == sender {
			return true
		}
	}
	return false
}

// folded is one message as the steps after normalizing read it.
type folded struct {
	id, revision, sender, replyTo string
	sentAt                        time.Time
	// text is the parts' text and their media's, a line apart; blank for a message of media that gave none.
	text sensitive.Text
	// context marks a message of the context bundle, which is read and never processed.
	context bool
}
