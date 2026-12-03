package store

import (
	"database/sql"
	"errors"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"telephone.computer/shared/harness/encoder"
)

func BenchmarkRebuildStepOfA50kMessageChat(b *testing.B) {
	ctx := b.Context()
	path := filepath.Join(b.TempDir(), "core.sqlite")
	previous := openSearchFixture(b, path, encoder.CopyMigrations(b, Migrations, searchBeforeRebuild),
		encoder.IgnoreFormat)
	_, err := seedLargeChat(previous)
	if err := errors.Join(err, previous.Close()); err != nil {
		b.Fatal(err)
	}
	s := openSearchFixture(b, path, encoder.CopyMigrations(b, Migrations, searchWithRebuild, 8), encoder.IgnoreFormat)
	defer closeSearchFixture(b, s)
	var durations []time.Duration
	var next int64 = 7
	for b.Loop() {
		began := time.Now()
		done, err := s.RebuildSearchStep(ctx)
		durations = append(durations, time.Since(began))
		if err != nil {
			b.Fatal(err)
		}
		if done {
			b.StopTimer()
			if err := s.file.WriteQuiet(ctx, func(tx *sql.Tx) error {
				_, err := tx.ExecContext(ctx, "UPDATE search_rebuild SET desired = ?", next)
				return err
			}); err != nil {
				b.Fatal(err)
			}
			if next == 7 {
				next = 8
			} else {
				next = 7
			}
			b.StartTimer()
		}
	}
	slices.Sort(durations)
	p95 := durations[(len(durations)*95+99)/100-1]
	b.ReportMetric(float64(p95)/float64(time.Millisecond), "p95-ms")
}
