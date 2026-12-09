package sync

import (
	"context"
	"database/sql"
	"encoding/json"
	"slices"
	"time"

	"telephone.computer/core/host"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/window"
)

// planBatch bounds the rows one plan transaction reads, so a chat's long history plans in short writes.
const planBatch = 2000

// planChats cuts the new messages of the chats of keys, the most recently active first, into upload rows, each due at
// once, as the state under etag assigns them. It reads the time zone first, since no host call waits inside a write.
func (s *Sync) planChats(ctx context.Context, keys, etag string) error {
	zone, err := host.ReadZone(ctx, s.host)
	if err != nil {
		return err
	}
	var chats []coredb.ListPlannedChatsRow
	if err := s.store.Read(ctx, func(q *coredb.Queries) (err error) {
		chats, err = q.ListPlannedChats(ctx, keys)
		return err
	}); err != nil {
		return err
	}
	for _, chat := range chats {
		if chat.RefusedEtag.Valid {
			// The server refused the chat on the state under RefusedEtag: it plans nothing while that state holds, then afresh
			// on another that lists it.
			if etag == chat.RefusedEtag.String {
				continue
			}
			if err := s.store.Write(ctx, func(q *coredb.Queries) error { return q.ForgetPlan(ctx, chat.ID) }); err != nil {
				return err
			}
			chat.LiveFrom, chat.PlannedSeq, chat.RefusedEtag = sql.NullInt64{}, sql.NullInt64{}, sql.NullString{}
		}
		if err := s.planChat(ctx, chat, zone); err != nil {
			return err
		}
	}
	return nil
}

// planChat cuts the rows chat wrote since its last plan into windows, planBatch rows at a time: it reads a batch on a
// reader, then writes its windows and moves the chat's plan to the seq it read through, and writes nothing when the
// plan does not move, as while a send holds it. The pass's turn makes it the plan's one writer, and a row that changes
// in between is uploaded as it stands then. The first plan of a chat starts it: its messages sent from then on are
// live, the older ones history. A full batch leaves its last message for the next, whose parts it may not hold yet.
func (s *Sync) planChat(ctx context.Context, chat coredb.ListPlannedChatsRow, zone *time.Location) error {
	started, liveFrom, after := chat.LiveFrom.Valid, chat.LiveFrom.Int64, chat.PlannedSeq.Int64
	if started && after >= chat.LastSeq {
		return nil
	}
	for {
		now := time.Now().UnixMilli()
		if !started {
			liveFrom = now
		}
		var rows []coredb.Message
		if err := s.store.Read(ctx, func(q *coredb.Queries) (err error) {
			rows, err = q.ListMessagesToPlan(ctx, coredb.ListMessagesToPlanParams{ChatID: chat.ID, After: after,
				Limit: planBatch})
			return err
		}); err != nil {
			return err
		}
		full := len(rows) == planBatch
		if full {
			rows = trimPartialMessage(rows)
		}
		windows, through := cutWindows(rows, after, time.UnixMilli(liveFrom), zone)
		if started && through == after {
			return nil
		}
		if err := s.store.Write(ctx, func(q *coredb.Queries) error {
			if !started {
				if err := q.StartPlan(ctx, coredb.StartPlanParams{ChatID: chat.ID, LiveFrom: liveFrom}); err != nil {
					return err
				}
			}
			for _, w := range windows {
				if err := queueWindow(ctx, q, chat, w, now); err != nil {
					return err
				}
			}
			return q.SetPlanned(ctx, coredb.SetPlannedParams{PlannedSeq: through, ChatID: chat.ID})
		}); err != nil {
			return err
		}
		started, after = true, through
		if !full {
			return nil
		}
	}
}

// trimPartialMessage returns rows without the parts of its last message (store.GroupWindowMessages), unless that
// message is all they hold.
func trimPartialMessage(rows []coredb.Message) []coredb.Message {
	messages := store.GroupWindowMessages(rows)
	if len(messages) == 1 {
		return rows
	}
	return rows[:len(rows)-len(messages[len(messages)-1])]
}

