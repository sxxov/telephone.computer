package sync

import (
	"cmp"
	"slices"
	"time"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/window"
)

// cutWindow is one window the planner cut: its kind, and its message rows in timeline order, each message's parts
// together.
type cutWindow struct {
	kind apiv1.WindowKind
	rows []coredb.MessagesToPlanRow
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
func cut(rows []coredb.MessagesToPlanRow, after int64, liveFrom time.Time, zone *time.Location) ([]cutWindow, int64) {
	through, read := after, 0
	for _, row := range rows {
		if !row.SourceID.Valid && owned(row.Status) {
			break
		}
		through, read = row.Seq, read+1
	}
	var kept []coredb.MessagesToPlanRow
	for _, row := range rows[:read] {
		if row.SourceID.Valid && !row.Deleted {
			kept = append(kept, row)
		}
	}
	slices.SortFunc(kept, func(a, b coredb.MessagesToPlanRow) int {
		return cmp.Or(cmp.Compare(a.SortTs, b.SortTs), cmp.Compare(a.Seq, b.Seq))
	})
	var (
		windows []cutWindow
		day     time.Time // the open window's day, or zero
		count   int       // its messages
		tokens  int       // its message tokens
	)
	for _, message := range messages(kept) {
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

// messages groups rows in timeline order into messages: each run of rows with one network id, its parts.
func messages(rows []coredb.MessagesToPlanRow) [][]coredb.MessagesToPlanRow {
	var out [][]coredb.MessagesToPlanRow
	for i, row := range rows {
		if i > 0 && rows[i-1].SourceID.String == row.SourceID.String {
			out[len(out)-1] = append(out[len(out)-1], row)
			continue
		}
		out = append(out, []coredb.MessagesToPlanRow{row})
	}
	return out
}
