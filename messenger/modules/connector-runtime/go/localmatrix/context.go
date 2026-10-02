package localmatrix

import (
	"context"
	"database/sql"
	"errors"
	"sort"
	"strings"
	"time"
	"unicode/utf8"
)

const MaxContextItems = 16

var ErrLocalContext = errors.New("local context unavailable")

type ContextSource struct {
	MessageID  string
	PartID     *string
	RevisionID *string
}

type ContextScope struct {
	Network         string
	AccountID       string
	PortalID        string
	ThroughSequence *int64
}

type ContextQuery interface{ contextQuery() }
type ContextIDsQuery struct {
	ContextScope
	Sources []ContextSource
}
type ContextNeighborsQuery struct {
	ContextScope
	Anchor         ContextSource
	Direction      string
	Limit          int
	CursorSequence *int64
}
type ContextOffsetQuery struct {
	ContextScope
	Anchor         ContextSource
	Offset, Limit  int
	CursorSequence *int64
}
type ContextTimeCursor struct {
	SourceTimeOrder            string
	Sequence                   int64
	FromInclusive, ToExclusive string
}
type ContextTimeRangeQuery struct {
	ContextScope
	FromInclusive, ToExclusive time.Time
	Limit                      int
	Cursor                     *ContextTimeCursor
}

func (ContextIDsQuery) contextQuery()       {}
func (ContextNeighborsQuery) contextQuery() {}
func (ContextOffsetQuery) contextQuery()    {}
func (ContextTimeRangeQuery) contextQuery() {}

type ContextRow struct {
	RowKind         string
	Message         LocalMessage
	MediaPresent    bool
	SourceTimeOrder string
}
type ContextIDItem struct {
	Requested ContextSource
	Status    string
	Row       *ContextRow
}
type ContextResult interface{ contextResult() }
type ContextIDsResult struct {
	ThroughSequence int64
	Items           []ContextIDItem
}
type ContextNeighborsResult struct {
	ThroughSequence    int64
	Rows               []ContextRow
	NextCursorSequence *int64
}
type ContextFailureResult struct{ Status string }
type ContextTimeRangeResult struct {
	ThroughSequence int64
	Rows            []ContextRow
	NextCursor      *ContextTimeCursor
}

func (ContextIDsResult) contextResult()       {}
func (ContextNeighborsResult) contextResult() {}
func (ContextFailureResult) contextResult()   {}
func (ContextTimeRangeResult) contextResult() {}

func validContextString(value string, empty bool) bool {
	return (empty || value != "") && len(value) <= 256 && utf8.ValidString(value) && !strings.ContainsRune(value, '\x00')
}
func (source ContextSource) valid() bool {
	return validContextString(source.MessageID, false) &&
		(source.PartID == nil || validContextString(*source.PartID, true)) &&
		(source.RevisionID == nil || validContextString(*source.RevisionID, false))
}

