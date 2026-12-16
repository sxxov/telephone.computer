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

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// newest is a position after every row, so the rows at or before it are a chat's newest.
var newest = coredb.ReadTimelinePositionRow{SortTs: math.MaxInt64, Seq: math.MaxInt64}

// ObserveTimeline streams the window of a chat's timeline that req names, as ChatService.ObserveTimeline does: up to
// req.Limit rows in time order, the newest or those around the anchor row, as a snapshot and then keyed changes, each
// flagged message with the suggestions of the Space req views the chat in (readTimelineSuggestions). An anchored window
// stays where the anchor was when it opened, even if the anchor goes; an anchor the chat lacks opens the newest rows.
// zone is the device's time zone, where a run's day ends. Only a write changes a timeline's rows, and the clock only
// as the viewed Space's paid period ends, which ends its skeletons.
func (s *Store) ObserveTimeline(ctx context.Context, req *corev1.ObserveTimelineRequest, zone *time.Location,
	send func(*corev1.ObserveTimelineResponse) error) error {
	var anchor *coredb.ReadTimelinePositionRow
	return Observe(ctx, s, func(ctx context.Context, q *coredb.Queries, now time.Time) ([]*corev1.TimelineRow,
		time.Time, error) {
		if anchor == nil {
			position, err := findTimelineAnchor(ctx, q, req.ChatKey, req.AnchorKey)
			if err != nil {
				return nil, time.Time{}, err
			}
			anchor = position
		}
		return readTimelineWindow(ctx, q, timelineView{chatKey: req.ChatKey, spaceKey: req.SpaceKey, zone: zone,
			now: now}, *anchor, int64(req.Limit))
	}, corev1.NewObserveTimelineResponse, send)
}