func queueWindow(
	ctx context.Context, q *coredb.Queries, chat coredb.ListPlannedChatsRow, w cutWindow, now int64,
) error {
	rowids := make([]int64, len(w.rows))
	for i, row := range w.rows {
		rowids[i] = row.Rowid
	}
	b, err := json.Marshal(rowids)
	if err != nil {
		return err
	}
	sources := window.ListSources(store.BuildWindowMessages(w.rows), window.ReadUploaded)
	return q.InsertUpload(ctx, coredb.InsertUploadParams{
		WindowKey: window.DeriveKey(chat.Key, w.kind, sources), ChatID: chat.ID,
		Kind: w.kind, Rowids: string(b), FirstTs: w.rows[0].SortTs, NextAt: now,
	})
}

// cutWindow is one window the planner cut: its kind, and its message rows in timeline order, each message's parts
// together.
type cutWindow struct {
	kind apiv1.WindowKind
	rows []coredb.Message
}

// cutWindows cuts the rows a chat wrote after the seq after, in the order it wrote them (ListMessagesToPlan), into
// windows (RFC §5.7), and returns them with the seq it read through, which the chat's next plan starts after.
//
// It reads up to the first row the outbox still owns (store.IsInOutbox), a send the network has not accepted, and
// leaves it and every row after it for a later plan: the send takes its network id when it is accepted, which writes no
// new seq. A row with no network id that the outbox has let go of (failed, or unknown) is no message the server could
// cite, and neither is one deleted for everyone, nor a call or an event, which no person wrote
// (store.IsWrittenMessage); all are read and left out.
//
// The rest are cut in timeline order. A message sent at or after liveFrom, when the chat's planning began, is live, and
// one sent before it is history; a window holds one kind, and messages of one day in zone. Within those, a window takes
// messages until the next would pass the request's count (apiv1.UploadWindowRequest_MessagesMaxItems) or
// window.TokensMax, so a busy day is cut into several; a message over the budget alone is a window alone, whose text
// the server truncates.
func cutWindows(rows []coredb.Message, after int64, liveFrom time.Time, zone *time.Location) ([]cutWindow, int64) {
	through, read := after, 0
	for _, row := range rows {
		if !row.SourceID.Valid && store.IsInOutbox(row.Status) {
			break
		}
		through, read = row.Seq, read+1
	}
	var kept []coredb.Message
	for _, row := range rows[:read] {
		if row.SourceID.Valid && !row.Deleted && store.IsWrittenMessage(row.Kind) {
			kept = append(kept, row)
		}
	}
	slices.SortFunc(kept, store.CompareTimelineRows)
	var (
		windows []cutWindow
		day     time.Time // the open window's day, or zero
		count   int       // its messages
		tokens  int       // its message tokens
	)
	for _, message := range store.GroupWindowMessages(kept) {
		sent := time.UnixMilli(message[0].SortTs)
		kind := apiv1.WindowKind_WINDOW_KIND_HISTORY
		if !sent.Before(liveFrom) {
			kind = apiv1.WindowKind_WINDOW_KIND_LIVE
		}
		cost := 0
		for _, part := range message {
			cost += window.CountTokens(part.Text)
		}
		y, m, d := sent.In(zone).Date()
		on := time.Date(y, m, d, 0, 0, 0, 0, zone)
		last := len(windows) - 1
		if last < 0 || windows[last].kind != kind || !on.Equal(day) || count == apiv1.UploadWindowRequest_MessagesMaxItems ||
			count > 0 && tokens+cost > window.TokensMax {
			windows = append(windows, cutWindow{kind: kind})
			last, day, count, tokens = last+1, on, 0, 0
		}
		windows[last].rows = append(windows[last].rows, message...)
		count, tokens = count+1, tokens+cost
	}
	return windows, through
}
