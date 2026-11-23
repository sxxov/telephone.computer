package sync

import (
	"context"
	"errors"
	"net/http"
	"slices"
	"testing"
	"testing/synctest"
	"time"

	"connectrpc.com/connect"

	"telephone.computer/core/host/hosttest"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/core/sync/windowtest"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/harness/stub"
)

// running starts Run over s in the foreground, uploading through the strict stub, and returns its memory windows and
// the stub. stop ends Run, and returns once Run has. The stub's server funds windowtest.ChatKey's chat in an answer
// that holds for a day, longer than any test runs, answers the read after each of kicks Kicks with Not Modified, and
// then exchanges.
func running(t *testing.T, s *store.Store, kicks int, exchanges ...stub.Exchange) (windows *Sync,
	stubbed *http.Client, stop func(),
) {
	funded := windowtest.Paid(1, windowtest.ChatKey)
	tag, err1 := windowtest.ETag(funded)
	first, err2 := windowtest.State("", funded, 24*time.Hour)
	unchanged, err3 := windowtest.State(tag, nil, 24*time.Hour)
	if err := errors.Join(err1, err2, err3); err != nil {
		t.Fatal(err)
	}
	reads := []stub.Exchange{first}
	for range kicks {
		reads = append(reads, unchanged)
	}
	stubbed = stub.New(t, append(reads, exchanges...)...)
	windows = syncOf(s, stubbed.Transport, hosttest.Host{Token: "t"})
	return windows, stubbed, started(t, windows)
}

// started starts Run over windows in the foreground. stop ends Run, and returns once Run has.
func started(t *testing.T, windows *Sync) (stop func()) {
	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan struct{})
	go func() {
		defer close(done)
		windows.Run(ctx)
	}()
	return func() {
		cancel()
		<-done
	}
}

// uploads is how many uploads the stub's server was sent.
func uploads(stubbed *http.Client) (int, error) {
	_, sent, err := windowtest.Sent(stubbed, time.Time{})
	return len(sent), err
}

// arrive writes l in windowtest.ChatKey's chat.
func arrive(ctx context.Context, s *store.Store, l line) error {
	return s.Write(ctx, func(q *coredb.Queries) error {
		_, err := inserted(ctx, q, windowtest.ChatKey, l)
		return err
	})
}

// In the foreground a window uploads again when it is due, and a message written meanwhile is planned at the next
// pass, at most commitPass after the last.
func TestRunUploadsWhenDueAndPacesCommits(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		accepted, err1 := windowtest.Answer(uploaded("M1"), windowtest.PendingAfter(time.Minute))
		acknowledged, err2 := windowtest.Answer(uploaded("M1"), windowtest.Receipt)
		// M2 arrives a minute after M1, which is its context.
		second, err3 := windowtest.Answer(sent(keyed(&apiv1.UploadWindowRequest{Kind: apiv1.WindowKind_WINDOW_KIND_LIVE,
			Messages: wires(arrived("M1", "M2")[1]), Context: wires(arrived("M1")...)})), windowtest.Receipt)
		if err := errors.Join(err1, err2, err3); err != nil {
			t.Fatal(err)
		}
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), seeded([]string{windowtest.ChatKey}, arrived("M1")...)); err != nil {
			t.Fatal(err)
		}
		start := time.Now()
		_, stubbed, stop := running(t, s, 0, accepted, acknowledged, second)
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
			if got, err := uploads(stubbed); err != nil || got != step.requests {
				t.Fatalf("%s: %d uploads so far, %v; want %d", step.name, got, err, step.requests)
			}
		}
		stop()
	})
}

// A Kick, as when the network is back, makes a window a failed upload holds back due at once; one the server named a
// time for keeps it.
func TestAKickRetriesWhatAFailureHeldBack(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		start := time.Now()
		older := line{id: "H1", at: start.Add(-48 * time.Hour), sender: alice, text: "earlier"}
		newer := line{id: "H2", at: start.Add(-24 * time.Hour), sender: alice, text: "later"}
		history := apiv1.WindowKind_WINDOW_KIND_HISTORY
		// History uploads newest first: the server has no receipt for H2's window yet, and is down for H1's.
		h2 := sent(keyed(&apiv1.UploadWindowRequest{Kind: history, Messages: wires(newer), Context: wires(older)}))
		h1 := sent(keyed(&apiv1.UploadWindowRequest{Kind: history, Messages: wires(older)}))
		accepted, err1 := windowtest.Answer(h2, windowtest.PendingAfter(time.Minute))
		down, err2 := windowtest.Refuse(h1, connect.CodeUnavailable, nil)
		retried, err3 := windowtest.Answer(h1, windowtest.Receipt)
		acknowledged, err4 := windowtest.Answer(h2, windowtest.Receipt)
		if err := errors.Join(err1, err2, err3, err4); err != nil {
			t.Fatal(err)
		}
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), seeded([]string{windowtest.ChatKey}, older, newer)); err != nil {
			t.Fatal(err)
		}
		windows, stubbed, stop := running(t, s, 1, accepted, down, retried, acknowledged)
		for _, step := range []struct {
			name     string
			at       time.Duration
			kick     bool
			requests int // so far
		}{
			{name: "the first pass uploads both", requests: 2},
			{name: "back online, the window the server was down for uploads at once", at: time.Second, kick: true,
				requests: 3},
			{name: "the other uploads when the server asked", at: time.Minute, requests: 4},
		} {
			time.Sleep(time.Until(start.Add(step.at)))
			if step.kick {
				windows.Kick()
			}
			synctest.Wait()
			if got, err := uploads(stubbed); err != nil || got != step.requests {
				t.Fatalf("%s: %d uploads so far, %v; want %d", step.name, got, err, step.requests)
			}
		}
		stop()
	})
}

