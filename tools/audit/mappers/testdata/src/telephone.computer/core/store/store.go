package store

import (
	coredb "telephone.computer/core/store/gen"
)

// anchorPosition reads a row through sqlc's handle, which carries no data: no mapping.
func anchorPosition(q *coredb.Queries, chatKey string) (*coredb.TimelinePositionRow, error) { return nil, nil }

// open makes the handle from the connection, neither of which carries data: no mapping.
func open(db coredb.DBTX) *coredb.Queries { return coredb.New(db) }

// position copies one row into another: both carry data.
func position(c coredb.Chat) coredb.TimelinePositionRow { return coredb.TimelinePositionRow{Position: c.ID} } // want `position maps between generated types by hand`

// kind maps a row to an enum: an enum carries data.
func kind(c coredb.Chat) coredb.ChatKind { return c.Kind } // want `kind maps between generated types by hand`
