package localmatrix

import (
	"context"
	"path/filepath"
	"sync"
	"testing"
)

func TestBeginSendDispatchClaimsQueuedCommandOnce(t *testing.T) {
	ctx := context.Background()
	db, store := openOutboxTestStore(t, filepath.Join(t.TempDir(), "connector.db"))
	defer db.Close()

	command := testSendCommand("account-a", "command-a")
	claimed, err := store.ClaimSend(ctx, command, "txn-a", "$event-a")
	if err != nil {
		t.Fatal(err)
	}
	if claimed.Status != SendQueued {
		t.Fatalf("fresh command status = %q, want queued", claimed.Status)
	}

	if _, err := store.BeginSendDispatch(ctx, "account-a", "command-a", claimed.SourceTransactionID); err != nil {
		t.Fatalf("first dispatch claim failed: %v", err)
	}
	if _, err := store.BeginSendDispatch(ctx, "account-a", "command-a", claimed.SourceTransactionID); err == nil {
		t.Fatal("second dispatch claim succeeded for an already-started command")
	}
}

func TestConcurrentBeginSendDispatchHasOneWinner(t *testing.T) {
	ctx := context.Background()
	db, store := openOutboxTestStore(t, filepath.Join(t.TempDir(), "connector.db"))
	defer db.Close()

	claimed, err := store.ClaimSend(ctx, testSendCommand("account-a", "command-a"), "txn-a", "$event-a")
	if err != nil {
		t.Fatal(err)
	}

	start := make(chan struct{})
	results := make(chan error, 2)
	var callers sync.WaitGroup
	for range 2 {
		callers.Add(1)
		go func() {
			defer callers.Done()
			<-start
			_, beginErr := store.BeginSendDispatch(ctx, "account-a", "command-a", claimed.SourceTransactionID)
			results <- beginErr
		}()
	}
	close(start)
	callers.Wait()
	close(results)

	successes := 0
	failures := 0
	for err := range results {
		if err == nil {
			successes++
		} else {
			failures++
		}
	}
	if successes != 1 || failures != 1 {
		t.Fatalf("concurrent dispatch claims: %d successes, %d rejections; want one each", successes, failures)
	}
}

func TestRestartBeforeDispatchMarkerLeavesCommandQueued(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "connector.db")
	db, store := openOutboxTestStore(t, path)
	command := testSendCommand("account-a", "command-a")
	claimed, err := store.ClaimSend(ctx, command, "txn-a", "$event-a")
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	db, store = openOutboxTestStore(t, path)
	defer db.Close()
	replayed, err := store.ClaimSend(ctx, command, "txn-candidate", "$event-candidate")
	if err != nil {
		t.Fatal(err)
	}
	if replayed.Status != SendQueued || replayed.SourceTransactionID != claimed.SourceTransactionID || replayed.EventID != claimed.EventID {
		t.Fatalf("restart changed a never-started claim: %+v", replayed)
	}
	if _, err := store.BeginSendDispatch(ctx, "account-a", "command-a", replayed.SourceTransactionID); err != nil {
		t.Fatalf("never-started command was not dispatchable after restart: %v", err)
	}
}

func TestRestartAfterDispatchMarkerMakesOutcomeUnknown(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "connector.db")
	db, store := openOutboxTestStore(t, path)
	command := testSendCommand("account-a", "command-a")
	claimed, err := store.ClaimSend(ctx, command, "txn-a", "$event-a")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.BeginSendDispatch(ctx, "account-a", "command-a", claimed.SourceTransactionID); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	db, store = openOutboxTestStore(t, path)
	defer db.Close()
	replayed, err := store.ClaimSend(ctx, command, "txn-candidate", "$event-candidate")
	if err != nil {
		t.Fatal(err)
	}
	if replayed.Status != SendOutcomeUnknown || replayed.SourceTransactionID != claimed.SourceTransactionID || replayed.EventID != claimed.EventID {
		t.Fatalf("started command did not recover as outcome_unknown: %+v", replayed)
	}
	if _, err := store.BeginSendDispatch(ctx, "account-a", "command-a", replayed.SourceTransactionID); err == nil {
		t.Fatal("recovered command was dispatchable again")
	}
}

func TestExactClaimReplayCannotStartAnotherDispatch(t *testing.T) {
	ctx := context.Background()
	db, store := openOutboxTestStore(t, filepath.Join(t.TempDir(), "connector.db"))
	defer db.Close()
	command := testSendCommand("account-a", "command-a")
	first, err := store.ClaimSend(ctx, command, "txn-a", "$event-a")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.BeginSendDispatch(ctx, "account-a", "command-a", first.SourceTransactionID); err != nil {
		t.Fatal(err)
	}

	replay, err := store.ClaimSend(ctx, command, "txn-new-candidate", "$event-new-candidate")
	if err != nil {
		t.Fatal(err)
	}
	if replay.Status != SendQueued || replay.SourceTransactionID != first.SourceTransactionID || replay.EventID != first.EventID {
		t.Fatalf("exact replay did not retain original claim: %+v", replay)
	}
	if _, err := store.BeginSendDispatch(ctx, "account-a", "command-a", replay.SourceTransactionID); err == nil {
		t.Fatal("exact replay started a second dispatch")
	}
}

func TestRetryableFailureCannotBeImplicitlyRedispatched(t *testing.T) {
	ctx := context.Background()
	db, store := openOutboxTestStore(t, filepath.Join(t.TempDir(), "connector.db"))
	defer db.Close()
	command := testSendCommand("account-a", "command-a")
	claimed, err := store.ClaimSend(ctx, command, "txn-a", "$event-a")
	if err != nil {
		t.Fatal(err)
	}
	failed, err := store.UpdateSendStatus(ctx, "account-a", "command-a", claimed.SourceTransactionID, SendRetryableFailure)
	if err != nil || failed.Status != SendRetryableFailure {
		t.Fatalf("record retryable failure: %+v, %v", failed, err)
	}

	replay, err := store.ClaimSend(ctx, command, "txn-retry", "$event-retry")
	if err != nil {
		t.Fatal(err)
	}
	if replay.Status != SendRetryableFailure || replay.SourceTransactionID != claimed.SourceTransactionID || replay.EventID != claimed.EventID {
		t.Fatalf("replay changed failed command: %+v", replay)
	}
	if _, err := store.BeginSendDispatch(ctx, "account-a", "command-a", replay.SourceTransactionID); err == nil {
		t.Fatal("retryable failure was implicitly redispatched")
	}
	if _, err := store.UpdateSendStatus(ctx, "account-a", "command-a", replay.SourceTransactionID, SendQueued); err == nil {
		t.Fatal("retryable failure was implicitly reset to queued")
	}
}