// A chat the server refuses as in no active Space (PermissionDenied, whatever its message) has Run read the server's
// state again before its next upload, though the answer it holds is within its max-age: a newer state that assigns
// neither chat then forgets the other's window, so the server is sent one refused upload alone, however long the app
// stays in front.
func TestARefusalReadsTheStateAgainBeforeTheNextUpload(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), seeded([]string{windowtest.ChatKey, other}, arrived("M1")...)); err != nil {
			t.Fatal(err)
		}
		if err := s.Write(t.Context(), func(q *coredb.Queries) error {
			_, err := inserted(t.Context(), q, other, line{id: "Q1", at: time.Now(), sender: alice, text: "hi"})
			return err
		}); err != nil {
			t.Fatal(err)
		}
		paid := windowtest.Paid(7, windowtest.ChatKey, other)
		tag, err := windowtest.ETag(paid)
		if err != nil {
			t.Fatal(err)
		}
		first, err1 := windowtest.State("", paid, time.Minute)
		refusal, err2 := stub.ConnectError(connect.NewError(connect.CodePermissionDenied, errors.New("no Space")))
		lapsed, err3 := windowtest.State(tag, windowtest.Paid(8), time.Minute)
		stateURL, err4 := stub.GetURL(windowtest.Server, apiv1connect.StateServiceGetStateProcedure, &apiv1.GetStateRequest{})
		if err := errors.Join(err1, err2, err3, err4); err != nil {
			t.Fatal(err)
		}
		uploadURL := windowtest.Server + apiv1connect.ChatServiceUploadWindowProcedure
		stubbed := stub.New(t, first, stub.Checked(http.MethodPost, uploadURL,
			func(http.Header, []byte) error { return nil }, refusal), lapsed)
		windows := syncOf(s, stubbed.Transport, hosttest.Host{Token: "t"})
		stop := started(t, windows)
		time.Sleep(time.Hour)
		synctest.Wait()
		stop()
		var got []string
		for _, sent := range stub.SentTo(stubbed) {
			got = append(got, sent.URL)
		}
		if want := []string{stateURL, uploadURL, stateURL}; !slices.Equal(got, want) {
			t.Errorf("the server was sent %q; want %q", got, want)
		}
	})
}

// A read of the server's state that fails assigns nothing, so Run passes on no state of the device's own: it reads
// again backoffMin later. After a refusal of one chat, the other chat the held state funds sends no window on it before
// the newer state, which funds neither, arrives.
func TestAFailedReadPassesNothingAndReadsAgainAfterBackoffMin(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), seeded([]string{windowtest.ChatKey, other}, arrived("M1")...)); err != nil {
			t.Fatal(err)
		}
		if err := s.Write(t.Context(), func(q *coredb.Queries) error {
			_, err := inserted(t.Context(), q, other, line{id: "Q1", at: time.Now(), sender: alice, text: "hi"})
			return err
		}); err != nil {
			t.Fatal(err)
		}
		paid := windowtest.Paid(7, windowtest.ChatKey, other)
		tag, err := windowtest.ETag(paid)
		if err != nil {
			t.Fatal(err)
		}
		first, err1 := windowtest.State("", paid, time.Hour)
		refusal, err2 := stub.ConnectError(connect.NewError(connect.CodePermissionDenied, errors.New("no Space")))
		failed, err3 := windowtest.StateFailed(http.StatusInternalServerError)
		lapsed, err4 := windowtest.State(tag, windowtest.Paid(8), time.Hour)
		if err := errors.Join(err1, err2, err3, err4); err != nil {
			t.Fatal(err)
		}
		start := time.Now()
		stubbed := stub.New(t, first, stub.Checked(http.MethodPost,
			windowtest.Server+apiv1connect.ChatServiceUploadWindowProcedure,
			func(http.Header, []byte) error { return nil }, refusal), failed, lapsed)
		stop := started(t, syncOf(s, stubbed.Transport, hosttest.Host{Token: "t"}))
		time.Sleep(time.Hour)
		synctest.Wait()
		stop()
		reads, uploads, err := windowtest.Sent(stubbed, start)
		if want := []time.Duration{0, 0, backoffMin}; err != nil || !slices.Equal(reads, want) || len(uploads) != 1 {
			t.Errorf("the state was read at %v and windows uploaded at %v, %v; want reads at %v and one upload", reads,
				uploads, err, want)
		}
	})
}