// ReadLocalContext freezes append membership only; same-sequence metadata may enrich.
func (store *Store) ReadLocalContext(ctx context.Context, query ContextQuery) (ContextResult, error) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	var scope ContextScope
	switch input := query.(type) {
	case ContextIDsQuery:
		scope = input.ContextScope
		if len(input.Sources) < 1 || len(input.Sources) > MaxContextItems {
			return nil, ErrLocalContext
		}
		for _, source := range input.Sources {
			if !source.valid() {
				return nil, ErrLocalContext
			}
		}
	case ContextNeighborsQuery:
		scope = input.ContextScope
		if !input.Anchor.valid() || input.Limit < 1 || input.Limit > MaxContextItems ||
			(input.Direction != "before" && input.Direction != "after") ||
			(input.CursorSequence == nil) != (scope.ThroughSequence == nil) ||
			(input.CursorSequence != nil && *input.CursorSequence <= 0) {
			return nil, ErrLocalContext
		}
	case ContextOffsetQuery:
		scope = input.ContextScope
		if !input.Anchor.valid() || input.Offset == 0 || input.Offset < -16 || input.Offset > 16 || input.Limit < 1 || input.Limit > 16 ||
			(input.CursorSequence == nil) != (scope.ThroughSequence == nil) || (input.CursorSequence != nil && *input.CursorSequence <= 0) {
			return nil, ErrLocalContext
		}
	case ContextTimeRangeQuery:
		scope = input.ContextScope
		from, fromValid := contextTimeOrder(input.FromInclusive)
		to, toValid := contextTimeOrder(input.ToExclusive)
		if !fromValid || !toValid || from >= to || input.ToExclusive.Sub(input.FromInclusive) > 31*24*time.Hour || input.Limit < 1 || input.Limit > 16 ||
			(input.Cursor == nil) != (scope.ThroughSequence == nil) {
			return nil, ErrLocalContext
		}
		if cursor := input.Cursor; cursor != nil && (cursor.Sequence <= 0 || cursor.FromInclusive != from || cursor.ToExclusive != to ||
			cursor.SourceTimeOrder < from || cursor.SourceTimeOrder >= to || !validContextTimeOrder(cursor.SourceTimeOrder)) {
			return nil, ErrLocalContext
		}
	default:
		return nil, ErrLocalContext
	}
	if (scope.Network != "whatsapp" && scope.Network != "instagram" && scope.Network != "facebook_messenger") ||
		!validContextString(scope.AccountID, false) || !validContextString(scope.PortalID, false) ||
		(scope.ThroughSequence != nil && *scope.ThroughSequence < 0) {
		return nil, ErrLocalContext
	}
	txn, err := store.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return nil, ErrLocalContext
	}
	defer txn.Rollback()
	for _, table := range []string{"local_event", "local_message_removal"} {
		for _, op := range []string{"<", ">"} {
			var foreign bool
			err = txn.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM `+table+`
 WHERE network=? AND account_id=? AND portal_id=? AND receiver_id`+op+`? LIMIT 1)`, scope.Network, scope.AccountID, scope.PortalID, scope.AccountID).Scan(&foreign)
			if err != nil || foreign {
				return nil, ErrLocalContext
			}
		}
	}
	var high int64
	var highs [2]int64
	for index, table := range []string{"local_event", "local_message_removal"} {
		err = txn.QueryRowContext(ctx, `SELECT sequence FROM `+table+` INDEXED BY `+table+`_chat_sequence WHERE network=? AND account_id=? AND portal_id=? AND receiver_id=? ORDER BY sequence DESC LIMIT 1`, scope.Network, scope.AccountID, scope.PortalID, scope.AccountID).Scan(&highs[index])
		if errors.Is(err, sql.ErrNoRows) {
			continue
		}
		if err != nil || highs[index] <= 0 {
			return nil, ErrLocalContext
		}
		high = max(high, highs[index])
	}
	if high != 0 && highs[0] == highs[1] {
		return nil, ErrLocalContext
	}
	var result ContextResult
	if scope.ThroughSequence != nil && *scope.ThroughSequence != high {
		result = ContextFailureResult{Status: "changed"}
	} else {
		switch input := query.(type) {
		case ContextIDsQuery:
			items := make([]ContextIDItem, 0, len(input.Sources))
			for _, source := range input.Sources {
				item, readErr := readContextID(ctx, txn, scope, source, true)
				if readErr != nil {
					return nil, readErr
				}
				items = append(items, item)
			}
			result = ContextIDsResult{high, items}
		case ContextNeighborsQuery, ContextOffsetQuery:
			result, err = readContextObservationPage(ctx, txn, input, high)
			if err != nil {
				return nil, err
			}
		case ContextTimeRangeQuery:
			result, err = readContextTimeRange(ctx, txn, input, high)
			if err != nil {
				return nil, err
			}
		}
	}
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	if txn.Commit() != nil {
		return nil, ErrLocalContext
	}
	return result, nil
}

const contextEventColumns = `sequence,
 CASE WHEN typeof(event_id)='text' AND length(CAST(event_id AS BLOB)) BETWEEN 1 AND 256 THEN event_id END,
 CASE WHEN typeof(message_id)='text' AND length(CAST(message_id AS BLOB)) BETWEEN 1 AND 256 THEN message_id END,
 CASE WHEN typeof(part_id)='text' AND length(CAST(part_id AS BLOB))<=256 THEN part_id END,
 CASE WHEN typeof(revision_id)='text' AND length(CAST(revision_id AS BLOB))<=256 THEN revision_id END,
 CASE WHEN observed_at IS NOT NULL AND (typeof(observed_at)!='text' OR length(CAST(observed_at AS BLOB))>64) THEN 1
 WHEN context_removed=0 AND ((original_message_at IS NOT NULL AND (typeof(original_message_at)!='text' OR length(CAST(original_message_at AS BLOB))>64))
 OR (reply_to_part_id IS NOT NULL AND (typeof(reply_to_part_id)!='text' OR length(CAST(reply_to_part_id AS BLOB))>256))) THEN 1 ELSE 0 END,
 CASE WHEN typeof(observed_at)='text' AND length(CAST(observed_at AS BLOB))<=64 THEN observed_at END,
 context_removed,
 CASE WHEN context_removed=0 AND typeof(source_time)='text' AND length(CAST(source_time AS BLOB))<=64 THEN source_time END,
 CASE WHEN context_removed=0 AND typeof(original_message_at)='text' AND length(CAST(original_message_at AS BLOB))<=64 THEN original_message_at END,
 CASE WHEN context_removed=0 AND typeof(text)='text' AND length(CAST(text AS BLOB))<=32000 THEN text END,
 CASE WHEN context_removed=0 AND typeof(reply_to_id)='text' AND length(CAST(reply_to_id AS BLOB))<=256 THEN reply_to_id END,
 CASE WHEN context_removed=0 AND typeof(reply_to_part_id)='text' AND length(CAST(reply_to_part_id AS BLOB))<=256 THEN reply_to_part_id END,
 CASE WHEN context_removed=1 THEN 0 WHEN typeof(media_handle)='text' THEN length(CAST(media_handle AS BLOB))>0 END`

func contextEventSQL(table, predicate string) string {
	return `SELECT ` + contextEventColumns + ` FROM (SELECT *, EXISTS(SELECT 1 FROM local_message_removal AS removal
 WHERE removal.network=local_event.network AND removal.account_id=local_event.account_id
 AND removal.portal_id=local_event.portal_id AND removal.receiver_id=local_event.receiver_id
 AND removal.message_id=local_event.message_id) AS context_removed FROM ` + table + ` WHERE ` + predicate + `)`
}

const contextRemovalColumns = `sequence,
 CASE WHEN typeof(event_id)='text' AND length(CAST(event_id AS BLOB)) BETWEEN 1 AND 256 THEN event_id END,
 CASE WHEN typeof(message_id)='text' AND length(CAST(message_id AS BLOB)) BETWEEN 1 AND 256 THEN message_id END,
 CASE WHEN typeof(observed_at)='text' AND length(CAST(observed_at AS BLOB))<=64 THEN observed_at END`
const contextChatPredicate = `network=? AND account_id=? AND portal_id=? AND receiver_id=?`

func scanContextEvent(scanner interface{ Scan(...any) error }, scope ContextScope) (ContextRow, bool, error) {
	row := ContextRow{RowKind: "event", Message: LocalMessage{InboundMessage: InboundMessage{Network: scope.Network, AccountID: scope.AccountID, PortalID: scope.PortalID, ReceiverID: scope.AccountID}}}
	var eventID, messageID, part, revision, observed, sourceTime, original, text, reply, replyPart sql.NullString
	var media sql.NullBool
	var invalid int
	err := scanner.Scan(&row.Message.Sequence, &eventID, &messageID, &part, &revision, &invalid, &observed, &row.Message.Removed, &sourceTime, &original, &text, &reply, &replyPart, &media)
	if err != nil {
		return row, false, err
	}
	if invalid != 0 || row.Message.Sequence <= 0 || !eventID.Valid || !messageID.Valid || !part.Valid || !revision.Valid ||
		!validContextString(eventID.String, false) || !validContextString(messageID.String, false) ||
		!validContextString(part.String, true) || !validContextString(revision.String, true) {
		return row, false, nil
	}
	row.Message.EventID = eventID.String
	row.Message.MessageID, row.Message.PartID, row.Message.RevisionID = messageID.String, part.String, revision.String
	if observed.Valid {
		if !canonicalUploadInstant(observed.String) {
			return row, false, nil
		}
		parsed, _ := time.Parse(time.RFC3339Nano, observed.String)
		row.Message.ObservedAt = &parsed
	}
	if row.Message.Removed {
		return row, true, nil
	}
	if !sourceTime.Valid || !canonicalUploadInstant(sourceTime.String) || !text.Valid ||
		!utf8.ValidString(text.String) || strings.ContainsRune(text.String, '\x00') || !reply.Valid || !media.Valid ||
		!validContextString(reply.String, true) || (replyPart.Valid && !validContextString(replyPart.String, true)) ||
		(reply.String == "" && replyPart.Valid) {
		return row, false, nil
	}
	row.Message.SourceTime, _ = time.Parse(time.RFC3339Nano, sourceTime.String)
	if original.Valid {
		if !canonicalUploadInstant(original.String) {
			return row, false, nil
		}
		parsed, _ := time.Parse(time.RFC3339Nano, original.String)
		row.Message.OriginalMessageAt = &parsed
	}
	row.Message.Text, row.Message.ReplyToID = text.String, reply.String
	if replyPart.Valid {
		row.Message.ReplyToPartID = &replyPart.String
	}
	row.MediaPresent = media.Bool
	return row, true, nil
}

func scanContextRemoval(scanner interface{ Scan(...any) error }, scope ContextScope) (ContextRow, bool, error) {
	row := ContextRow{RowKind: "removal", Message: LocalMessage{Removed: true, InboundMessage: InboundMessage{Network: scope.Network, AccountID: scope.AccountID, PortalID: scope.PortalID, ReceiverID: scope.AccountID}}}
	var eventID, messageID, observed sql.NullString
	err := scanner.Scan(&row.Message.Sequence, &eventID, &messageID, &observed)
	if err != nil {
		return row, false, err
	}
	if row.Message.Sequence <= 0 || !eventID.Valid || !messageID.Valid || !observed.Valid ||
		!validContextString(eventID.String, false) || !validContextString(messageID.String, false) || !canonicalUploadInstant(observed.String) {
		return row, false, nil
	}
	row.Message.EventID, row.Message.MessageID = eventID.String, messageID.String
	parsed, _ := time.Parse(time.RFC3339Nano, observed.String)
	row.Message.ObservedAt = &parsed
	return row, true, nil
}

func verifyContextRow(ctx context.Context, txn *sql.Tx, scope ContextScope, row ContextRow) error {
	table := "local_message_removal"
	if row.RowKind == "removal" {
		table = "local_event"
	}
	var collision bool
	err := txn.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM `+table+` WHERE `+contextChatPredicate+` AND sequence=?)`, scope.Network, scope.AccountID, scope.PortalID, scope.AccountID, row.Message.Sequence).Scan(&collision)
	if err != nil || collision {
		return ErrLocalContext
	}
	if row.RowKind == "event" && (row.Message.RevisionID == "" || row.Message.RevisionID == "0") {
		other := "0"
		if row.Message.RevisionID == "0" {
			other = ""
		}
		var ambiguous bool
		err = txn.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM local_event WHERE `+contextChatPredicate+` AND message_id=? AND part_id=? AND revision_id=?)`, scope.Network, scope.AccountID, scope.PortalID, scope.AccountID, row.Message.MessageID, row.Message.PartID, other).Scan(&ambiguous)
		if err != nil || ambiguous {
			return ErrLocalContext
		}
	}
	return nil
}

func readContextID(ctx context.Context, txn *sql.Tx, scope ContextScope, source ContextSource, coveringRemoval bool) (ContextIDItem, error) {
	item := ContextIDItem{Requested: source, Status: "unavailable"}
	if source.PartID == nil || (source.RevisionID != nil && *source.RevisionID == "0") {
		return item, nil
	}
	revisions := []string{"", "0"}
	if source.RevisionID != nil {
		revisions = []string{*source.RevisionID}
	}
	var found []ContextRow
	invalid := false
	for _, revision := range revisions {
		row, valid, err := scanContextEvent(txn.QueryRowContext(ctx, contextEventSQL("local_event", contextChatPredicate+` AND message_id=? AND part_id=? AND revision_id=?`), scope.Network, scope.AccountID, scope.PortalID, scope.AccountID, source.MessageID, *source.PartID, revision), scope)
		if errors.Is(err, sql.ErrNoRows) {
			continue
		}
		if err != nil {
			return item, ErrLocalContext
		}
		found = append(found, row)
		invalid = invalid || !valid
	}
	if len(found) > 1 {
		item.Status = "ambiguous"
		return item, nil
	}
	if invalid {
		return item, nil
	}
	if len(found) == 1 {
		if verifyContextRow(ctx, txn, scope, found[0]) != nil {
			return item, ErrLocalContext
		}
		item.Status = "found"
		if found[0].Message.Removed {
			item.Status = "deleted"
		}
		item.Row = &found[0]
		return item, nil
	}
	item.Status = "missing"
	if !coveringRemoval {
		return item, nil
	}
	row, valid, err := scanContextRemoval(txn.QueryRowContext(ctx, `SELECT `+contextRemovalColumns+` FROM local_message_removal WHERE `+contextChatPredicate+` AND message_id=?`, scope.Network, scope.AccountID, scope.PortalID, scope.AccountID, source.MessageID), scope)
	if errors.Is(err, sql.ErrNoRows) {
		return item, nil
	}
	if err != nil {
		return item, ErrLocalContext
	}
	if !valid {
		item.Status = "unavailable"
		return item, nil
	}
	if verifyContextRow(ctx, txn, scope, row) != nil {
		return item, ErrLocalContext
	}
	item.Status, item.Row = "deleted", &row
	return item, nil
}

func readContextObservationPage(ctx context.Context, txn *sql.Tx, query ContextQuery, high int64) (ContextResult, error) {
	var input ContextNeighborsQuery
	var offset int
	switch proposed := query.(type) {
	case ContextNeighborsQuery:
		input = proposed
	case ContextOffsetQuery:
		offset = proposed.Offset
		direction := "after"
		if offset < 0 {
			direction = "before"
		}
		input = ContextNeighborsQuery{proposed.ContextScope, proposed.Anchor, direction, proposed.Limit, proposed.CursorSequence}
	default:
		return nil, ErrLocalContext
	}
	anchor, err := readContextID(ctx, txn, input.ContextScope, input.Anchor, false)
	if err != nil {
		return nil, err
	}
	if anchor.Row == nil || anchor.Row.RowKind != "event" || (offset != 0 && anchor.Row.Message.Removed) {
		return ContextFailureResult{Status: "anchor_missing"}, nil
	}
	anchorSequence := anchor.Row.Message.Sequence
	cursor := anchorSequence
	if input.CursorSequence != nil {
		cursor = *input.CursorSequence
		if cursor > high || (input.Direction == "before" && cursor >= anchorSequence) || (input.Direction == "after" && cursor <= anchorSequence) {
			return nil, ErrLocalContext
		}
		var matches int
		for _, table := range []string{"local_event", "local_message_removal"} {
			var exists bool
			err = txn.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM `+table+` WHERE `+contextChatPredicate+` AND sequence=?)`, input.Network, input.AccountID, input.PortalID, input.AccountID, cursor).Scan(&exists)
			if err != nil {
				return nil, ErrLocalContext
			}
			if exists {
				matches++
			}
		}
		if matches != 1 {
			return nil, ErrLocalContext
		}
	}
	op, order := "<", "DESC"
	if input.Direction == "after" {
		op, order = ">", "ASC"
	}
	predicate := contextChatPredicate + ` AND sequence` + op + `? AND sequence<=? ORDER BY sequence ` + order + ` LIMIT ?`
	skip := 0
	if offset != 0 && input.CursorSequence == nil {
		if offset < 0 {
			skip = -offset - 1
		} else {
			skip = offset - 1
		}
	}
	bound := skip + input.Limit + 1
	candidates := make([]ContextRow, 0, 2*bound)
	for _, kind := range []string{"event", "removal"} {
		query := contextEventSQL("local_event INDEXED BY local_event_chat_sequence", predicate)
		if kind == "removal" {
			query = `SELECT ` + contextRemovalColumns + ` FROM local_message_removal INDEXED BY local_message_removal_chat_sequence WHERE ` + predicate
		}
		rows, queryErr := txn.QueryContext(ctx, query, input.Network, input.AccountID, input.PortalID, input.AccountID, cursor, high, bound)
		if queryErr != nil {
			return nil, ErrLocalContext
		}
		for rows.Next() {
			var row ContextRow
			var valid bool
			var scanErr error
			if kind == "event" {
				row, valid, scanErr = scanContextEvent(rows, input.ContextScope)
			} else {
				row, valid, scanErr = scanContextRemoval(rows, input.ContextScope)
			}
			if scanErr != nil || !valid {
				rows.Close()
				return nil, ErrLocalContext
			}
			candidates = append(candidates, row)
		}
		if rows.Err() != nil {
			rows.Close()
			return nil, ErrLocalContext
		}
		if rows.Close() != nil {
			return nil, ErrLocalContext
		}
	}
	for _, row := range candidates {
		if verifyContextRow(ctx, txn, input.ContextScope, row) != nil {
			return nil, ErrLocalContext
		}
	}
	sort.Slice(candidates, func(i, j int) bool {
		if input.Direction == "before" {
			return candidates[i].Message.Sequence > candidates[j].Message.Sequence
		}
		return candidates[i].Message.Sequence < candidates[j].Message.Sequence
	})
	for i := 1; i < len(candidates); i++ {
		if candidates[i-1].Message.Sequence == candidates[i].Message.Sequence {
			return nil, ErrLocalContext
		}
	}
	if offset != 0 && input.CursorSequence == nil && len(candidates) <= skip {
		return ContextFailureResult{Status: "offset_unavailable"}, nil
	}
	candidates = candidates[skip:]
	result := ContextNeighborsResult{ThroughSequence: high, Rows: candidates[:min(input.Limit, len(candidates))]}
	if len(candidates) > input.Limit {
		last := result.Rows[len(result.Rows)-1].Message.Sequence
		result.NextCursorSequence = &last
	}
	return result, nil
}

