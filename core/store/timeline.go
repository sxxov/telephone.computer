package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"math"
	"slices"
	"strconv"
	"time"

	"google.golang.org/protobuf/types/known/timestamppb"

	"cmp"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
)

// newest is a position after every row, so the rows at or before it are a chat's newest.
var newest = coredb.ReadTimelinePositionRow{SortTs: math.MaxInt64, Seq: math.MaxInt64}

// ObserveTimeline streams the window of a chat's timeline that req names, as ChatService.ObserveTimeline does: up to
// req.Limit rows in time order, the newest or those around the anchor row, as a snapshot and then keyed changes. An
// anchored window stays where the anchor was when it opened, even if the anchor goes; an anchor the chat lacks opens
// the newest rows. zone is the device's time zone, where a run's day ends. Only a write changes a timeline's rows,
// never the clock.
func (s *Store) ObserveTimeline(ctx context.Context, req *corev1.ObserveTimelineRequest, zone *time.Location,
	send func(*corev1.ObserveTimelineResponse) error) error {
	var anchor *coredb.ReadTimelinePositionRow
	return Observe(ctx, s, func(ctx context.Context, q *coredb.Queries, _ time.Time) ([]*corev1.TimelineRow,
		time.Time, error) {
		if anchor == nil {
			position, err := findAnchorPosition(ctx, q, req.ChatKey, req.AnchorKey)
			if err != nil {
				return nil, time.Time{}, err
			}
			anchor = position
		}
		rows, err := readTimelineWindow(ctx, q, req.ChatKey, *anchor, int64(req.Limit), zone)
		return rows, time.Time{}, err
	}, corev1.NewObserveTimelineResponse, send)
}

// findAnchorPosition returns where the row keyed anchorKey sits in its chat, or newest when there is no anchor or the
// chat has no such row.
func findAnchorPosition(ctx context.Context, q *coredb.Queries, chatKey, anchorKey string) (*coredb.ReadTimelinePositionRow,
	error) {
	rowid, ok := ParseTimelineRowid(anchorKey)
	if !ok {
		return &newest, nil
	}
	position, err := q.ReadTimelinePosition(ctx, coredb.ReadTimelinePositionParams{ChatKey: chatKey, Rowid: rowid})
	if errors.Is(err, sql.ErrNoRows) {
		return &newest, nil
	}
	return &position, err
}

// readTimelineWindow reads up to limit rows of a chat in time order around anchor: about half at or before it and half
// after, taking more from one side where the other runs out. It reads a row more on each side than the window holds,
// where the chat has one, so each row's run is decided beside its neighbours and the window's edges cut no run.
func readTimelineWindow(ctx context.Context, q *coredb.Queries, chatKey string, anchor coredb.ReadTimelinePositionRow,
	limit int64, zone *time.Location) ([]*corev1.TimelineRow, error) {
	older, err := q.ListTimelineAtOrBefore(ctx, coredb.ListTimelineAtOrBeforeParams{ChatKey: chatKey, SortTs: anchor.SortTs,
		Seq: anchor.Seq, Limit: limit + 1})
	if err != nil {
		return nil, err
	}
	var newer []coredb.ListTimelineAfterRow
	if anchor != newest {
		if newer, err = q.ListTimelineAfter(ctx, coredb.ListTimelineAfterParams{ChatKey: chatKey, SortTs: anchor.SortTs,
			Seq: anchor.Seq, Limit: limit + 1}); err != nil {
			return nil, err
		}
	}
	newerTaken := min(int64(len(newer)), limit-min(int64(len(older)), (limit+1)/2))
	olderTaken := min(int64(len(older)), limit-newerTaken)
	// read is every row read, in time order: the window, from its index from, between its neighbours.
	read := make([]coredb.ListTimelineAtOrBeforeRow, 0, len(older)+len(newer))
	for _, row := range slices.Backward(older) {
		read = append(read, row)
	}
	for _, row := range newer {
		read = append(read, coredb.ListTimelineAtOrBeforeRow(row))
	}
	from := int64(len(older)) - olderTaken
	var replyTo []string
	for _, row := range read[from : from+olderTaken+newerTaken] {
		if row.ReplyTo != "" {
			replyTo = append(replyTo, row.ReplyTo)
		}
	}
	quoted, err := readQuotedParts(ctx, q, chatKey, replyTo)
	if err != nil {
		return nil, err
	}
	rows := make([]*corev1.TimelineRow, olderTaken+newerTaken)
	for i := range rows {
		drawn, err := buildTimelineRow(read, int(from)+i, zone, quoted)
		if err != nil {
			return nil, err
		}
		rows[i] = drawn
	}
	return rows, nil
}

