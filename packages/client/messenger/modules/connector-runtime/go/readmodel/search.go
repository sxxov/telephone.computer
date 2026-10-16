package readmodel

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"math"
	"strings"

	"telephone.computer/connector-runtime/searchtext"
)

// SearchQuery searches message text in one chat or in every chat, newest
// observation first, as timelines are ordered.
type SearchQuery struct {
	Network string
	// ChatKey limits the search to one chat; empty searches every chat.
	ChatKey string
	Text    string
	// Before is exclusive: a Cursor or Next from the previous page; zero
	// starts at the newest message.
	Before int64
	Limit  int
	// ScanMax bounds the index entries one call reads. Entries that fail the
	// exact check of a long Chinese query still count, so such a query can
	// return a short page with Next set.
	ScanMax int
}

// SearchMatch is one message whose current text matches, in its chat.
type SearchMatch struct {
	ChatKey        string
	AccountID      string
	ConversationID string
	Title          *string
	Event          Event
	// Cursor continues the search after this match.
	Cursor int64
}

// SearchPage is one page of matches.
type SearchPage struct {
	Matches []SearchMatch
	// Next continues the search after the last index entry read; zero when
	// none is left.
	Next int64
	// Indexing reports that messages stored before search existed are still
	// being indexed, so some older matches may be missing.
	Indexing bool
}

// SearchMessages finds messages through the C105 index. Every read is an
// index lookup: the full-text index yields the candidate rows, newest first,
// and each candidate is read by its key and confirmed. A search within one
// chat intersects the index with the chat's key instead of reading the chat.
func SearchMessages(ctx context.Context, db *sql.DB, query SearchQuery) (SearchPage, error) {
	if query.Limit < 1 || query.ScanMax < 1 || query.Before < 0 || (query.ChatKey != "" && !chatKeyPattern.MatchString(query.ChatKey)) {
		return SearchPage{}, ErrInvalidQuery
	}
	plan := searchtext.ParseQuery(query.Text)
	page := SearchPage{Matches: []SearchMatch{}}
	err := readTx(ctx, db, func(txn *sql.Tx) error {
		err := txn.QueryRowContext(ctx, `SELECT cursor_sequence < target_sequence FROM local_event_search_progress WHERE id = 1`).Scan(&page.Indexing)
		if err != nil {
			return fmt.Errorf("read search index progress: %w", err)
		}
		if plan.Match == "" {
			return nil
		}
		search := searcher{ctx: ctx, txn: txn, query: query, confirm: plan.Confirm, titles: map[string]*string{}}
		search.match = "body : (" + plan.Match + ")"
		if query.ChatKey != "" {
			search.match = `chat_key : "` + query.ChatKey + `" AND ` + search.match
		}
		// Every entry is read by the same statement; it is prepared once.
		if search.resolveRow, err = txn.PrepareContext(ctx, searchMatch(len(plan.Confirm))); err != nil {
			return fmt.Errorf("prepare search match: %w", err)
		}
		return errors.Join(search.run(&page), search.resolveRow.Close())
	})
	if err != nil {
		return SearchPage{}, err
	}
	return page, nil
}

type searcher struct {
	ctx        context.Context
	txn        *sql.Tx
	resolveRow *sql.Stmt
	query      SearchQuery
	match      string
	confirm    []string
	titles     map[string]*string
}

// run reads index entries in batches no larger than the page still needs,
// until the page is full, the index is exhausted or ScanMax is reached.
func (search *searcher) run(page *SearchPage) error {
	before, scanned := search.query.Before, 0
	if before == 0 {
		before = math.MaxInt64
	}
	for {
		batch := min(search.query.Limit-len(page.Matches), search.query.ScanMax-scanned)
		hits, err := search.hits(before, batch+1)
		if err != nil {
			return err
		}
		more := len(hits) > batch
		if more {
			hits = hits[:batch]
		}
		for _, hit := range hits {
			found, ok, err := search.resolve(hit)
			if err != nil {
				return err
			}
			if ok {
				page.Matches = append(page.Matches, found)
			}
		}
		scanned += len(hits)
		if len(hits) > 0 {
			before = hits[len(hits)-1]
		}
		if !more {
			return nil
		}
		if len(page.Matches) == search.query.Limit || scanned >= search.query.ScanMax {
			page.Next = before
			return nil
		}
	}
}