func validContextTimeOrder(value string) bool {
	if len(value) != 30 {
		return false
	}
	instant, err := time.Parse("2006-01-02T15:04:05.000000000Z", value)
	return err == nil && instant.Year() >= 1 && instant.Year() <= 9999 && instant.UTC().Format("2006-01-02T15:04:05.000000000Z") == value
}

func readContextTimeRange(ctx context.Context, txn *sql.Tx, input ContextTimeRangeQuery, high int64) (ContextResult, error) {
	var target, cursor int64
	if err := txn.QueryRowContext(ctx, `SELECT target_sequence,cursor_sequence FROM local_context_time_index_progress WHERE id=1`).Scan(&target, &cursor); err != nil || cursor < 0 || target < cursor {
		return nil, ErrLocalContext
	}
	if cursor < target {
		return ContextFailureResult{Status: "index_incomplete"}, nil
	}
	var invalid bool
	if err := txn.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM local_context_time_index INDEXED BY local_context_time_chat_order WHERE `+contextChatPredicate+` AND valid=0 LIMIT 1)`, input.Network, input.AccountID, input.PortalID, input.AccountID).Scan(&invalid); err != nil {
		return nil, ErrLocalContext
	}
	if invalid {
		return ContextFailureResult{Status: "source_time_unavailable"}, nil
	}
	from, _ := contextTimeOrder(input.FromInclusive)
	to, _ := contextTimeOrder(input.ToExclusive)
	if saved := input.Cursor; saved != nil {
		var key string
		if err := txn.QueryRowContext(ctx, `SELECT source_time_order FROM local_context_time_index WHERE sequence=? AND `+contextChatPredicate+` AND valid=1 AND sequence<=?`, saved.Sequence, input.Network, input.AccountID, input.PortalID, input.AccountID, high).Scan(&key); err != nil || key != saved.SourceTimeOrder {
			return nil, ErrLocalContext
		}
	}
	predicate := contextChatPredicate + ` AND valid=1 AND source_time_order>=? AND source_time_order<?`
	args := []any{input.Network, input.AccountID, input.PortalID, input.AccountID, from, to}
	if input.Cursor != nil {
		predicate += ` AND (source_time_order,sequence)>(?,?)`
		args = append(args, input.Cursor.SourceTimeOrder, input.Cursor.Sequence)
	}
	rows, err := txn.QueryContext(ctx, `SELECT sequence,CASE WHEN typeof(source_time_order)='text' AND length(CAST(source_time_order AS BLOB))=30 THEN source_time_order END FROM local_context_time_index INDEXED BY local_context_time_chat_order WHERE `+predicate+` ORDER BY source_time_order,sequence LIMIT 17`, args...)
	if err != nil {
		return nil, ErrLocalContext
	}
	type candidate struct {
		sequence int64
		key      string
	}
	candidates := make([]candidate, 0, 17)
	for rows.Next() {
		var item candidate
		var key sql.NullString
		if err := rows.Scan(&item.sequence, &key); err != nil || !key.Valid || !validContextTimeOrder(key.String) || item.sequence <= 0 || item.sequence > high {
			rows.Close()
			return nil, ErrLocalContext
		}
		item.key = key.String
		candidates = append(candidates, item)
	}
	if rows.Err() != nil {
		rows.Close()
		return nil, ErrLocalContext
	}
	if rows.Close() != nil {
		return nil, ErrLocalContext
	}
	result := ContextTimeRangeResult{ThroughSequence: high, Rows: make([]ContextRow, 0, min(input.Limit, len(candidates)))}
	for _, item := range candidates {
		row, valid, err := scanContextEvent(txn.QueryRowContext(ctx, contextEventSQL("local_event", `sequence=? AND `+contextChatPredicate), item.sequence, input.Network, input.AccountID, input.PortalID, input.AccountID), input.ContextScope)
		if err != nil || !valid || row.Message.Removed || row.Message.Sequence != item.sequence || verifyContextRow(ctx, txn, input.ContextScope, row) != nil {
			return nil, ErrLocalContext
		}
		order, valid := contextTimeOrder(row.Message.SourceTime)
		if !valid || order != item.key {
			return nil, ErrLocalContext
		}
		row.SourceTimeOrder = order
		if len(result.Rows) < input.Limit {
			result.Rows = append(result.Rows, row)
		}
	}
	if len(candidates) > input.Limit {
		last := result.Rows[len(result.Rows)-1]
		result.NextCursor = &ContextTimeCursor{last.SourceTimeOrder, last.Message.Sequence, from, to}
	}
	return result, nil
}
