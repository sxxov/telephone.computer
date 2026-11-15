package store

import (
	"context"
	"database/sql"
	"errors"
	"math"
	"slices"
	"strconv"
	"time"

	"google.golang.org/protobuf/types/known/timestamppb"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
)

// newest is a position after every row, so the rows at or before it are a chat's newest.
var newest = coredb.TimelinePositionRow{SortTs: math.MaxInt64, Seq: math.MaxInt64}

// ObserveTimeline streams the window of a chat's timeline that req names, as ChatService.ObserveTimeline does: up to
// req.Limit rows in time order, the newest or those around the anchor row, as a snapshot and then keyed changes. An
// anchored window stays where the anchor was when it opened, even if the anchor goes; an anchor the chat lacks opens
// the newest rows. Only a write changes a timeline's rows, never the clock.
func (s *Store) ObserveTimeline(ctx context.Context, req *corev1.ObserveTimelineRequest,
	send func(*corev1.ObserveTimelineResponse) error) error {
	var anchor *coredb.TimelinePositionRow
	return Observe(ctx, s, func(ctx context.Context, q *coredb.Queries, _ time.Time) ([]*corev1.TimelineRow,
		time.Time, error) {
		if anchor == nil {
			position, err := anchorPosition(ctx, q, req.ChatKey, req.AnchorKey)
			if err != nil {
				return nil, time.Time{}, err
			}
			anchor = position
		}
		rows, err := timelineWindow(ctx, q, req.ChatKey, *anchor, int64(req.Limit))
		return rows, time.Time{}, err
	}, corev1.NewObserveTimelineResponse, send)
}

// anchorPosition is where the row keyed anchorKey sits in its chat, or newest when there is no anchor or the chat has
// no such row.
func anchorPosition(ctx context.Context, q *coredb.Queries, chatKey, anchorKey string) (*coredb.TimelinePositionRow,
	error) {
	rowid, ok := RowidOf(anchorKey)
	if !ok {
		return &newest, nil
	}
	position, err := q.TimelinePosition(ctx, coredb.TimelinePositionParams{ChatKey: chatKey, Rowid: rowid})
	if errors.Is(err, sql.ErrNoRows) {
		return &newest, nil
	}
	return &position, err
}

// timelineWindow reads up to limit rows of a chat in time order around anchor: about half at or before it and half
// after, taking more from one side where the other runs out.
func timelineWindow(ctx context.Context, q *coredb.Queries, chatKey string, anchor coredb.TimelinePositionRow,
	limit int64) ([]*corev1.TimelineRow, error) {
	older, err := q.TimelineAtOrBefore(ctx, coredb.TimelineAtOrBeforeParams{ChatKey: chatKey, SortTs: anchor.SortTs,
		Seq: anchor.Seq, Limit: limit})
	if err != nil {
		return nil, err
	}
	var newer []coredb.TimelineAfterRow
	if anchor != newest {
		if newer, err = q.TimelineAfter(ctx, coredb.TimelineAfterParams{ChatKey: chatKey, SortTs: anchor.SortTs,
			Seq: anchor.Seq, Limit: limit}); err != nil {
			return nil, err
		}
	}
	newerTaken := min(int64(len(newer)), limit-min(int64(len(older)), (limit+1)/2))
	older = older[:min(int64(len(older)), limit-newerTaken)]
	rows := make([]*corev1.TimelineRow, 0, len(older)+int(newerTaken))
	for _, row := range slices.Backward(older) {
		rows = append(rows, timelineRow(row))
	}
	for _, row := range newer[:newerTaken] {
		rows = append(rows, timelineRow(coredb.TimelineAtOrBeforeRow(row)))
	}
	return rows, nil
}

// rowKey is the key of the message whose rowid this is, in a timeline's rows and as its anchor.
func rowKey(rowid int64) string {
	return strconv.FormatInt(rowid, 10)
}

// RowidOf is the rowid of the message that a timeline row's key names, as rowKey wrote it, and false for a key rowKey
// cannot write.
func RowidOf(key string) (int64, bool) {
	rowid, err := strconv.ParseInt(key, 10, 64)
	return rowid, err == nil && rowKey(rowid) == key
}

// timelineRow is a message as the conversation draws it, keyed by its rowid. The store holds no message's quote,
// reactions or edits yet, and the server sends no memories, so every row quotes none and has no memory mark. Each
// stands alone in its run until the core decides runs.
func timelineRow(row coredb.TimelineAtOrBeforeRow) *corev1.TimelineRow {
	return &corev1.TimelineRow{Key: rowKey(row.Rowid), SenderName: senderNameOf(row.SenderName, row.FromMe),
		FromMe: row.FromMe, Text: row.Text, SentAt: timestamppb.New(time.UnixMilli(row.SortTs)), Status: row.Status,
		Quote:  &corev1.TimelineRow_Quote{Quote: &corev1.TimelineRow_Quote_Empty_{Empty: &corev1.TimelineRow_Quote_Empty{}}},
		Memory: corev1.MemoryMark_MEMORY_MARK_NONE, Run: corev1.RunPosition_RUN_POSITION_ALONE}
}

// senderNameOf is the name a message shows for its sender, as every read that names one gives it: the sender's display
// name, or none for the user's own.
func senderNameOf(name string, fromMe bool) string {
	if fromMe {
		return ""
	}
	return name
}
