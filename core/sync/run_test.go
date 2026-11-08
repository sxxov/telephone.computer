package sync

import (
	"context"
	"errors"
	"testing"
	"testing/synctest"
	"time"

	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/httpstub"
)

// running starts Run over s in the foreground for chatKey's chat, uploading through the strict stub of exchanges, and
// returns its memory windows and the requests they make. stop ends Run and returns what it returned.
func running(t *testing.T, s *store.Store, exchanges ...httpstub.Exchange) (windows *Sync, seen *bearers,
	stop func() error,
) {
	seen = &bearers{next: httpstub.New(t, exchanges...).Transport}
	windows = syncOf(s, seen, host{token: "t"})
	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan error, 1)
	go func() { done <- windows.Run(ctx, func() []string { return []string{chatKey} }) }()
	return windows, seen, func() error {
		cancel()
		return <-done
	}
}

// arrive writes l in chatKey's chat.
func arrive(ctx context.Context, s *store.Store, l line) error {
	return s.Write(ctx, func(q *coredb.Queries) error {
		_, err := inserted(ctx, q, chatKey, l)
		return err
	})
}

// In the foreground a window uploads again when it is due, and a message written meanwhile is planned at the next
// pass, at most commitPass after the last.
func TestRunUploadsWhenDueAndPacesCommits(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		accepted, err1 := answer(uploaded("M1"), pendingAfter(time.Minute))
		acknowledged, err2 := answer(uploaded("M1"), receipt)
		// M2 arrives a minute after M1, which is its context.
		second, err3 := answer(sent(keyed(&apiv1.UploadWindowRequest{Kind: apiv1.WindowKind_WINDOW_KIND_LIVE,
			Messages: wires(arrived("M1", "M2")[1]), Context: wires(arrived("M1")...)})), receipt)
		if err := errors.Join(err1, err2, err3); err != nil {
			t.Fatal(err)
		}
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), seeded([]string{chatKey}, arrived("M1")...)); err != nil {
			t.Fatal(err)
		}
		start := time.Now()
		_, seen, stop := running(t, s, accepted, acknowledged, second)
		for _, step := range []struct {
			name     string
			at       time.Duration
			arrives  []line // a message that arrives
			requests int    // so far
		}{
			{name: "the first pass uploads at once", requests: 1},
			{name: "a message arrives, and waits for the pace", at: time.Second, arrives: arrived("M1", "M2")[1:], requests: 1},
			{name: "still within the pace", at: commitPass - time.Millisecond, requests: 1},
			{name: "the pace is over, and the message uploads", at: commitPass, requests: 2},
			{name: "the first window is due again", at: time.Minute, requests: 3},
			{name: "nothing is left to upload", at: time.Hour, requests: 3},
		} {
			time.Sleep(time.Until(start.Add(step.at)))
			for _, l := range step.arrives {
				if err := arrive(t.Context(), s, l); err != nil {
					t.Fatal(err)
				}
			}
			synctest.Wait()
			if got := seen.requests(); got != step.requests {
				t.Fatalf("%s: %d uploads so far, want %d", step.name, got, step.requests)
			}
		}
		if err := stop(); !errors.Is(err, context.Canceled) {
			t.Errorf("Run = %v, want it to end with its context", err)
		}
	})
}

// A Kick, as when the network is back, passes at once, within the pace a commit keeps.
func TestAKickPassesAtOnce(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		acknowledged, err := answer(uploaded("M1"), receipt)
		if err != nil {
			t.Fatal(err)
		}
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), seeded([]string{chatKey})); err != nil {
			t.Fatal(err)
		}
		windows, seen, stop := running(t, s, acknowledged)
		synctest.Wait()
		if err := arrive(t.Context(), s, arrived("M1")[0]); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if got := seen.requests(); got != 0 {
			t.Fatalf("%d uploads before the kick, want none within the pace", got)
		}
		windows.Kick()
		synctest.Wait()
		if got := seen.requests(); got != 1 {
			t.Errorf("%d uploads after the kick, want 1", got)
		}
		if err := stop(); !errors.Is(err, context.Canceled) {
			t.Errorf("Run = %v, want it to end with its context", err)
		}
	})
}
