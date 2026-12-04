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

	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/backend"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/harness/stub"
)

// startRun starts Run over s in the foreground, uploading through the strict stub, and returns its memory windows and
// the stub. stop ends Run, and returns once Run has. The stub's server funds backend.ChatKey's chat in an answer
// that holds for a day, longer than any test runs, answers the read after each of kicks Kicks with Not Modified, and
// then exchanges.
func startRun(t *testing.T, s *store.Store, kicks int, exchanges ...stub.Exchange) (windows *Sync,
	stubbed *http.Client, stop func(),
) {
	funded := backend.MakePaidState(1, backend.ChatKey)
	tag, err1 := backend.DeriveETag(funded)
	first, err2 := backend.AnswerState("", funded, 24*time.Hour)
	unchanged, err3 := backend.AnswerState(tag, nil, 24*time.Hour)
	if err := errors.Join(err1, err2, err3); err != nil {
		t.Fatal(err)
	}
	reads := []stub.Exchange{first}
	for range kicks {
		reads = append(reads, unchanged)
	}
	stubbed = stub.New(t, append(reads, exchanges...)...)
	windows = newSync(s, stubbed.Transport, app.Host{Token: "t"})
	return windows, stubbed, startWindows(t, windows)
}

// startWindows starts Run over windows in the foreground. stop ends Run, and returns once Run has.
func startWindows(t *testing.T, windows *Sync) (stop func()) {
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

// countUploads counts the uploads the stub's server was sent.
func countUploads(stubbed *http.Client) (int, error) {
	_, sent, err := backend.MeasureSends(stubbed, time.Time{})
	return len(sent), err
}

// arrive writes l in backend.ChatKey's chat.
func arrive(ctx context.Context, s *store.Store, l line) error {
	return s.Write(ctx, func(q *coredb.Queries) error {
		_, err := insertLine(ctx, q, backend.ChatKey, l)
		return err
	})
}

// In the foreground a window uploads again when it is due, and a message written meanwhile is planned at the next
// pass, at most commitPassGap after the last.
func TestRunUploadsWhenDueAndPacesCommits(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		accepted, err1 := backend.AnswerUpload(prepareUpload("M1"), backend.AnswerPending(time.Minute))
		acknowledged, err2 := backend.AnswerUpload(prepareUpload("M1"), backend.Receipt)
		// M2 arrives a minute after M1, which is its context.
		second, err3 := backend.AnswerUpload(prepareSent(addKeys(&apiv1.UploadWindowRequest{
			Kind:     apiv1.WindowKind_WINDOW_KIND_LIVE,
			Messages: buildWires(makeArrivals("M1", "M2")[1]), Context: buildWires(makeArrivals("M1")...)})), backend.Receipt)
		if err := errors.Join(err1, err2, err3); err != nil {
			t.Fatal(err)
		}
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), seedChats([]string{backend.ChatKey}, makeArrivals("M1")...)); err != nil {
			t.Fatal(err)
		}
		start := time.Now()
		_, stubbed, stop := startRun(t, s, 0, accepted, acknowledged, second)
		for _, step := range []struct {
			name     string
			at       time.Duration
			arrives  []line // a message that arrives
			requests int    // so far
		}{
			{name: "the first pass uploads at once", requests: 1},
			{name: "a message arrives, and waits for the pace", at: time.Second,
				arrives: makeArrivals("M1", "M2")[1:], requests: 1},
			{name: "still within the pace", at: commitPassGap - time.Millisecond, requests: 1},
			{name: "the pace is over, and the message uploads", at: commitPassGap, requests: 2},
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
			if got, err := countUploads(stubbed); err != nil || got != step.requests {
				t.Fatalf("%s: %d uploads so far, %v; want %d", step.name, got, err, step.requests)
			}
		}
		stop()
	})
}

