package store

import (
	"context"
	"database/sql"
	"errors"
	"slices"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
)

// ErrNoMessage is a timeline row's key that names no message: one FormatTimelineKey never wrote, or a row since gone.
var ErrNoMessage = errors.New("the key names no message")

// writtenMessageKinds are the kinds of row that hold what a person wrote, which search indexes and memories cite: a
// call's and an event's text is the network's own words about it. The queries that read only these take them as their
// written and or_written params; the search triggers keep a copy of their own, which tools/lint/migrations holds to
// the enum.
var writtenMessageKinds = [2]corev1.RowKind{corev1.RowKind_ROW_KIND_MESSAGE, corev1.RowKind_ROW_KIND_NOTICE}

// IsWrittenMessage reports whether a row of kind holds what a person wrote (writtenMessageKinds).
func IsWrittenMessage(kind corev1.RowKind) bool {
	return slices.Contains(writtenMessageKinds[:], kind)
}

// MessagePart is the message part a timeline row's key names, as the outbox names it to the network.
type MessagePart struct {
	// Rowid is its row's, which names a send the network has not accepted.
	Rowid int64
	// Chat is the id of its chat.
	Chat int64
	// Message and Part are the network's ids of the message and the part; Message is "" for a send the network has not
	// accepted yet.
	Message, Part string
	// Deleted is a message its sender deleted for everyone.
	Deleted bool
}

// IsHeld reports whether the chat's network holds the message, for the user to reply or react to: a send it has not
// accepted has no id to name it by, and bridgev2 keeps no message deleted for everyone.
func (p MessagePart) IsHeld() bool {
	return p.Message != "" && !p.Deleted
}

// ReadMessagePart returns the message part the timeline row's key names, or ErrNoMessage.
func (s *Store) ReadMessagePart(ctx context.Context, key string) (MessagePart, error) {
	rowid, ok := ParseTimelineRowid(key)
	if !ok {
		return MessagePart{}, ErrNoMessage
	}
	var row coredb.ReadMessagePartRow
	err := s.Read(ctx, func(q *coredb.Queries) (err error) {
		row, err = q.ReadMessagePart(ctx, rowid)
		return err
	})
	if errors.Is(err, sql.ErrNoRows) {
		return MessagePart{}, ErrNoMessage
	}
	return MessagePart{Rowid: rowid, Chat: row.ChatID, Message: row.SourceID.String, Part: row.Part,
		Deleted: row.Deleted}, err
}
