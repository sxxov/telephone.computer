package sync

import (
	"context"
	"testing"
	"time"
)

type drained struct {
	idle bool
	err  error
}

func drainAsync(service *Service, ctx context.Context, deadline time.Time) chan drained {
	result := make(chan drained, 1)
	go func() {
		idle, err := service.Drain(ctx, deadline)
		result <- drained{idle, err}
	}()
	return result
}

func awaitDrained(t *testing.T, result chan drained) drained {
	t.Helper()
	select {
	case got := <-result:
		return got
	case <-time.After(15 * time.Second):
		t.Fatal("drain did not return")
		return drained{}
	}
}

func TestADrainWaitsForTheQuietWindowThenReturnsOnceTheWindowCommitted(t *testing.T) {
	db, store := openTestStore(t)
	// The clock starts at the real time the messages are observed, so their live window is ten seconds away.
	clock := newFakeClock(time.Now())
	api := newFakeAPI(t, clock)
	service, _ := startTestService(t, testConfig(db, api, clock), store)
	saveMessage(t, store, "m0", time.Now().Add(-time.Minute), "arrived in the background")
	result := drainAsync(service, context.Background(), clock.Now().Add(8*time.Minute))
	select {
	case <-result:
		t.Fatal("drained before the window was due")
	case <-time.After(50 * time.Millisecond):
	}
	got := drained{}
	finished := false
	advanceUntil(t, clock, time.Second, func() bool {
		select {
		case got = <-result:
			finished = true
		default:
		}
		return finished
	})
	if got.err != nil || !got.idle || itemsIn(t, db, "done") != 1 || len(api.received()) != 1 {
		t.Fatalf("drain = %+v, done %d, windows %d", got, itemsIn(t, db, "done"), len(api.received()))
	}
	pending, err := service.Pending(context.Background(), clock.Now().Add(8*time.Minute))
	if err != nil || pending {
		t.Fatalf("pending after the drain = %v, %v", pending, err)
	}
}

func TestADrainLeavesAChatNoGroupFundsForItsRecheck(t *testing.T) {
	db, store := openTestStore(t)
	saveMessage(t, store, "m0", time.Now().Add(-time.Hour), "unfunded")
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	api.notEntitled[testChat.Key()] = true
	service, _ := startTestService(t, testConfig(db, api, clock), store)
	got := awaitDrained(t, drainAsync(service, context.Background(), clock.Now().Add(8*time.Minute)))
	// Parked for the hour-long recheck: nothing more is due within the budget.
	asked := api.count("POST " + chatPath(testChat.Key(), "/upload-lock"))
	if got.err != nil || !got.idle || asked != 1 || itemsIn(t, db, "done") != 0 || len(api.received()) != 0 {
		t.Fatalf("drain = %+v after %d lock requests", got, asked)
	}
}

func TestADrainEndsAtItsDeadlineOrWhenCancelled(t *testing.T) {
	db, store := openTestStore(t)
	saveMessage(t, store, "m0", time.Now().Add(-time.Hour), "held elsewhere")
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	// Another device streams the chat, so its item waits for that lock.
	api.otherDevice[testChat.Key()] = true
	service, _ := startTestService(t, testConfig(db, api, clock), store)
	ctx, cancel := context.WithCancel(context.Background())
	result := drainAsync(service, ctx, clock.Now().Add(8*time.Minute))
	select {
	case <-result:
		t.Fatal("drained while the chat's lock was still due within the budget")
	case <-time.After(100 * time.Millisecond):
	}
	cancel()
	if got := awaitDrained(t, result); got.err != nil || got.idle {
		t.Fatalf("cancelled drain = %+v", got)
	}
	deadline := clock.Now().Add(time.Minute)
	result = drainAsync(service, context.Background(), deadline)
	got := drained{}
	finished := false
	advanceUntil(t, clock, 10*time.Second, func() bool {
		select {
		case got = <-result:
			finished = true
		default:
		}
		return finished
	})
	if got.err != nil || got.idle || clock.Now().Before(deadline) {
		t.Fatalf("drain at its deadline = %+v at %v", got, clock.Now())
	}
}

func TestADrainOfAServiceBlockedOnTheDeviceReturnsAtOnce(t *testing.T) {
	db, store := openTestStore(t)
	saveMessage(t, store, "m0", time.Now().Add(-time.Hour), "not registered")
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	// The API does not know the phone, and cannot register it now.
	api.unregisteredDevice = true
	api.device.failures = 1000
	service, hints := startTestService(t, testConfig(db, api, clock), store)
	awaitStatus(t, hints, func() bool {
		status, err := service.Status(context.Background())
		return err == nil && status.State == "device_unregistered"
	})
	got := awaitDrained(t, drainAsync(service, context.Background(), clock.Now().Add(8*time.Minute)))
	if got.err != nil || !got.idle {
		t.Fatalf("drain of a halted service = %+v", got)
	}
}