// timelineView is where a timeline is read from: the chat, the Space it is viewed in ("" for All), the device's time
// zone, where a run's day ends, and the instant of the read.
type timelineView struct {
	chatKey, spaceKey string
	zone              *time.Location
	now               time.Time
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

// readTimelineWindow reads up to limit rows of view's chat in time order around anchor, as listTimelineWindow chooses
// them, and builds each as the timeline draws it, a flagged message's last row with its suggestions and its real reply
// (readTimelineSuggestions). It returns the next instant the rows change by the clock alone, zero for none.
func readTimelineWindow(ctx context.Context, q *coredb.Queries, view timelineView, anchor coredb.ReadTimelinePositionRow,
	limit int64) ([]*corev1.TimelineRow, time.Time, error) {
	chatKey, zone := view.chatKey, view.zone
	read, from, n, err := listTimelineWindow(ctx, q, chatKey, anchor.SortTs, anchor.Seq, limit)
	if err != nil {
		return nil, time.Time{}, err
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
		return nil, time.Time{}, err
	}
	reactions, err := readTimelineReactions(ctx, q, chatKey, sourceIDs)
	if err != nil {
		return nil, time.Time{}, err
	}
	suggested, changes, err := readTimelineSuggestions(ctx, q, view, window)
	if err != nil {
		return nil, time.Time{}, err
	}
	rows := make([]*corev1.TimelineRow, len(window))
	for i, row := range window {
		drawn, err := buildTimelineRow(read, from+i, zone, quoted, reactions[row.SourceID.String])
		if err != nil {
			return nil, time.Time{}, err
		}
		// A message of several parts carries its suggestions once, under its last part.
		if suggestions := suggested[row.SourceID.String]; suggestions != nil && !slices.ContainsFunc(window[i+1:],
			func(later coredb.ListTimelineAtOrBeforeRow) bool { return later.SourceID == row.SourceID }) {
			drawn.Suggestions = suggestions
			if drawn.RealReply, err = findRealReply(read, row.SourceID.String); err != nil {
				return nil, time.Time{}, err
			}
		}
		rows[i] = drawn
	}
	return rows, changes, nil
}

// readTimelineSuggestions returns what the flagged messages of window show of their suggestions in view's Space, by
// network id, and the next instant that changes by the clock alone, zero for none. A message is flagged when the
// server said it needs a reply (reply_flag), among those a reply could answer (isReplyTarget).
// The Space is the one view names, or, for All, the first holding the chat that the held state shows paid for (C48),
// and when none is, the first in the state's order whose options the phone holds for the message (Spaces.FindViewSpace);
// a view that does not hold the chat shows none. A message shows:
//   - Ready, with the Space's options and its name, when the phone holds them, even beside a none mark that a later
//     Get's answer outlived;
//   - Arriving while the Space is paid for and the message is a miss (ListReplyMisses), which the core generates;
//   - nothing otherwise: refused, failed or answered none (its none mark), answered by the user, or in a Space the
//     state shows unpaid, for which nothing is asked (C153), so no skeleton stands with nothing coming.
//
// It reads the held state only for a window holding a flagged message, so a chat with none costs one query.
func readTimelineSuggestions(ctx context.Context, q *coredb.Queries, view timelineView,
	window []coredb.ListTimelineAtOrBeforeRow) (map[string]*corev1.TimelineRow_Suggestions, time.Time, error) {
	if flagged, err := q.HoldsReplyFlags(ctx, view.chatKey); err != nil || !flagged {
		return nil, time.Time{}, err
	}
	var ids []string
	for _, row := range window {
		if isReplyTarget(row) {
			ids = append(ids, row.SourceID.String)
		}
	}
	if len(ids) == 0 {
		return nil, time.Time{}, nil
	}
	encoded, err := json.Marshal(ids)
	if err != nil {
		return nil, time.Time{}, err
	}
	flags, err := q.ListWindowReplyFlags(ctx, coredb.ListWindowReplyFlagsParams{ChatKey: view.chatKey,
		Ids: string(encoded)})
	if err != nil || len(flags) == 0 {
		return nil, time.Time{}, err
	}
	state, _, err := ReadHeldState(ctx, q)
	if err != nil {
		return nil, time.Time{}, err
	}
	spaces := NewSpaces(state)
	space := spaces.FindViewSpace(view.spaceKey, view.chatKey, view.now)
	if !space.Holds {
		return nil, time.Time{}, nil
	}
	drawn := []SpaceRef{space.SpaceRef}
	if view.spaceKey == "" && !space.Paid {
		drawn = spaces.ListHolding(view.chatKey)
	}
	chatID := flags[0].ChatID
	flagged := make([]string, len(flags))
	for i, flag := range flags {
		flagged[i] = flag.MessageID
	}
	if encoded, err = json.Marshal(flagged); err != nil {
		return nil, time.Time{}, err
	}
	held, err := q.ListWindowReplyOptions(ctx, coredb.ListWindowReplyOptionsParams{ChatID: chatID,
		Ids: string(encoded)})
	if err != nil {
		return nil, time.Time{}, err
	}
	var misses []string
	if space.Paid {
		if misses, err = q.ListReplyMisses(ctx, coredb.ListReplyMissesParams{ChatID: chatID, Ids: string(encoded),
			SpaceID: space.Key}); err != nil {
			return nil, time.Time{}, err
		}
	}
	suggested := make(map[string]*corev1.TimelineRow_Suggestions, len(flagged))
	for _, id := range flagged {
		suggestions, err := buildTimelineSuggestions(id, drawn, held, slices.Contains(misses, id))
		if err != nil {
			return nil, time.Time{}, err
		}
		if suggestions != nil {
			suggested[id] = suggestions
		}
	}
	return suggested, space.Until, nil
}

// buildTimelineSuggestions returns the suggestions the flagged message id shows (readTimelineSuggestions): Ready with
// the options held for it of the first of drawn that holds any, else Arriving for a miss, else none.
func buildTimelineSuggestions(id string, drawn []SpaceRef, held []coredb.ListWindowReplyOptionsRow, miss bool) (
	*corev1.TimelineRow_Suggestions, error,
) {
	for _, space := range drawn {
		i := slices.IndexFunc(held, func(row coredb.ListWindowReplyOptionsRow) bool {
			return row.MessageID == id && row.SpaceID == space.Key
		})
		if i < 0 {
			continue
		}
		var answered apiv1.FlaggedMessage
		if err := proto.Unmarshal(held[i].Options, &answered); err != nil {
			return nil, err
		}
		options := make([]*corev1.ReplyOption, len(answered.GetOptions()))
		for j, option := range answered.GetOptions() {
			options[j] = BuildReplyOption(option.GetText(), option.GetMemoryIds(), space.Name)
		}
		return &corev1.TimelineRow_Suggestions{State: &corev1.TimelineRow_Suggestions_Ready_{
			Ready: &corev1.TimelineRow_Suggestions_Ready{Options: options}}}, nil
	}
	if miss {
		return &corev1.TimelineRow_Suggestions{State: &corev1.TimelineRow_Suggestions_Arriving_{
			Arriving: &corev1.TimelineRow_Suggestions_Arriving{}}}, nil
	}
	return nil, nil
}

// findRealReply returns the newest of read that replies to the message id and is not deleted, as a reply quotes it
// (SU-1: a real reply is one the source links), or nil when read holds none.
func findRealReply(read []coredb.ListTimelineAtOrBeforeRow, id string) (*corev1.MessageSummary, error) {
	for _, row := range slices.Backward(read) {
		if row.ReplyTo == id && !row.Deleted {
			return buildRowSummary(row)
		}
	}
	return nil, nil
}

// buildRowSummary returns row in one line, as its own summary and a real reply to it draw it.
func buildRowSummary(row coredb.ListTimelineAtOrBeforeRow) (*corev1.MessageSummary, error) {
	summary, err := buildSummary(row.SenderName, row.FromMe, row.Text, row.MediaJson, row.Deleted)
	if err != nil {
		return nil, err
	}
	summary.Kind = row.Kind
	return summary, nil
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
	summary, err := buildRowSummary(row)
	if err != nil {
		return nil, err
	}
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
