package store

import (
	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
)

// anchorPosition reads a row through sqlc's handle, which carries no data: no mapping.
func anchorPosition(q *coredb.Queries, chatKey string) (*coredb.TimelinePositionRow, error) {
	return nil, nil
}

// open makes the handle from the connection, neither of which carries data: no mapping.
func open(db coredb.DBTX) *coredb.Queries { return coredb.New(db) }

// position copies one row into another: both carry data.
func position(c coredb.Chat) coredb.TimelinePositionRow { // want `position maps between generated types by hand`
	return coredb.TimelinePositionRow{Position: c.ID}
}

// kind maps a row to an enum: an enum carries data.
func kind(c coredb.Chat) coredb.ChatKind { return c.Kind } // want `kind maps between generated types by hand`

// timelineRow composes an API message from rows: no mapping.
func timelineRow(p coredb.TimelinePositionRow, c *coredb.Chat) *corev1.TimelineRow { return nil }

// timelineWindow composes a window of them: no mapping.
func timelineWindow(rows []coredb.TimelinePositionRow) []*corev1.TimelineRow { return nil }

// createParams composes params from a request, the other way: no mapping.
func createParams(r *corev1.CreateChatRequest) coredb.CreateChatParams {
	return coredb.CreateChatParams{Name: r.Name}
}

// echo copies one message into another.
func echo(r *corev1.CreateChatRequest) *corev1.TimelineRow { return nil } // want `echo maps between generated types by hand`

// rowKind maps a row's enum to the API's: an enum is no message.
func rowKind(k coredb.ChatKind) corev1.Kind { return 0 } // want `rowKind maps between generated types by hand`

// both composes from a row but copies from a message too.
func both(c coredb.Chat, r *corev1.CreateChatRequest) *corev1.TimelineRow { return nil } // want `both maps between generated types by hand`

// countKinds maps a map's keys, which are an enum, to the API's enum.
func countKinds(counts map[coredb.ChatKind]int) corev1.Kind { return 0 } // want `countKinds maps between generated types by hand`

// printed copies a struct whose ProtoReflect is not protoc-gen-go's, so no message, into a row.
func printed(p corev1.Printed) coredb.Chat { return coredb.Chat{} } // want `printed maps between generated types by hand`
