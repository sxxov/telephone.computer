package store

import (
	"cmp"
	"context"
	"database/sql"
	"encoding/json"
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
			position, err := findTimelineAnchor(ctx, q, req.ChatKey, req.AnchorKey)
			if err != nil {
				return nil, time.Time{}, err
			}
			anchor = position
		}
		rows, err := readTimelineWindow(ctx, q, req.ChatKey, *anchor, int64(req.Limit), zone)
		return rows, time.Time{}, err
	}, corev1.NewObserveTimelineResponse, send)
}

// findTimelineAnchor returns where the row keyed anchorKey sits in its chat, or newest when there is no anchor or the
// chat has no such row.
func findTimelineAnchor(ctx context.Context, q *coredb.Queries, chatKey, anchorKey string) (
	*coredb.ReadTimelinePositionRow, error,
) {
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

// readTimelineWindow reads up to limit rows of a chat in time order around anchor, as listTimelineWindow chooses them,
// and builds each as the timeline draws it.
func readTimelineWindow(ctx context.Context, q *coredb.Queries, chatKey string, anchor coredb.ReadTimelinePositionRow,
	limit int64, zone *time.Location) ([]*corev1.TimelineRow, error) {
	read, from, n, err := listTimelineWindow(ctx, q, chatKey, anchor.SortTs, anchor.Seq, limit)
	if err != nil {
		return nil, err
	}
	window := read[from : from+n]
	var replyTo []string
	sourceIDs := make([]string, 0, len(window))
	for _, row := range window {
		if row.ReplyTo != "" {
			replyTo = append(replyTo, row.ReplyTo)
		}
		if row.SourceID.Valid {
			sourceIDs = append(sourceIDs, row.SourceID.String)
		}
	}
	quoted, err := readQuotedParts(ctx, q, chatKey, replyTo)
	if err != nil {
		return nil, err
	}
	reactions, err := readTimelineReactions(ctx, q, chatKey, sourceIDs)
	if err != nil {
		return nil, err
	}
	rows := make([]*corev1.TimelineRow, len(window))
	for i, row := range window {
		drawn, err := buildTimelineRow(read, from+i, zone, quoted, reactions[row.SourceID.String])
		if err != nil {
			return nil, err
		}
		rows[i] = drawn
	}
	return rows, nil
}

// listTimelineWindow reads up to limit rows of a chat in time order around the anchor at (sortTs, seq), newest's for
// the newest rows: about half at or before it and half after, taking more from one side where the other runs out. It
// returns every row read, in time order, and the n rows of the window from index from: the extra row read at each edge
// keeps a window from breaking a run or opening a day mid-chat.
func listTimelineWindow(ctx context.Context, q *coredb.Queries, chatKey string, sortTs, seq, limit int64) (
	read []coredb.ListTimelineAtOrBeforeRow, from, n int, err error,
) {
	older, err := q.ListTimelineAtOrBefore(ctx, coredb.ListTimelineAtOrBeforeParams{ChatKey: chatKey,
		SortTs: sortTs, Seq: seq, Limit: limit + 1})
	if err != nil {
		return nil, 0, 0, err
	}
	var newer []coredb.ListTimelineAfterRow
	if sortTs != newest.SortTs || seq != newest.Seq {
		if newer, err = q.ListTimelineAfter(ctx, coredb.ListTimelineAfterParams{ChatKey: chatKey, SortTs: sortTs,
			Seq: seq, Limit: limit + 1}); err != nil {
			return nil, 0, 0, err
		}
	}
	newerTaken := min(int64(len(newer)), limit-min(int64(len(older)), (limit+1)/2))
	olderTaken := min(int64(len(older)), limit-newerTaken)
	read = make([]coredb.ListTimelineAtOrBeforeRow, 0, len(older)+len(newer))
	for _, row := range slices.Backward(older) {
		read = append(read, row)
	}
	for _, row := range newer {
		read = append(read, coredb.ListTimelineAtOrBeforeRow(row))
	}
	return read, len(older) - int(olderTaken), int(olderTaken + newerTaken), nil
}

func readTimelineReactions(ctx context.Context, q *coredb.Queries, chatKey string,
	ids []string) (map[string][]coredb.ListTimelineReactionsRow, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	encoded, err := json.Marshal(ids)
	if err != nil {
		return nil, err
	}
	groups, err := q.ListTimelineReactions(ctx, coredb.ListTimelineReactionsParams{ChatKey: chatKey, Ids: string(encoded)})
	if err != nil {
		return nil, err
	}
	reactions := make(map[string][]coredb.ListTimelineReactionsRow)
	for _, group := range groups {
		reactions[group.SourceID] = append(reactions[group.SourceID], group)
	}
	steps, single, err := readReactionSteps(ctx, q, chatKey)
	if err != nil {
		return nil, err
	}
	for _, id := range ids {
		if steps[id] != nil {
			reactions[id] = applyReactionSteps(reactions[id], id, steps[id], single)
		}
	}
	return reactions, nil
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

// FormatTimelineKey returns the key of the message whose rowid this is, in a timeline's rows, as its anchor, and as a
// send answers the row it wrote.
func FormatTimelineKey(rowid int64) string {
	return strconv.FormatInt(rowid, 10)
}

// ParseTimelineRowid is the rowid of the message that a timeline row's key names, as FormatTimelineKey wrote it, and
// false for a key FormatTimelineKey cannot write.
func ParseTimelineRowid(key string) (int64, bool) {
	rowid, err := strconv.ParseInt(key, 10, 64)
	return rowid, err == nil && FormatTimelineKey(rowid) == key
}

// The reply strip and bubble use the same summary format so a quote reads the same before and after the reply is sent.
func buildTimelineRow(read []coredb.ListTimelineAtOrBeforeRow, i int, zone *time.Location,
	quoted map[string][]coredb.ListQuotedPartsRow, groups []coredb.ListTimelineReactionsRow) (*corev1.TimelineRow, error) {
	row := read[i]
	summary, err := buildSummary(row.SenderName, row.FromMe, row.Text, row.MediaJson, row.Deleted)
	if err != nil {
		return nil, err
	}
	summary.Kind = row.Kind
	quote, err := buildQuote(row, quoted)
	if err != nil {
		return nil, err
	}
	var reactions []*corev1.TimelineRow_Reaction
	for _, group := range groups {
		reactions = append(reactions, &corev1.TimelineRow_Reaction{
			Emoji: group.Emoji, Count: uint32(group.Count), Mine: group.Mine,
		})
	}
	// The app words a call in the timeline; the row keeps upstream's English only for the inbox's preview and a quote.
	text := row.Text
	if row.Kind == corev1.RowKind_ROW_KIND_CALL {
		text = ""
	}
	return &corev1.TimelineRow{
		Key:        FormatTimelineKey(row.Rowid),
		SenderName: findTimelineSenderName(row.SenderName, row.FromMe),
		FromMe:     row.FromMe,
		Text:       text,
		SentAt:     timestamppb.New(time.UnixMilli(row.SortTs)),
		Status:     row.Status,
		Quote:      quote,
		Reactions:  reactions,
		Edited:     row.EditedTs != 0,
		Deleted:    row.Deleted,
		Memory:     corev1.MemoryMark_MEMORY_MARK_NONE,
		Summary:    summary,
		OpensDay:   i == 0 || !isSameDay(read[i-1].SortTs, row.SortTs, zone),
		Kind:       row.Kind,
		Call:       summary.Call,
		Run: classifyRunPosition(
			i > 0 && isSameRun(read[i-1], row, zone),
			i+1 < len(read) && isSameRun(row, read[i+1], zone),
		),
	}, nil
}

// WhatsApp can alternate between the phone number and LID for the same account. Other participants can share a
// display name, so their runs use their network ID.
func isSameRun(a, b coredb.ListTimelineAtOrBeforeRow, zone *time.Location) bool {
	return (a.FromMe && b.FromMe || a.Sender == b.Sender) && isSameDay(a.SortTs, b.SortTs, zone)
}

func isSameDay(a, b int64, zone *time.Location) bool {
	ay, am, ad := time.UnixMilli(a).In(zone).Date()
	by, bm, bd := time.UnixMilli(b).In(zone).Date()
	return ay == by && am == bm && ad == bd
}

func classifyRunPosition(above, below bool) corev1.RunPosition {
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
// reply deleted for everyone replies to none, since MarkPartDeleted clears it. A copy shows as sent even once its
// target is edited, since whether WhatsApp shows the edit is unobserved. A copy is a message's: the row keeps no kind
// for it, and a person replies only to what someone wrote.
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
	kind := corev1.RowKind_ROW_KIND_MESSAGE
	switch {
	case row.ReplyTo == "" || held && part.Deleted || !carried && !held:
		return &corev1.TimelineRow_Quote{Quote: &corev1.TimelineRow_Quote_Empty_{Empty: &corev1.TimelineRow_Quote_Empty{}}},
			nil
	case carried:
		summary, err = buildSummary(row.QuoteSenderName, row.QuoteFromMe, row.QuoteText, row.QuoteMediaJson, false)
	default:
		summary, err = buildSummary(part.SenderName, part.FromMe, part.Text, part.MediaJson, false)
		kind = part.Kind
	}
	if err != nil {
		return nil, err
	}
	summary.Kind = kind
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