// A KickRun, as when the network is back, makes a window a failed upload holds back due at once; one the server named a
// time for keeps it.
func TestAKickRunRetriesWhatAFailureHeldBack(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		start := time.Now()
		older := line{id: "H1", at: start.Add(-48 * time.Hour), sender: alice, text: "earlier"}
		newer := line{id: "H2", at: start.Add(-24 * time.Hour), sender: alice, text: "later"}
		history := apiv1.WindowKind_WINDOW_KIND_HISTORY
		// History uploads newest first: the server has no receipt for H2's window yet, and is down for H1's.
		h2 := prepareSent(addKeys(&apiv1.UploadWindowRequest{Kind: history, Messages: buildWires(newer),
			Context: buildWires(older)}))
		h1 := prepareSent(addKeys(&apiv1.UploadWindowRequest{Kind: history, Messages: buildWires(older)}))
		accepted, err1 := backend.AnswerUpload(h2, backend.AnswerPending(time.Minute))
		down, err2 := backend.RefuseUpload(h1, connect.CodeUnavailable, nil)
		retried, err3 := backend.AnswerUpload(h1, backend.Receipt)
		acknowledged, err4 := backend.AnswerUpload(h2, backend.Receipt)
		if err := errors.Join(err1, err2, err3, err4); err != nil {
			t.Fatal(err)
		}
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), seedChats([]string{backend.ChatKey}, older, newer)); err != nil {
			t.Fatal(err)
		}
		windows, stubbed, stop := startRun(t, s, 1, accepted, down, retried, acknowledged)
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
				windows.KickRun()
			}
			synctest.Wait()
			if got, err := countUploads(stubbed); err != nil || got != step.requests {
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
		if err := s.Write(t.Context(), seedChats([]string{backend.ChatKey, other}, makeArrivals("M1")...)); err != nil {
			t.Fatal(err)
		}
		if err := s.Write(t.Context(), func(q *coredb.Queries) error {
			_, err := insertLine(t.Context(), q, other, line{id: "Q1", at: time.Now(), sender: alice, text: "hi"})
			return err
		}); err != nil {
			t.Fatal(err)
		}
		paid := backend.MakePaidState(7, backend.ChatKey, other)
		tag, err := backend.DeriveETag(paid)
		if err != nil {
			t.Fatal(err)
		}
		first, err1 := backend.AnswerState("", paid, time.Minute)
		refusal, err2 := stub.AnswerConnectError(connect.NewError(connect.CodePermissionDenied, errors.New("no Space")))
		lapsed, err3 := backend.AnswerState(tag, backend.MakePaidState(8), time.Minute)
		stateURL, err4 := stub.FormatConnectGetURL(backend.Server, apiv1connect.StateServiceGetStateProcedure,
			&apiv1.GetStateRequest{})
		if err := errors.Join(err1, err2, err3, err4); err != nil {
			t.Fatal(err)
		}
		uploadURL := backend.Server + apiv1connect.ChatServiceUploadWindowProcedure
		stubbed := stub.New(t, first, stub.Expect(http.MethodPost, uploadURL,
			func(http.Header, []byte) error { return nil }, refusal), lapsed)
		windows := newSync(s, stubbed.Transport, app.Host{Token: "t"})
		stop := startWindows(t, windows)
		time.Sleep(time.Hour)
		synctest.Wait()
		stop()
		var got []string
		for _, sent := range stub.ListSent(stubbed) {
			got = append(got, sent.URL)
		}
		if want := []string{stateURL, uploadURL, stateURL}; !slices.Equal(got, want) {
			t.Errorf("the server was sent %q; want %q", got, want)
		}
	})
}

