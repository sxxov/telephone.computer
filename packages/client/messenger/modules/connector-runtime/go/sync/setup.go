package sync

import (
	"context"
	"database/sql"
	"errors"
	"slices"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
)

// The setup checklist (C131, target §10): setup, first run and after, is a set
// of independent facts, never a chain of side effects. Each fact has one
// owner, an idempotent ensure, a state and a budget. The checklist lives in
// sync_setup_fact (upgrade 25), so it survives a kill: the reconciler
// (setup_loop.go) reads every row, runs the ensure of each fact that is not
// done, and writes only what changed. The app reads it through ReadSetup and
// reports the facts it owns through ReportFact.

// FactID names one fact of the checklist.
type FactID string

// The facts, in checklist order.
const (
	FactSignedIn             FactID = "signed_in"
	FactDeviceRegistered     FactID = "device_registered"
	FactPushRegistered       FactID = "push_registered"
	FactChatAppLinked        FactID = "chat_app_linked"
	FactHistoryReceived      FactID = "history_received"
	FactSpaceActive          FactID = "space_active"
	FactChatsRegistered      FactID = "chats_registered"
	FactSyncRunning          FactID = "sync_running"
	FactFirstSuggestionReady FactID = "first_suggestion_ready"
)

var factOrder = []FactID{FactSignedIn, FactDeviceRegistered, FactPushRegistered, FactChatAppLinked,
	FactHistoryReceived, FactSpaceActive, FactChatsRegistered, FactSyncRunning, FactFirstSuggestionReady}

// appFact reports whether only the app reports the fact.
func appFact(id FactID) bool {
	return id == FactPushRegistered || id == FactSpaceActive || id == FactFirstSuggestionReady
}

// FactState is where a fact stands. Working: its ensure runs or waits for an
// event, and the code names the step. NeedsUser: only the person can fix it,
// and the code names what to do. Failing: its ensure failed and retries with
// bounded backoff, and the code names why. Done carries no code.
type FactState string

const (
	StateDone      FactState = "done"
	StateWorking   FactState = "working"
	StateNeedsUser FactState = "needs_user"
	StateFailing   FactState = "failing"
)

// Count is one content-free count of a fact, such as the conversations received.
type Count struct {
	Name  string
	Value int64
}

// Fact is one fact as the app reads it.
type Fact struct {
	ID    FactID
	State FactState
	Code  string
	// Since is when the fact entered this state and code.
	Since time.Time
	// Budget is how long it may stay working or failing without progress
	// (its state, code or counts moving); zero for none.
	Budget time.Duration
	// Stuck: past its budget.
	Stuck  bool
	Counts []Count
}

// factRow is one sync_setup_fact row.
type factRow struct {
	ID    FactID
	State FactState
	Code  string
	// Since and ProgressedAt are milliseconds; ProgressedAt is at least Since.
	Since, ProgressedAt int64
	// Attempts counts the failed ensures in a row; NextAttemptAt (milliseconds)
	// is the earliest the next one may run without a hard trigger.
	Attempts      int
	NextAttemptAt int64
	// Step is the device fact's installation successor depth.
	Step   int
	Counts []Count
}

// factResult is what an ensure or a check found.
type factResult struct {
	State  FactState
	Code   string
	Counts []Count
	// Failed counts a failed attempt: the next one waits for the backoff.
	Failed bool
	// Hold keeps the attempts and the next attempt time as they were, for a
	// result that only brings counts up to date.
	Hold bool
	Step int
}

func equalCounts(a, b []Count) bool {
	return slices.Equal(a, b)
}

// settleRow is the row a result makes of the previous one, and whether the
// fact changed in a way the app shows (state, code or counts).
func settleRow(prev factRow, found bool, id FactID, want factResult, now time.Time) (factRow, bool) {
	at := millis(now)
	row := factRow{ID: id, State: want.State, Code: want.Code, Counts: want.Counts, Step: want.Step, Since: at, ProgressedAt: at}
	if !found {
		if want.Failed {
			row.Attempts, row.NextAttemptAt = 1, at+backoff(0).Milliseconds()
		}
		return row, true
	}
	changed := prev.State != want.State || prev.Code != want.Code
	if !changed {
		row.Since, row.ProgressedAt = prev.Since, prev.ProgressedAt
	}
	if !equalCounts(prev.Counts, want.Counts) {
		changed, row.ProgressedAt = true, at
	}
	switch {
	case want.Hold:
		row.Attempts, row.NextAttemptAt = prev.Attempts, prev.NextAttemptAt
	case want.Failed:
		row.Attempts, row.NextAttemptAt = prev.Attempts+1, at+backoff(prev.Attempts).Milliseconds()
	}
	return row, changed
}