// Run reads the server's state again before a pass once the answer it holds is older than its max-age, counted from
// its receipt, a 200's and a 304's alike; a max-age of 0 has it read before each pass, those a commit starts included.
// The window uploads again whenever the server asks, and each case says when the state was read and when the window
// was uploaded.
func TestRunReadsTheStateAgainOnceItsMaxAgePasses(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		maxAges []time.Duration               // of each read's answer: the first a 200, each after it a 304
		answers []*apiv1.UploadWindowResponse // to each upload, in turn
		reads   []time.Duration
		uploads []time.Duration
	}{
		"each answer holds for its max-age from its receipt": {
			maxAges: []time.Duration{time.Minute, time.Minute},
			answers: []*apiv1.UploadWindowResponse{windowtest.PendingAfter(30 * time.Second),
				windowtest.PendingAfter(time.Minute), windowtest.PendingAfter(30 * time.Second), windowtest.Receipt},
			reads:   []time.Duration{0, 90 * time.Second},
			uploads: []time.Duration{0, 30 * time.Second, 90 * time.Second, 2 * time.Minute},
		},
		// The first pass's writes start another commitPass later, and so does the receipt's.
		"a max-age of 0 reads before each pass": {
			maxAges: []time.Duration{0, 0, 0, 0},
			answers: []*apiv1.UploadWindowResponse{windowtest.PendingAfter(30 * time.Second), windowtest.Receipt},
			reads:   []time.Duration{0, commitPass, 30 * time.Second, 30*time.Second + commitPass},
			uploads: []time.Duration{0, 30 * time.Second},
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				s := coreSQLite.Open(t)
				if err := s.Write(t.Context(), seeded([]string{windowtest.ChatKey}, arrived("M1")...)); err != nil {
					t.Fatal(err)
				}
				paid := windowtest.Paid(7, windowtest.ChatKey)
				tag, err := windowtest.ETag(paid)
				if err != nil {
					t.Fatal(err)
				}
				var exchanges []stub.Exchange
				for i, maxAge := range tc.maxAges {
					e, err := windowtest.State("", paid, maxAge)
					if i > 0 {
						e, err = windowtest.State(tag, nil, maxAge)
					}
					if err != nil {
						t.Fatal(err)
					}
					exchanges = append(exchanges, e)
				}
				for _, res := range tc.answers {
					e, err := windowtest.Answer(uploaded("M1"), res)
					if err != nil {
						t.Fatal(err)
					}
					exchanges = append(exchanges, e)
				}
				start := time.Now()
				stubbed := stub.New(t, exchanges...)
				windows := syncOf(s, stubbed.Transport, hosttest.Host{Token: "t"})
				stop := started(t, windows)
				time.Sleep(time.Hour)
				synctest.Wait()
				stop()
				if reads, uploads, err := windowtest.Sent(stubbed, start); err != nil || !slices.Equal(reads, tc.reads) ||
					!slices.Equal(uploads, tc.uploads) {
					t.Errorf("the state was read at %v and the window uploaded at %v, %v; want %v and %v", reads,
						uploads, err, tc.reads, tc.uploads)
				}
			})
		})
	}
}

// A Kick, as when the network is back, passes at once, within the pace a commit keeps.
func TestAKickPassesAtOnce(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		acknowledged, err := windowtest.Answer(uploaded("M1"), windowtest.Receipt)
		if err != nil {
			t.Fatal(err)
		}
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), seeded([]string{windowtest.ChatKey})); err != nil {
			t.Fatal(err)
		}
		windows, stubbed, stop := running(t, s, 1, acknowledged)
		synctest.Wait()
		if err := arrive(t.Context(), s, arrived("M1")[0]); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if got, err := uploads(stubbed); err != nil || got != 0 {
			t.Fatalf("%d uploads before the kick, %v; want none within the pace", got, err)
		}
		windows.Kick()
		synctest.Wait()
		if got, err := uploads(stubbed); err != nil || got != 1 {
			t.Errorf("%d uploads after the kick, %v; want 1", got, err)
		}
		stop()
	})
}
