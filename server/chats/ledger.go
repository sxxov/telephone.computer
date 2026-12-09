package chats

import (
	"context"
	"database/sql"
	"log/slog"

	"telephone.computer/server/llm"
	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/shared/database"
	"telephone.computer/shared/logging"
)

// NotInLedger is a model call whose usage row was not written, logged at Error with the SQLite result code alone, or
// the error's class when no statement failed.
const NotInLedger = "a model call's usage was not recorded"

// NewLedger returns the gateway's ledger: each call's usage becomes one usage_ledger row in control, without its
// Tenant, so the ledger names no user. A row that is not written is logged to logger and never fails the call.
//
// It writes after the caller's context ends: a call that timed out still cost money. No observer waits on a usage row,
// so the write wakes none (database.File's WriteQuiet), and the deferred ticker reads nothing more per call.
func NewLedger(control *database.File, logger *slog.Logger) llm.Ledger {
	return func(ctx context.Context, u llm.Usage) {
		ctx = context.WithoutCancel(ctx)
		err := control.WriteQuiet(ctx, func(tx *sql.Tx) error {
			return controldb.New(tx).RecordUsage(ctx, controldb.RecordUsageParams{
				At: readCommitTime(), Task: string(u.Task), Model: u.Model, Outcome: string(u.Outcome), Known: u.Known,
				InputTokens: u.InputTokens, CachedTokens: u.CachedTokens, OutputTokens: u.OutputTokens,
				ReasoningTokens: u.ReasoningTokens, CostMicros: u.CostMicros,
			})
		})
		if err == nil {
			return
		}
		if code, ok := store.ReadSQLiteCode(err); ok {
			logger.ErrorContext(ctx, NotInLedger, logging.Attr.LogSQLiteCode(code))
			return
		}
		logger.ErrorContext(ctx, NotInLedger, logging.Attr.LogErrClass(err))
	}
}
