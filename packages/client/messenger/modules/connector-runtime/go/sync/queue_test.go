package sync

import (
	"context"
	"testing"
	"time"
)

func TestQueueDeduplicatesPlannedWorkAndRetriesWithBackoff(t *testing.T) {
	ctx := context.Background()
	db, _ := openTestStore(t)
	q := queue{db: db}
	now := time.Date(2026, 10, 14, 9, 0, 0, 0, time.UTC)
	key := testChat.Key()
	for range 2 {
		txn, err := db.BeginTx(ctx, nil)
		if err != nil {
			t.Fatal(err)
		}
		if err := q.enqueue(ctx, txn, kindWindow, key, "window:same", windowPayload{Identity: "same"}, now); err != nil {
			t.Fatal(err)
		}
		if err := txn.Commit(); err != nil {
			t.Fatal(err)
		}
	}
	var rows int
	if err := db.QueryRow(`SELECT count(*) FROM sync_queue`).Scan(&rows); err != nil || rows != 1 {
		t.Fatalf("planned twice: %d rows, %v", rows, err)
	}
	if history, _, err := q.next(ctx, historyLane, now); err != nil || history != nil {
		t.Fatalf("a live item reached the history lane: %+v %v", history, err)
	}
	item, _, err := q.next(ctx, liveLane, now)
	if err != nil || item == nil || item.Key != "window:same" || item.Attempts != 0 {
		t.Fatalf("next = %+v, %v", item, err)
	}
	for attempt := range maxAttempts - 1 {
		failed, err := q.retry(ctx, item, now, 0)
		if err != nil || failed {
			t.Fatalf("retry %d: failed=%v err=%v", attempt, failed, err)
		}
		waiting, due, err := q.next(ctx, liveLane, now)
		if err != nil || waiting != nil || !due.Equal(now.Add(backoff(attempt))) {
			t.Fatalf("after attempt %d: item=%+v due=%v want %v", attempt+1, waiting, due, now.Add(backoff(attempt)))
		}
		now = due
		if item, _, err = q.next(ctx, liveLane, now); err != nil || item == nil || item.Attempts != attempt+1 {
			t.Fatalf("retried item = %+v, %v", item, err)
		}
	}
	if backoff(0) != time.Second || backoff(3) != 8*time.Second || backoff(20) != retryMax {
		t.Fatalf("backoff = %v %v %v", backoff(0), backoff(3), backoff(20))
	}
	failed, err := q.retry(ctx, item, now, 0)
	if err != nil || !failed {
		t.Fatalf("the last attempt should fail the item: %v %v", failed, err)
	}
	counts, err := q.counts(ctx, now)
	if err != nil || counts.Failed != 1 || counts.Queued != 0 {
		t.Fatalf("counts = %+v, %v", counts, err)
	}
	// A failed item keeps its key: planning the same work again adds nothing.
	txn, _ := db.BeginTx(ctx, nil)
	if err := q.enqueue(ctx, txn, kindWindow, key, "window:same", windowPayload{}, now); err != nil {
		t.Fatal(err)
	}
	_ = txn.Commit()
	if counts, _ := q.counts(ctx, now); counts.Queued != 0 {
		t.Fatalf("a failed item was planned again: %+v", counts)
	}
}

func TestQueueRetryHonoursTheServersRetryAfter(t *testing.T) {
	ctx := context.Background()
	db, _ := openTestStore(t)
	q := queue{db: db}
	now := time.Date(2026, 10, 14, 9, 0, 0, 0, time.UTC)
	txn, _ := db.BeginTx(ctx, nil)
	if err := q.enqueue(ctx, txn, kindHistory, testChat.Key(), "history:a", historyPayload{}, now); err != nil {
		t.Fatal(err)
	}
	_ = txn.Commit()
	item, _, err := q.next(ctx, historyLane, now)
	if err != nil || item == nil {
		t.Fatalf("next = %+v, %v", item, err)
	}
	if _, err := q.retry(ctx, item, now, 45*time.Second); err != nil {
		t.Fatal(err)
	}
	if _, due, _ := q.next(ctx, historyLane, now); !due.Equal(now.Add(45 * time.Second)) {
		t.Fatalf("due = %v", due)
	}
}
