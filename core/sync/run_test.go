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
	"telephone.computer/shared/harness/sink"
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

// refusedCalls are the calls of Run's that our server refuses in the session tests, given the refusal: the second
// upload of backend.ChatKey's window, whose first the server answered pending for a minute, or the read of the state
// before it, the answer to the first read holding for that minute.
var refusedCalls = map[string]func(refusal stub.Response) ([]stub.Exchange, error){
	"an upload": func(refusal stub.Response) ([]stub.Exchange, error) {
		first, err1 := backend.AnswerState("", backend.MakePaidState(1, backend.ChatKey), 24*time.Hour)
		pending, err2 := backend.AnswerUpload(prepareUpload("M1"), backend.AnswerPending(time.Minute))
		refused, err3 := backend.BuildUploadExchange(prepareUpload("M1"), refusal)
		return []stub.Exchange{first, pending, refused}, errors.Join(err1, err2, err3)
	},
	"a read of the state": func(refusal stub.Response) ([]stub.Exchange, error) {
		first, err1 := backend.AnswerState("", backend.MakePaidState(1, backend.ChatKey), time.Minute)
		pending, err2 := backend.AnswerUpload(prepareUpload("M1"), backend.AnswerPending(time.Minute))
		refused, err3 := backend.RefuseState(refusal)
		return []stub.Exchange{first, pending, refused}, errors.Join(err1, err2, err3)
	},
}

// startRefusedRun starts Run over a core.sqlite holding backend.ChatKey's chat with one message, signed in with the
// token "t" that keychain holds, against the strict stub's exchanges, then more. The refused call is a minute in.
func startRefusedRun(t *testing.T, keychain *app.Keychain, exchanges []stub.Exchange, more ...stub.Exchange) (
	s *store.Store, windows *Sync, stubbed *http.Client, stop func(),
) {
	s = coreSQLite.Open(t)
	if err := s.Write(t.Context(), seedChats([]string{backend.ChatKey}, makeArrivals("M1")...)); err != nil {
		t.Fatal(err)
	}
	stubbed = stub.New(t, append(exchanges, more...)...)
	host := app.Host{Keychain: keychain}
	windows = newSync(s, stubbed.Transport, host)
	return s, windows, stubbed, startWindows(t, windows)
}

// A call our server refuses as signed out (the SignedOut detail), a revoked or deleted device's, ends the session: the
// keychain holds no token, and core.sqlite no window, plan or state. Run then makes no call, however long it waits,
// until a sign-in starts a session with a new token, whose state it reads at once.
func TestARefusalAsSignedOutEndsTheSession(t *testing.T) {
	t.Parallel()
	for name, refused := range refusedCalls {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				refusal, err1 := backend.RefuseSignedOut()
				exchanges, err2 := refused(refusal)
				// The new session's state assigns no chat, so the read is its one call.
				next, err3 := backend.AnswerState("", backend.MakePaidState(2), 24*time.Hour)
				if err := errors.Join(err1, err2, err3); err != nil {
					t.Fatal(err)
				}
				keychain := app.NewKeychain("t")
				s, windows, stubbed, stop := startRefusedRun(t, keychain, exchanges, next)
				defer stop()
				time.Sleep(time.Minute + 2*uploadBackoffMax) // the strict stub fails the test on any call
				synctest.Wait()
				if token := keychain.ReadToken(); token != "" {
					t.Errorf("after the refusal the keychain holds a token; want none")
				}
				if waiting, planned, state, err := readHeld(t.Context(), s); err != nil || waiting != nil || planned != nil ||
					state {
					t.Errorf("after the refusal core.sqlite holds windows of %q, plans of %q, the state: %t (%v); want none",
						waiting, planned, state, err)
				}
				signedOut := listBearers(stubbed)
				if err := windows.StartSession(t.Context(), "t-2", google); err != nil {
					t.Fatal(err)
				}
				synctest.Wait()
				want := []string{"Bearer t", "Bearer t", "Bearer t", "Bearer t-2"}
				if got := listBearers(stubbed); !slices.Equal(signedOut, want[:3]) || !slices.Equal(got, want) {
					t.Errorf("the server was sent %q signed out, then %q; want %q, then %q", signedOut, got, want[:3], want)
				}
			})
		})
	}
}

// A refusal with Unauthenticated and no SignedOut detail, as of a provider's token while the session lives, ends
// nothing: the token stays, and so do the window and its plan.
func TestARefusalWithoutTheSignedOutDetailEndsNothing(t *testing.T) {
	t.Parallel()
	for name, refused := range refusedCalls {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				refusal, err1 := backend.RefuseUnauthenticated()
				exchanges, err2 := refused(refusal)
				if err := errors.Join(err1, err2); err != nil {
					t.Fatal(err)
				}
				keychain := app.NewKeychain("t")
				s, _, stubbed, stop := startRefusedRun(t, keychain, exchanges)
				time.Sleep(time.Minute)
				synctest.Wait()
				stop() // before the call is made again
				if token := keychain.ReadToken(); token != "t" {
					t.Errorf("after the refusal the keychain holds another token, or none; want the one it held")
				}
				if waiting, planned, _, err := readHeld(t.Context(), s); err != nil ||
					!slices.Equal(waiting, []string{backend.ChatKey}) || !slices.Equal(planned, []string{backend.ChatKey}) {
					t.Errorf("after the refusal core.sqlite holds windows of %q, plans of %q (%v); want the chat's",
						waiting, planned, err)
				}
				if got := len(stub.ListSent(stubbed)); got != 3 {
					t.Errorf("the server was sent %d calls; want 3", got)
				}
			})
		})
	}
}