// budgetFor is how long a fact may stay in its state and code without
// progress: zero for a fact that is done or waits for the person.
func budgetFor(id FactID, state FactState, code string) time.Duration {
	if state == StateDone || state == StateNeedsUser {
		return 0
	}
	switch id {
	case FactDeviceRegistered:
		return setupBudgetDevice
	case FactChatsRegistered:
		return setupBudgetChats
	case FactPushRegistered:
		return setupBudgetPush
	case FactSpaceActive:
		return setupBudgetSpace
	case FactFirstSuggestionReady:
		return setupBudgetSuggestion
	case FactHistoryReceived:
		switch code {
		case HistoryWaitingForPhone:
			return setupBudgetHistoryStart
		case HistoryReceiving, HistoryCreatingChats, HistoryChunkUnavailable:
			return setupBudgetHistory
		}
	case FactSyncRunning:
		if code == codeNotStarted {
			return setupBudgetService
		}
	}
	return 0
}

// Codes the service gives the facts it owns; the contract's codes are
// lowercase words and underscores.
const (
	codeNotStarted            = "not_started"
	codeStopped               = "stopped"
	codeNotReported           = "not_reported"
	codeStarting              = "starting"
	codeSessionEnded          = "session_ended"
	codeNoSession             = "no_session"
	codeLinkChatApp           = "link_chat_app"
	codeNotLinked             = "not_linked"
	codeRegistering           = "registering"
	codeRegistrationNeeded    = "registration_required"
	codeRequestFailed         = "request_failed"
	codeUnsupportedAnswer     = "unsupported_answer"
	codeInstallationMissing   = "installation_unavailable"
	codeDeviceRevoked         = "device_revoked"
	codeSessionBoundElsewhere = "session_bound_to_other_device"
	codeUpdateApp             = "update_app"
	codeWaitingForSignIn      = "waiting_for_sign_in"
	codeWaitingForDevice      = "waiting_for_device"
	codeRegisteringChats      = "registering_chats"
	codeLocalDatabase         = "local_database"
)

// The phases of the history fact, which are its codes while it is working.
const (
	HistoryWaitingForPhone = "waiting_for_phone"
	HistoryReceiving       = "receiving"
	HistoryCreatingChats   = "creating_chats"
	// HistoryChunkUnavailable: WhatsApp no longer had a chunk of the history
	// when it was asked for, and nothing else has come; the phone was asked to
	// send it again.
	HistoryChunkUnavailable = "history_chunk_unavailable"
)

func factFrom(row factRow, now time.Time) Fact {
	budget := budgetFor(row.ID, row.State, row.Code)
	progressed := time.UnixMilli(row.ProgressedAt)
	return Fact{ID: row.ID, State: row.State, Code: row.Code, Since: time.UnixMilli(row.Since), Budget: budget,
		Stuck: budget > 0 && now.Sub(progressed) > budget, Counts: slices.Clone(row.Counts)}
}

// absentFact is a fact no row exists for yet: the service has not checked it,
// or the app has not reported it. It has no budget, so it is never stuck.
func absentFact(id FactID, now time.Time) Fact {
	code := codeStarting
	if appFact(id) {
		code = codeNotReported
	}
	return Fact{ID: id, State: StateWorking, Code: code, Since: now, Counts: []Count{}}
}

// ReadSetup returns every fact of the checklist in checklist order, with each
// budget and whether the fact is stuck at now. A service that is not running
// reads sync_running as working with the code not_started since notStarted.
func ReadSetup(ctx context.Context, db localmatrix.Queryer, now time.Time, running bool, notStarted time.Time) ([]Fact, error) {
	rows, err := readFactRows(ctx, db)
	if err != nil {
		return nil, err
	}
	facts := make([]Fact, 0, len(factOrder))
	for _, id := range factOrder {
		row, found := rows[id]
		fact := absentFact(id, now)
		if found {
			fact = factFrom(row, now)
		}
		if id == FactSyncRunning && !running {
			fact = factFrom(factRow{ID: id, State: StateWorking, Code: codeNotStarted, Since: millis(notStarted),
				ProgressedAt: millis(notStarted)}, now)
		}
		facts = append(facts, fact)
	}
	return facts, nil
}

// Report is the app's report of a fact it owns.
type Report struct {
	Fact   FactID
	State  FactState
	Code   string
	Counts []Count
}

var errNotAppFact = errors.New("the app reports only push registered, Space active and first suggestion ready")

// normalized gives a report the code its state needs: none when done, and a
// default when the app named none for a state that carries one.
func (r Report) normalized() Report {
	if r.State == StateDone {
		r.Code = ""
	} else if r.Code == "" {
		r.Code = string(r.State)
	}
	if r.Counts == nil {
		r.Counts = []Count{}
	}
	return r
}

// ReportFact stores the app's report of one of its facts and reports whether
// the fact changed: the same state, code and counts again change nothing and
// keep the fact's since. It needs no running service, so a report made
// before the service starts is not lost.
func ReportFact(ctx context.Context, db *sql.DB, now time.Time, report Report) (bool, error) {
	if !appFact(report.Fact) {
		return false, errNotAppFact
	}
	report = report.normalized()
	rows, err := readFactRows(ctx, db)
	if err != nil {
		return false, err
	}
	prev, found := rows[report.Fact]
	row, changed := settleRow(prev, found, report.Fact, factResult{State: report.State, Code: report.Code,
		Counts: report.Counts, Hold: true}, now)
	if !changed {
		return false, nil
	}
	return true, putFactRow(ctx, db, row)
}
