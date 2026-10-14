package sync

import (
	"time"

	"telephone.computer/connector-runtime/localmatrix"
)

// The source message events a device streams (contracts ws/job-stream.ts
// SourceMessageEvent), built from local observations.

// streamable reports whether a row is streamed in its window: messages and
// edits whose message still exists. Removals reach the API as source
// changes, and the content of a removed message is gone.
func streamable(row localmatrix.ChatRow) bool {
	return row.Kind != localmatrix.ChatRowRemoval && !row.Removed
}

func chatObject(chat localmatrix.ChatScope) object {
	return object{"network": chat.Network, "accountId": chat.AccountID, "conversationId": chat.PortalID}
}

func instant(value time.Time) string {
	return value.UTC().Format(time.RFC3339Nano)
}

func optionalInstant(value *time.Time) any {
	if value == nil {
		return nil
	}
	return instant(*value)
}

// sourceEvent is the wire event of one streamable row or removal.
func sourceEvent(chat localmatrix.ChatScope, row localmatrix.ChatRow) object {
	event := object{
		"sequence":   row.Sequence,
		"eventId":    row.EventID,
		"observedAt": optionalInstant(row.ObservedAt),
	}
	switch row.Kind {
	case localmatrix.ChatRowRemoval:
		event["kind"] = "delete_message"
		event["source"] = object{"chat": chatObject(chat), "messageId": row.MessageID}
	case localmatrix.ChatRowEdit:
		event["kind"] = "edit"
		event["source"] = object{"chat": chatObject(chat), "messageId": row.MessageID,
			"partId": row.PartID, "revisionId": row.RevisionID}
		event["text"] = row.Text
	default:
		event["kind"] = "message"
		event["source"] = object{"chat": chatObject(chat), "messageId": row.MessageID, "partId": row.PartID}
		event["senderId"] = row.SenderID
		event["sourceTimestamp"] = instant(row.SourceTime)
		event["originalMessageAt"] = nil
		// The contract admits an original time only as WhatsApp's own record of the send time.
		if chat.Network == "whatsapp" && row.OriginalMessageAt != nil && row.OriginalMessageAt.Equal(row.SourceTime) {
			event["originalMessageAt"] = instant(row.SourceTime)
		}
		event["text"] = row.Text
		if row.ReplyToID != "" {
			reply := object{"chat": chatObject(chat), "messageId": row.ReplyToID}
			if row.ReplyToPartID != nil {
				reply["partId"] = *row.ReplyToPartID
			}
			event["replyTo"] = reply
		}
		if row.MediaHandle != "" {
			event["mediaHandle"] = row.MediaHandle
		}
	}
	return event
}

// window is one window as it is streamed: its descriptor and its events.
type window struct {
	FromSeq    int64
	ThroughSeq int64
	// Rows are the streamed rows, in sequence order.
	Rows []localmatrix.ChatRow
	// Encoded holds each row's event as canonical JSON.
	Encoded [][]byte
	// Digest is the window digest (WINDOW_DIGEST_DOMAIN) the API and worker check.
	Digest string
	// Identity is the content-free identity of its membership (upload-window.v2).
	Identity string
}

// buildWindow encodes rows as one window over [fromSeq, throughSeq].
func buildWindow(chat localmatrix.ChatScope, fromSeq, throughSeq int64, rows []localmatrix.ChatRow) window {
	encoded := make([][]byte, len(rows))
	for index, row := range rows {
		encoded[index] = encode(sourceEvent(chat, row))
	}
	return window{
		FromSeq: fromSeq, ThroughSeq: throughSeq, Rows: rows, Encoded: encoded,
		Digest:   windowDigest(encoded),
		Identity: localmatrix.DigestUploadWindow(chat, fromSeq, throughSeq, rows),
	}
}

// descriptor is the content-free window the API enqueues (EnqueueWindow).
type descriptor struct {
	FromSeq      int64  `json:"fromSeq"`
	ThroughSeq   int64  `json:"throughSeq"`
	MessageCount int64  `json:"messageCount"`
	Digest       string `json:"digest"`
}

func (w window) descriptor() descriptor {
	return descriptor{FromSeq: w.FromSeq, ThroughSeq: w.ThroughSeq, MessageCount: int64(len(w.Rows)), Digest: w.Digest}
}

// frames splits a window's events into events frames of at most maxEvents
// events and maxBytes bytes each.
func frames(w window, maxEvents, maxBytes int) [][]byte {
	const prefix = `{"kind":"events","sourceMessageEvents":[`
	const suffix = `]}`
	out := [][]byte{}
	var frame []byte
	count := 0
	for _, event := range w.Encoded {
		if frame != nil && (count == maxEvents || len(frame)+1+len(event)+len(suffix) > maxBytes) {
			out = append(out, append(frame, suffix...))
			frame, count = nil, 0
		}
		if frame == nil {
			frame = append([]byte(prefix), event...)
		} else {
			frame = append(append(frame, ','), event...)
		}
		count++
	}
	if frame != nil {
		out = append(out, append(frame, suffix...))
	}
	return out
}