// A refusal as signed out that arrives once a sign-in has started a new session refuses the last session's token, and
// leaves the new one: Run reads the new session's state with it.
func TestALateRefusalOfTheLastSessionLeavesTheNewOne(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		refusal, err1 := backend.RefuseSignedOut()
		release := make(chan struct{})
		refused, err2 := backend.RefuseState(refusal)
		next, err3 := backend.AnswerState("", backend.MakePaidState(2), 24*time.Hour)
		if err := errors.Join(err1, err2, err3); err != nil {
			t.Fatal(err)
		}
		stubbed := stub.New(t, stub.HoldUntil(refused, release), next)
		keychain := app.NewKeychain("t")
		windows := newSync(coreSQLite.Open(t), stubbed.Transport, app.Host{Keychain: keychain})
		stop := startWindows(t, windows)
		defer stop()
		synctest.Wait() // the first read of the state waits for its answer
		if err := windows.StartSession(t.Context(), "t-2", google); err != nil {
			t.Fatal(err)
		}
		close(release)
		time.Sleep(2 * uploadBackoffMax)
		synctest.Wait()
		if token := keychain.ReadToken(); token != "t-2" {
			t.Errorf("after the late refusal the keychain holds another token than the new session's, or none")
		}
		if got, want := listBearers(stubbed), []string{"Bearer t", "Bearer t-2"}; !slices.Equal(got, want) {
			t.Errorf("the server was sent %q; want %q", got, want)
		}
	})
}

// A token an earlier install left (QueueLeftoverSignOut) is signed out once, at Run's first pass, carrying that token
// and never the keychain's, whatever our server answers, within a call's deadline: a session a sign-in started before
// the send keeps its token, even when our server refuses the old one as signed out, and Run reads that session's state
// with it. A KickRun after sends the old token no more.
func TestRunSignsOutALeftoverTokenOnce(t *testing.T) {
	t.Parallel()
	const leftover = "t-" + sink.Sentinel
	for name, tc := range map[string]struct {
		token   string // the keychain's, as Run starts
		answer  func() (stub.Exchange, error)
		bearers []string
	}{
		"signed out, answered": {answer: backend.AnswerSignOut, bearers: []string{"Bearer " + leftover}},
		"signed out, unanswered": {answer: func() (stub.Exchange, error) {
			e, err := backend.BuildSignOutExchange(stub.Response{})
			return stub.Hold(e), err
		}, bearers: []string{"Bearer " + leftover}},
		"signed in since, refused as signed out": {token: "t-2", answer: func() (stub.Exchange, error) {
			refusal, err := backend.RefuseSignedOut()
			if err != nil {
				return stub.Exchange{}, err
			}
			return backend.BuildSignOutExchange(refusal)
		}, bearers: []string{"Bearer " + leftover, "Bearer t-2", "Bearer t-2"}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				signOut, err1 := tc.answer()
				state := backend.MakePaidState(2)
				tag, err2 := backend.DeriveETag(state)
				first, err3 := backend.AnswerState("", state, 24*time.Hour)
				unchanged, err4 := backend.AnswerState(tag, nil, 24*time.Hour)
				if err := errors.Join(err1, err2, err3, err4); err != nil {
					t.Fatal(err)
				}
				exchanges := []stub.Exchange{signOut}
				if tc.token != "" {
					exchanges = append(exchanges, first, unchanged)
				}
				stubbed := stub.New(t, exchanges...)
				keychain := app.NewKeychain(tc.token)
				windows := newSync(coreSQLite.Open(t), stubbed.Transport, app.Host{Keychain: keychain})
				windows.QueueLeftoverSignOut(leftover)
				stop := startWindows(t, windows)
				defer stop()
				time.Sleep(time.Minute)
				synctest.Wait()
				windows.KickRun()
				time.Sleep(time.Minute + 2*uploadBackoffMax)
				synctest.Wait()
				if token := keychain.ReadToken(); token != tc.token {
					t.Errorf("after the sign-out the keychain holds another token, or none; want the one it held")
				}
				if got := listBearers(stubbed); !slices.Equal(got, tc.bearers) {
					t.Errorf("the server was sent %q; want %q", got, tc.bearers)
				}
			})
		})
	}
}

// A sign-out of a leftover token that Run's end cuts off, as the app going to the background does, had no answer: the
// next Run sends it again, once.
func TestALeftoverSignOutCutOffByRunsEndIsSentByTheNextRun(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		const leftover = "t-" + sink.Sentinel
		held, err1 := backend.BuildSignOutExchange(stub.Response{})
		answered, err2 := backend.AnswerSignOut()
		if err := errors.Join(err1, err2); err != nil {
			t.Fatal(err)
		}
		stubbed := stub.New(t, stub.Hold(held), answered)
		windows := newSync(coreSQLite.Open(t), stubbed.Transport, app.Host{Keychain: app.NewKeychain("")})
		windows.QueueLeftoverSignOut(leftover)
		stop := startWindows(t, windows)
		synctest.Wait() // the sign-out waits for its answer
		stop()
		stop = startWindows(t, windows)
		defer stop()
		time.Sleep(time.Minute)
		synctest.Wait()
		windows.KickRun()
		synctest.Wait()
		if got, want := listBearers(stubbed), []string{"Bearer " + leftover, "Bearer " + leftover}; !slices.Equal(got,
			want) {
			t.Errorf("the server was sent %q; want %q", got, want)
		}
	})
}