// searchHits reads the next index entries before a sequence, newest first.
// FTS5 walks its index in rowid order, so nothing is sorted.
const searchHits = `SELECT rowid FROM local_event_search
	WHERE local_event_search MATCH ? AND rowid < ? ORDER BY rowid DESC LIMIT ?`

// searchMatch reads one index entry: the row m that holds the matched text,
// the message's original row e that the timeline shows (m itself unless m is
// an edit) and its chat. Each confirmed Chinese run is checked on m only.
func searchMatch(confirmed int) string {
	return `SELECT c.chat_key, c.account_id, c.portal_id, c.receiver_id, ` + eventColumns + `
		FROM local_event AS m
		JOIN local_chat AS c ON c.network = m.network AND c.account_id = m.account_id
			AND c.portal_id = m.portal_id AND c.receiver_id = m.receiver_id
		JOIN local_event AS e ON e.network = m.network AND e.account_id = m.account_id AND e.portal_id = m.portal_id
			AND e.receiver_id = m.receiver_id AND e.message_id = m.message_id AND e.part_id = m.part_id
			AND e.revision_id IN ('', '0')
		WHERE m.sequence = ? AND m.network = ?` + strings.Repeat(` AND instr(m.text, ?) > 0`, confirmed) + `
		ORDER BY e.sequence = m.sequence DESC, e.sequence DESC LIMIT 1`
}

func (search *searcher) hits(before int64, limit int) ([]int64, error) {
	rows, err := search.txn.QueryContext(search.ctx, searchHits, search.match, before, limit)
	if err != nil {
		return nil, fmt.Errorf("search message index: %w", err)
	}
	hits := make([]int64, 0, limit)
	for rows.Next() {
		var sequence int64
		if err := rows.Scan(&sequence); err != nil {
			return nil, errors.Join(fmt.Errorf("scan message index: %w", err), rows.Close())
		}
		hits = append(hits, sequence)
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return nil, fmt.Errorf("search message index: %w", err)
	}
	return hits, nil
}

// prefixedRow scans leading columns into prefix, then the rest into dest.
type prefixedRow struct {
	row    *sql.Row
	prefix []any
}

func (row prefixedRow) Scan(dest ...any) error {
	return row.row.Scan(append(row.prefix, dest...)...)
}

// resolve reads one index entry as a match; false when the entry fails a
// confirmation or its message cannot be shown.
func (search *searcher) resolve(hit int64) (SearchMatch, bool, error) {
	args := []any{hit, search.query.Network}
	for _, run := range search.confirm {
		args = append(args, run)
	}
	row := search.resolveRow.QueryRowContext(search.ctx, args...)
	var found SearchMatch
	var portalID, receiverID string
	event, err := scanEvent(prefixedRow{row, []any{&found.ChatKey, &found.AccountID, &portalID, &receiverID}})
	if errors.Is(err, sql.ErrNoRows) || (err == nil && event.Removed) {
		return SearchMatch{}, false, nil
	}
	if err != nil {
		return SearchMatch{}, false, fmt.Errorf("read search match: %w", err)
	}
	found.ConversationID, found.Event, found.Cursor = portalID, event, hit
	title, cached := search.titles[found.ChatKey]
	if !cached {
		name, err := readChatName(search.ctx, search.txn, search.query.Network, portalID, receiverID)
		if err != nil {
			return SearchMatch{}, false, err
		}
		peers, err := readPeers(search.ctx, search.txn, search.query.Network, []string{name.peer})
		if err != nil {
			return SearchMatch{}, false, err
		}
		title, _, _ = name.shown(peers)
		search.titles[found.ChatKey] = title
	}
	found.Title = title
	return found, true, nil
}
