package sync

import (
	"context"
	"database/sql"
	"encoding/json"
	"slices"
	"time"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/window"
)

// planBatch bounds the rows one plan transaction reads, so a chat's long history plans in short writes.
const planBatch = 2000

// plan cuts the new messages of the chats of keys, the most recently active first, into upload rows, each due at
// once, as the state at version assigns them. It reads the time zone first, since no host call waits inside a write.
func (s *Sync) plan(ctx context.Context, keys string, version uint64) error {
	zone, err := s.zone(ctx)
	if err != nil {
		return err
	}
	var chats []coredb.PlannedChatsRow
	if err := s.store.Read(ctx, func(q *coredb.Queries) (err error) {
		chats, err = q.PlannedChats(ctx, keys)
		return err
	}); err != nil {
		return err
	}
	for _, chat := range chats {
		if chat.RefusedVersion.Valid {
			// The server refused the chat on the state at RefusedVersion: it plans nothing until a newer one lists it,
			// then afresh.
			if version <= uint64(chat.RefusedVersion.Int64) {
				continue
			}
			if err := s.store.Write(ctx, func(q *coredb.Queries) error { return q.ForgetPlan(ctx, chat.ID) }); err != nil {
				return err
			}
			chat.LiveFrom, chat.PlannedSeq, chat.RefusedVersion = sql.NullInt64{}, sql.NullInt64{}, sql.NullInt64{}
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
func (s *Sync) planChat(ctx context.Context, chat coredb.PlannedChatsRow, zone *time.Location) error {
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
			rows, err = q.MessagesToPlan(ctx, coredb.MessagesToPlanParams{ChatID: chat.ID, After: after, Limit: planBatch})
			return err
		}); err != nil {
			return err
		}
		full := len(rows) == planBatch
		if full {
			rows = whole(rows)
		}
		windows, through := cut(rows, after, time.UnixMilli(liveFrom), zone)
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
				if err := queue(ctx, q, chat, w, now); err != nil {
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

// whole is rows without the parts of its last message (store.Messages), unless that message is all they hold.
func whole(rows []coredb.Message) []coredb.Message {
	messages := store.Messages(rows)
	if len(messages) == 1 {
		return rows
	}
	return rows[:len(rows)-len(messages[len(messages)-1])]
}

// queue writes w as an upload row of chat's, due at now.
func queue(ctx context.Context, q *coredb.Queries, chat coredb.PlannedChatsRow, w cutWindow, now int64) error {
	rowids := make([]int64, len(w.rows))
	for i, row := range w.rows {
		rowids[i] = row.Rowid
	}
	b, err := json.Marshal(rowids)
	if err != nil {
		return err
	}
	return q.InsertUpload(ctx, coredb.InsertUploadParams{
		WindowKey: window.Key(chat.Key, w.kind, window.Sources(store.WindowMessages(w.rows))), ChatID: chat.ID,
		Kind: w.kind, Rowids: string(b), FirstTs: w.rows[0].SortTs, NextAt: now,
	})
}

// cutWindow is one window the planner cut: its kind, and its message rows in timeline order, each message's parts
// together.
type cutWindow struct {
	kind apiv1.WindowKind
	rows []coredb.Message
}

// cut cuts the rows a chat wrote after the seq after, in the order it wrote them (MessagesToPlan), into windows (RFC
// §5.7), and returns them with the seq it read through, which the chat's next plan starts after.
//
// It reads up to the first row the outbox still owns, a send the network has not accepted, and leaves it and every
// row after it for a later plan: the send takes its network id when it is accepted, which writes no new seq. A row
// with no network id that the outbox has let go of (failed, or unknown) is no message the server could cite, and
// neither is one deleted for everyone; both are read and left out.
//
// The rest are cut in timeline order. A message sent at or after liveFrom, when the chat's planning began, is live, and
// one sent before it is history; a window holds one kind, and messages of one day in zone. Within those, a window takes
// messages until the next would pass window.MessagesMax or window.TokensMax, so a busy day is cut into several; a
// message over the budget alone is a window alone, whose text the server truncates.
func cut(rows []coredb.Message, after int64, liveFrom time.Time, zone *time.Location) ([]cutWindow, int64) {
	through, read := after, 0
	for _, row := range rows {
		if !row.SourceID.Valid && owned(row.Status) {
			break
		}
		through, read = row.Seq, read+1
	}
	var kept []coredb.Message
	for _, row := range rows[:read] {
		if row.SourceID.Valid && !row.Deleted {
			kept = append(kept, row)
		}
	}
	slices.SortFunc(kept, store.TimelineOrder)
	var (
		windows []cutWindow
		day     time.Time // the open window's day, or zero
		count   int       // its messages
		tokens  int       // its message tokens
	)
	for _, message := range store.Messages(kept) {
		sent := time.UnixMilli(message[0].SortTs)
		kind := apiv1.WindowKind_WINDOW_KIND_HISTORY
		if !sent.Before(liveFrom) {
			kind = apiv1.WindowKind_WINDOW_KIND_LIVE
		}
		cost := 0
		for _, part := range message {
			cost += window.Tokens(part.Text)
		}
		y, m, d := sent.In(zone).Date()
		on := time.Date(y, m, d, 0, 0, 0, 0, zone)
		last := len(windows) - 1
		if last < 0 || windows[last].kind != kind || !on.Equal(day) || count == window.MessagesMax ||
			count > 0 && tokens+cost > window.TokensMax {
			windows = append(windows, cutWindow{kind: kind})
			last, day, count, tokens = last+1, on, 0, 0
		}
		windows[last].rows = append(windows[last].rows, message...)
		count, tokens = count+1, tokens+cost
	}
	return windows, through
}

// owned reports whether a send in status is still the outbox's: on its way, or waiting for the network.
func owned(status corev1.MessageStatus) bool {
	return status == corev1.MessageStatus_MESSAGE_STATUS_PENDING ||
		status == corev1.MessageStatus_MESSAGE_STATUS_WAITING_NETWORK
}
