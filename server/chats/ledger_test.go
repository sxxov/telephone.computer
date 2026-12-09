package chats

import (
	"context"
	"database/sql"
	"errors"
	"log/slog"
	"reflect"
	"strconv"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	sqlite3 "modernc.org/sqlite/lib"

	"telephone.computer/server/harness/openai"
	"telephone.computer/server/llm"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/logging"
)

// The ledger writes a known usage and an unknown one, whose call's context had already ended, as one row each, and
// neither row names the tenant the calls were made for.
func TestTheLedgerRecordsEveryCallWithoutItsTenant(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		f := control.Open(t)
		record := NewLedger(f, logging.New(sink.New(t)))
		at := time.Now().UnixMilli()
		record(t.Context(), llm.Usage{
			Task: llm.ExtractWindow, Model: openai.ReasoningModel, Outcome: llm.OK, Known: true,
			InputTokens: 1200, CachedTokens: 800, OutputTokens: 90, ReasoningTokens: 40, CostMicros: 310,
		})
		ended, cancel := context.WithCancel(t.Context())
		cancel()
		record(ended, llm.Usage{
			Tenant: user, Task: llm.Embed, Model: openai.EmbeddingModel, Outcome: llm.Timeout, CostMicros: 25,
		})

		var rows []map[string]any
		if err := f.Read(t.Context(), func(tx *sql.Tx) (err error) {
			r, err := tx.QueryContext(t.Context(), "SELECT * FROM usage_ledger ORDER BY id")
			if err != nil {
				return err
			}
			defer func() { err = errors.Join(err, r.Close()) }()
			columns, err := r.Columns()
			if err != nil {
				return err
			}
			for r.Next() {
				values := make([]any, len(columns))
				pointers := make([]any, len(columns))
				for i := range values {
					pointers[i] = &values[i]
				}
				if err := r.Scan(pointers...); err != nil {
					return err
				}
				row := map[string]any{}
				for i, c := range columns {
					if values[i] == user {
						t.Errorf("usage_ledger.%s holds the tenant", c)
					}
					row[c] = values[i]
				}
				rows = append(rows, row)
			}
			return r.Err()
		}); err != nil {
			t.Fatal(err)
		}
		want := []map[string]any{
			{"id": int64(1), "at": at, "task": string(llm.ExtractWindow), "model": openai.ReasoningModel, "outcome": string(llm.OK), "known": int64(1),
				"input_tokens": int64(1200), "cached_tokens": int64(800), "output_tokens": int64(90),
				"reasoning_tokens": int64(40), "cost_micros": int64(310)},
			{"id": int64(2), "at": at, "task": string(llm.Embed), "model": openai.EmbeddingModel, "outcome": string(llm.Timeout), "known": int64(0),
				"input_tokens": int64(0), "cached_tokens": int64(0), "output_tokens": int64(0),
				"reasoning_tokens": int64(0), "cost_micros": int64(25)},
		}
		if !reflect.DeepEqual(rows, want) {
			t.Errorf("usage_ledger = %v, want %v", rows, want)
		}
	})
}

// A usage row that cannot be written leaves the call as it was, and the log says so by SQLite's result code alone.
func TestALedgerWriteThatFailsIsLoggedByItsCode(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		f := control.Open(t)
		log := sink.New(t)
		if err := f.Write(t.Context(), func(tx *sql.Tx) error {
			_, err := tx.ExecContext(t.Context(), "DROP TABLE usage_ledger")
			return err
		}); err != nil {
			t.Fatal(err)
		}
		NewLedger(f, logging.New(log))(t.Context(), llm.Usage{
			Tenant: user, Task: llm.ExtractWindow, Model: openai.ReasoningModel, Outcome: llm.OK, Known: true, CostMicros: 310,
		})
		sink.Clean(t, log, sink.FormatLine(slog.LevelError, NotInLedger)+`,"sqlite_code":`+
			strconv.Itoa(sqlite3.SQLITE_ERROR)+"}")
		if strings.Contains(log.String(), user) {
			t.Errorf("the log names the tenant:\n%s", log)
		}
	})
}
