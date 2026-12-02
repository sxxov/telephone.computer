package store

import (
	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/shared/gen/api/apiserver"
)

// findAnchorPosition reads a row through sqlc's handle, which carries no data: no mapping.
func findAnchorPosition(q *coredb.Queries, chatKey string) (*coredb.TimelinePositionRow, error) {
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

// buildTimelineRow composes an API message from this store's rows, and is the one function that builds it: no mapping.
func buildTimelineRow(p coredb.TimelinePositionRow, c *coredb.Chat) *corev1.TimelineRow {
	return &corev1.TimelineRow{Position: p.Position}
}

// readTimelineWindow composes a window of them through buildTimelineRow, building none itself: no mapping.
func readTimelineWindow(rows []coredb.TimelinePositionRow) []*corev1.TimelineRow {
	window := make([]*corev1.TimelineRow, 0, len(rows))
	for _, row := range rows {
		window = append(window, buildTimelineRow(row, nil))
	}
	return window
}

// pinnedRow composes the same message a second time.
func pinnedRow(p coredb.TimelinePositionRow) *corev1.TimelineRow { // want `pinnedRow builds a TimelineRow, which buildTimelineRow composes: compose each message in one function`
	return &corev1.TimelineRow{Position: p.Position, Kind: 1}
}

// placeholders builds one too, in a slice literal, from no rows.
func placeholders() []*corev1.TimelineRow { // want `placeholders builds a TimelineRow, which buildTimelineRow composes`
	return []*corev1.TimelineRow{{Position: -1}}
}

// fromServer builds a message from go-server's request, which is no store's row: it maps.
func fromServer(r apiserver.CreateChatRequest) *corev1.CreateChatRequest { return nil } // want `fromServer maps between generated types by hand`

// fromControl builds a message from another store's rows: only this store's gen/ composes.
func fromControl(c controldb.Chat) *corev1.TimelineRow { return nil } // want `fromControl maps between generated types by hand`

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