// readQuotedParts returns the parts a reply to each of ids, the network ids a window's replies reply to, may quote, by
// that id and in part order, read in one query for the whole window. An id whose message the chat lacks has none.
func readQuotedParts(ctx context.Context, q *coredb.Queries, chatKey string,
	ids []string) (map[string][]coredb.ListQuotedPartsRow, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	encoded, err := json.Marshal(ids)
	if err != nil {
		return nil, err
	}
	parts, err := q.ListQuotedParts(ctx, coredb.ListQuotedPartsParams{ChatKey: chatKey, Ids: string(encoded)})
	if err != nil {
		return nil, err
	}
	quoted := make(map[string][]coredb.ListQuotedPartsRow, len(ids))
	for _, part := range parts {
		quoted[part.SourceID.String] = append(quoted[part.SourceID.String], part)
	}
	return quoted, nil
}

// formatRowKey returns the key of the message whose rowid this is, in a timeline's rows and as its anchor.
func formatRowKey(rowid int64) string {
	return strconv.FormatInt(rowid, 10)
}

// ParseTimelineRowid is the rowid of the message that a timeline row's key names, as formatRowKey wrote it, and false
// for a key formatRowKey cannot write.
func ParseTimelineRowid(key string) (int64, bool) {
	rowid, err := strconv.ParseInt(key, 10, 64)
	return rowid, err == nil && formatRowKey(rowid) == key
}

// buildTimelineRow returns the message read[i] as the conversation draws it, keyed by its rowid, in its place in its
// run among the rows beside it in zone: with its own line, which the reply strip draws while the user replies to it,
// and its quote, from its copy or quoted, which its bubble draws (buildQuote). Both are buildSummary's line, so a quote
// reads the same in the strip and in the reply once sent. Each is read as the phone holds it now, so an edit, a
// deletion, a new name or a quoted message that arrives late shows in the next pass where buildQuote reads it. The
// store holds no message's reactions yet, and the server sends no memories, so no row has a reaction or a memory mark.
func buildTimelineRow(read []coredb.ListTimelineAtOrBeforeRow, i int, zone *time.Location,
	quoted map[string][]coredb.ListQuotedPartsRow) (*corev1.TimelineRow, error) {
	row := read[i]
	summary, err := buildSummary(row.SenderName, row.FromMe, row.Text, row.MediaJson, row.Deleted)
	if err != nil {
		return nil, err
	}
	quote, err := buildQuote(row, quoted)
	if err != nil {
		return nil, err
	}
	return &corev1.TimelineRow{Key: formatRowKey(row.Rowid), SenderName: findTimelineSenderName(row.SenderName, row.FromMe),
		FromMe: row.FromMe, Text: row.Text, SentAt: timestamppb.New(time.UnixMilli(row.SortTs)), Status: row.Status,
		Quote: quote, Deleted: row.Deleted, Memory: corev1.MemoryMark_MEMORY_MARK_NONE, Summary: summary,
		Run: runPosition(i > 0 && isSameRun(read[i-1], row, zone), i+1 < len(read) && isSameRun(row, read[i+1], zone))}, nil
}

