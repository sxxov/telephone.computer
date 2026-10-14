package sync

import (
	"time"

	"telephone.computer/connector-runtime/localmatrix"
)

// The window planner (target §4.1, §4.4; ingest.md I07). It is pure: the
// service reads a chat's observations after its planned cursor and the
// planner says which windows they form. Every observation is planned once:
// windows are contiguous sequence ranges that never share a message.

// edit is an edit row and the start of the window it was planned in; the
// service reports it as a source change when its original lies before that.
type edit struct {
	Row        localmatrix.ChatRow
	WindowFrom int64
}

// plan is what one planning pass decided for a chat.
type plan struct {
	Windows []window
	// Through is the chat's planned cursor after this plan.
	Through int64
	// Removals are reported as source changes, in sequence order.
	Removals []localmatrix.ChatRow
	Edits    []edit
}

// liveDecision is a live plan, or when it is not yet due, the time it is.
type liveDecision struct {
	Plan  plan
	Ready bool
	Due   time.Time
}

// planLive flushes a chat's pending observations as one live window once
// LiveWindowMaxMessages are pending or the chat has been quiet for
// LiveWindowQuietMS since its newest observation. rows are every pending
// observation after `after`, in sequence order.
func planLive(chat localmatrix.ChatScope, after int64, rows []localmatrix.ChatRow, now time.Time) liveDecision {
	if len(rows) == 0 {
		return liveDecision{}
	}
	count, cut := 0, len(rows)
	var newest *time.Time
	for index, row := range rows {
		if row.ObservedAt != nil && (newest == nil || row.ObservedAt.After(*newest)) {
			newest = row.ObservedAt
		}
		if streamable(row) {
			count++
			if count == LiveWindowMaxMessages {
				cut = index + 1
				break
			}
		}
	}
	if count < LiveWindowMaxMessages && newest != nil {
		due := newest.Add(LiveWindowQuietMS * time.Millisecond)
		if now.Before(due) {
			return liveDecision{Due: due}
		}
	}
	taken := rows[:cut]
	result := plan{Through: taken[len(taken)-1].Sequence}
	streamed := []localmatrix.ChatRow{}
	for _, row := range taken {
		switch {
		case row.Kind == localmatrix.ChatRowRemoval:
			result.Removals = append(result.Removals, row)
		case streamable(row):
			streamed = append(streamed, row)
		}
	}
	if len(streamed) > 0 {
		result.Windows = []window{buildWindow(chat, after+1, result.Through, streamed)}
		for _, row := range streamed {
			if row.Kind == localmatrix.ChatRowEdit {
				result.Edits = append(result.Edits, edit{Row: row, WindowFrom: after + 1})
			}
		}
	}
	return liveDecision{Plan: result, Ready: true}
}

type civilDay struct {
	year  int
	month time.Month
	day   int
}

func dayOf(value time.Time, location *time.Location) civilDay {
	year, month, day := value.In(location).Date()
	return civilDay{year, month, day}
}

// historyPlanner plans a backlog as history windows: one local day of the
// device's timezone per window, split by token estimate and message count,
// a conversation running past midnight kept with its day within bounds.
type historyPlanner struct {
	chat       localmatrix.ChatScope
	location   *time.Location
	maxWindows int
	result     plan
	// The open window: its first sequence, streamed rows and estimate.
	from     int64
	rows     []localmatrix.ChatRow
	tokens   int
	day      civilDay
	lastTime time.Time
	overflow int
	// consumed is the last sequence planned, streamed or not.
	consumed int64
}

func newHistoryPlanner(chat localmatrix.ChatScope, location *time.Location, after int64, maxWindows int) *historyPlanner {
	return &historyPlanner{chat: chat, location: location, maxWindows: maxWindows, from: after + 1, consumed: after}
}

func estimateTokens(row localmatrix.ChatRow) int {
	return (len(row.Text)+historyBytesPerToken-1)/historyBytesPerToken + historyMessageTokens
}

// continues reports whether row stays in the open window across a day change.
func (planner *historyPlanner) continues(row localmatrix.ChatRow) bool {
	gap := row.SourceTime.Sub(planner.lastTime)
	return gap >= 0 && gap <= historyDayOverlapGap && planner.overflow < historyDayOverlapMessages
}

// add plans one more row; it reports false, leaving the row unplanned, once
// the run holds maxWindows windows.
func (planner *historyPlanner) add(row localmatrix.ChatRow) bool {
	if !streamable(row) {
		if row.Kind == localmatrix.ChatRowRemoval {
			planner.result.Removals = append(planner.result.Removals, row)
		}
		planner.consumed = row.Sequence
		return true
	}
	tokens := estimateTokens(row)
	day := dayOf(row.SourceTime, planner.location)
	overflow := false
	if len(planner.rows) > 0 {
		cut := len(planner.rows)+1 > historyWindowMessages || planner.tokens+tokens > historyWindowTokens
		if !cut && day != planner.day {
			overflow = planner.continues(row)
			cut = !overflow
		}
		if cut {
			if len(planner.result.Windows)+1 >= planner.maxWindows {
				return false
			}
			planner.close()
		}
	}
	if len(planner.rows) == 0 {
		planner.day, planner.overflow = day, 0
	} else if overflow || day != planner.day {
		planner.overflow++
	}
	planner.rows = append(planner.rows, row)
	planner.tokens += tokens
	planner.lastTime = row.SourceTime
	planner.consumed = row.Sequence
	if row.Kind == localmatrix.ChatRowEdit {
		planner.result.Edits = append(planner.result.Edits, edit{Row: row, WindowFrom: planner.from})
	}
	return true
}

// close ends the open window at the last planned sequence.
func (planner *historyPlanner) close() {
	planner.result.Windows = append(planner.result.Windows,
		buildWindow(planner.chat, planner.from, planner.consumed, planner.rows))
	planner.from = planner.consumed + 1
	planner.rows, planner.tokens = nil, 0
}

// finish closes the open window and returns the plan.
func (planner *historyPlanner) finish() plan {
	if len(planner.rows) > 0 {
		planner.close()
	}
	planner.result.Through = planner.consumed
	return planner.result
}
