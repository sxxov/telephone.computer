package suggest_test

import (
	"context"
	"database/sql"
	"testing"

	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/server/suggest"
	"telephone.computer/shared/database"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// The account whose deletion is measured: as many chats as a heavy account registers, each with an epoch, and twice as
// many rows of the cache, each asked from one of its chats and showing one of its memories, with one option citing it.
const (
	ownerChats = 5000
	ownerRows  = 10000
)

// seedOwner fills f with ana's ownerChats chat epochs and ownerRows rows of family, in one write.
func seedOwner(b *testing.B, f *database.File) {
	ctx := context.Background()
	if err := f.Write(ctx, func(tx *sql.Tx) error {
		if err := controldb.New(tx).AddSpace(ctx, controldb.AddSpaceParams{ID: family, Name: "Family",
			Plan: apiv1.Plan_PLAN_TEAM, Color: apiv1.SpaceColor_SPACE_COLOR_BLUE}); err != nil {
			return err
		}
		for _, s := range []struct {
			sql  string
			args []any
		}{
			{`WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i + 1 < ?)
			  INSERT INTO chat_epochs (owner_id, chat_key, epoch, pending) SELECT 'ana', 'chat-' || i, 1, 0 FROM n`,
				[]any{ownerChats}},
			{`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
			  INSERT INTO suggestion_cache (id, space_id, canonical_id, message_id, model, prompt, target_rev,
			    generation, written_at) SELECT i, ?, 'group', 'm' || i, 'm', 'p', 0, 1, 2 FROM n`,
				[]any{ownerRows, family}},
			{`INSERT INTO suggestion_chats (cache_id, owner_id, chat_key, chat_epoch)
			  SELECT id, 'ana', 'chat-' || (id % ?), 1 FROM suggestion_cache`, []any{ownerChats}},
			{`INSERT INTO suggestion_dependencies (cache_id, owner_id, chat_key, memory_id)
			  SELECT cache_id, owner_id, chat_key, 'memory-' || cache_id FROM suggestion_chats`, nil},
			{`INSERT INTO suggestion_options (cache_id, position, text)
			  SELECT id, 0, 'Saturday works' FROM suggestion_cache`, nil},
			{`INSERT INTO suggestion_option_memories (cache_id, position, owner_id, chat_key, memory_id)
			  SELECT cache_id, 0, owner_id, chat_key, memory_id FROM suggestion_dependencies`, nil},
		} {
			if _, err := tx.ExecContext(ctx, s.sql, s.args...); err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		b.Fatal(err)
	}
}

// What a deletion's ForgetOwner costs for an account of ownerChats chats and ownerRows rows: its share of the
// deletion's one write, with the WAL's truncation the deletion now ends with, seeded afresh before each run.
func BenchmarkForgetOwnerOfAHeavyAccount(b *testing.B) {
	ctx := context.Background()
	for b.Loop() {
		b.StopTimer()
		f := control.Open(b)
		seedOwner(b, f)
		b.StartTimer()
		if err := f.Erase(ctx, func(tx *sql.Tx) error { return suggest.ForgetOwner(ctx, tx, "ana") }); err != nil {
			b.Fatal(err)
		}
		b.StopTimer()
		var left int
		if err := f.Read(ctx, func(tx *sql.Tx) error {
			return tx.QueryRowContext(ctx, "SELECT (SELECT count(*) FROM suggestion_cache) + "+
				"(SELECT count(*) FROM chat_epochs)").Scan(&left)
		}); err != nil {
			b.Fatal(err)
		}
		if left != 0 {
			b.Fatalf("ForgetOwner left %d rows and epochs; want none", left)
		}
		b.StartTimer()
	}
}