// isSameRun reports whether two rows side by side are in one run, as WhatsApp runs them (C150): one sender sent both,
// by the network's id for them and never their name, which two people may share, on one day in zone.
func isSameRun(a, b coredb.ListTimelineAtOrBeforeRow, zone *time.Location) bool {
	ay, am, ad := time.UnixMilli(a.SortTs).In(zone).Date()
	by, bm, bd := time.UnixMilli(b.SortTs).In(zone).Date()
	return a.Sender == b.Sender && ay == by && am == bm && ad == bd
}

// runPosition is the place in its run of a row that joins the row above it, the one below, both or neither.
func runPosition(above, below bool) corev1.RunPosition {
	switch {
	case above && below:
		return corev1.RunPosition_RUN_POSITION_MIDDLE
	case above:
		return corev1.RunPosition_RUN_POSITION_LAST
	case below:
		return corev1.RunPosition_RUN_POSITION_FIRST
	}
	return corev1.RunPosition_RUN_POSITION_ALONE
}

// buildQuote returns what the bubble of the reply row quotes, as WhatsApp on iOS draws it (C150): none for a reply to
// none or to a message deleted for everyone, as WhatsApp drops that quote; else the copy of its target that the reply
// carried, as sent, whether or not the phone holds the target, so the quote never waits on it; else the part of it that
// quoted holds, as the phone holds it now: the part the reply names, or its first where it names none, as bridgev2's
// GetFirstOrSpecificPartByID finds it; else none, for a target the phone lacks and a reply that carried no copy. A
// reply deleted for everyone replies to none, since DeletePart clears it. Whether WhatsApp shows an edit of the target
// is unobserved, so a copy shows as sent until a device check decides; that case alone would change here.
func buildQuote(row coredb.ListTimelineAtOrBeforeRow,
	quoted map[string][]coredb.ListQuotedPartsRow) (*corev1.TimelineRow_Quote, error) {
	parts := quoted[row.ReplyTo]
	at := 0
	if row.ReplyToPart.Valid {
		at = slices.IndexFunc(parts, func(p coredb.ListQuotedPartsRow) bool { return p.Part == row.ReplyToPart.String })
	}
	held := at >= 0 && at < len(parts)
	var part coredb.ListQuotedPartsRow
	if held {
		part = parts[at]
	}
	carried := row.QuoteSender != "" || row.QuoteFromMe || row.QuoteText != "" || row.QuoteMediaJson != ""
	var summary *corev1.MessageSummary
	var err error
	switch {
	case row.ReplyTo == "" || held && part.Deleted || !carried && !held:
		return &corev1.TimelineRow_Quote{Quote: &corev1.TimelineRow_Quote_Empty_{Empty: &corev1.TimelineRow_Quote_Empty{}}},
			nil
	case carried:
		summary, err = buildSummary(row.QuoteSenderName, row.QuoteFromMe, row.QuoteText, row.QuoteMediaJson, false)
	default:
		summary, err = buildSummary(part.SenderName, part.FromMe, part.Text, part.MediaJson, false)
	}
	if err != nil {
		return nil, err
	}
	return &corev1.TimelineRow_Quote{Quote: &corev1.TimelineRow_Quote_Message_{
		Message: &corev1.TimelineRow_Quote_Message{Summary: summary}}}, nil
}

// findTimelineSenderName is the name a message shows for its sender, as every read that names one gives it: the
// sender's display name, or none for the user's own.
func findTimelineSenderName(name string, fromMe bool) string {
	if fromMe {
		return ""
	}
	return name
}

// CompareTimelineRows orders rows as a chat's timeline does: by sort_ts, then by seq.
func CompareTimelineRows(a, b coredb.Message) int {
	return cmp.Or(cmp.Compare(a.SortTs, b.SortTs), cmp.Compare(a.Seq, b.Seq))
}