// A read of the server's state that fails assigns nothing, so Run passes on no state of the device's own: it reads
// again uploadBackoffMin later. After a refusal of one chat, the other chat the held state funds sends no window on it
// before the newer state, which funds neither, arrives.
func TestAFailedReadPassesNothingAndReadsAgainAfterUploadBackoffMin(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), seedChats([]string{backend.ChatKey, other}, makeArrivals("M1")...)); err != nil {
			t.Fatal(err)
		}
		if err := s.Write(t.Context(), func(q *coredb.Queries) error {
			_, err := insertLine(t.Context(), q, other, line{id: "Q1", at: time.Now(), sender: alice, text: "hi"})
			return err
		}); err != nil {
			t.Fatal(err)
		}
		paid := backend.MakePaidState(7, backend.ChatKey, other)
		tag, err := backend.DeriveETag(paid)
		if err != nil {
			t.Fatal(err)
		}
		first, err1 := backend.AnswerState("", paid, time.Hour)
		refusal, err2 := stub.AnswerConnectError(connect.NewError(connect.CodePermissionDenied, errors.New("no Space")))
		failed, err3 := backend.FailState(http.StatusInternalServerError)
		lapsed, err4 := backend.AnswerState(tag, backend.MakePaidState(8), time.Hour)
		if err := errors.Join(err1, err2, err3, err4); err != nil {
			t.Fatal(err)
		}
		start := time.Now()
		stubbed := stub.New(t, first, stub.Expect(http.MethodPost,
			backend.Server+apiv1connect.ChatServiceUploadWindowProcedure,
			func(http.Header, []byte) error { return nil }, refusal), failed, lapsed)
		stop := startWindows(t, newSync(s, stubbed.Transport, app.Host{Token: "t"}))
		time.Sleep(time.Hour)
		synctest.Wait()
		stop()
		reads, uploads, err := backend.MeasureSends(stubbed, start)
		if want := []time.Duration{0, 0, uploadBackoffMin}; err != nil || !slices.Equal(reads, want) || len(uploads) != 1 {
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
			answers: []*apiv1.UploadWindowResponse{backend.AnswerPending(30 * time.Second),
				backend.AnswerPending(time.Minute), backend.AnswerPending(30 * time.Second), backend.Receipt},
			reads:   []time.Duration{0, 90 * time.Second},
			uploads: []time.Duration{0, 30 * time.Second, 90 * time.Second, 2 * time.Minute},
		},
		// The first pass's writes start another commitPassGap later, and so does the receipt's.
		"a max-age of 0 reads before each pass": {
			maxAges: []time.Duration{0, 0, 0, 0},
			answers: []*apiv1.UploadWindowResponse{backend.AnswerPending(30 * time.Second), backend.Receipt},
			reads:   []time.Duration{0, commitPassGap, 30 * time.Second, 30*time.Second + commitPassGap},
			uploads: []time.Duration{0, 30 * time.Second},
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				s := coreSQLite.Open(t)
				if err := s.Write(t.Context(), seedChats([]string{backend.ChatKey}, makeArrivals("M1")...)); err != nil {
					t.Fatal(err)
				}
				paid := backend.MakePaidState(7, backend.ChatKey)
				tag, err := backend.DeriveETag(paid)
				if err != nil {
					t.Fatal(err)
				}
				var exchanges []stub.Exchange
				for i, maxAge := range tc.maxAges {
					e, err := backend.AnswerState("", paid, maxAge)
					if i > 0 {
						e, err = backend.AnswerState(tag, nil, maxAge)
					}
					if err != nil {
						t.Fatal(err)
					}
					exchanges = append(exchanges, e)
				}
				for _, res := range tc.answers {
					e, err := backend.AnswerUpload(prepareUpload("M1"), res)
					if err != nil {
						t.Fatal(err)
					}
					exchanges = append(exchanges, e)
				}
				start := time.Now()
				stubbed := stub.New(t, exchanges...)
				windows := newSync(s, stubbed.Transport, app.Host{Token: "t"})
				stop := startWindows(t, windows)
				time.Sleep(time.Hour)
				synctest.Wait()
				stop()
				if reads, uploads, err := backend.MeasureSends(stubbed, start); err != nil || !slices.Equal(reads, tc.reads) ||
					!slices.Equal(uploads, tc.uploads) {
					t.Errorf("the state was read at %v and the window uploaded at %v, %v; want %v and %v", reads,
						uploads, err, tc.reads, tc.uploads)
				}
			})
		})
	}
}

// A KickRun, as when the network is back, passes at once, within the pace a commit keeps.
func TestAKickRunPassesAtOnce(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		acknowledged, err := backend.AnswerUpload(prepareUpload("M1"), backend.Receipt)
		if err != nil {
			t.Fatal(err)
		}
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), seedChats([]string{backend.ChatKey})); err != nil {
			t.Fatal(err)
		}
		windows, stubbed, stop := startRun(t, s, 1, acknowledged)
		synctest.Wait()
		if err := arrive(t.Context(), s, makeArrivals("M1")[0]); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if got, err := countUploads(stubbed); err != nil || got != 0 {
			t.Fatalf("%d uploads before the kick, %v; want none within the pace", got, err)
		}
		windows.KickRun()
		synctest.Wait()
		if got, err := countUploads(stubbed); err != nil || got != 1 {
			t.Errorf("%d uploads after the kick, %v; want 1", got, err)
		}
		stop()
	})
}
