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

	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/httpstub"
)

// running starts Run over s in the foreground for chatKey's chat, uploading through the strict stub of exchanges, and
// returns its memory windows and the stub. stop ends Run, and returns once Run has.
func running(t *testing.T, s *store.Store, exchanges ...httpstub.Exchange) (windows *Sync, stub *http.Client,
	stop func(),
) {
	stub = httpstub.New(t, exchanges...)
	windows = syncOf(t, s, stub.Transport, host{token: "t"})
	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan struct{})
	go func() {
		defer close(done)
		windows.Run(ctx, func(context.Context) (Assigned, error) { return assigned(chatKey), nil })
	}()
	return windows, stub, func() {
		cancel()
		<-done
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
		_, stub, stop := running(t, s, accepted, acknowledged, second)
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
			if got := len(httpstub.SentTo(stub)); got != step.requests {
				t.Fatalf("%s: %d uploads so far, want %d", step.name, got, step.requests)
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
		accepted, err1 := answer(h2, pendingAfter(time.Minute))
		down, err2 := refuse(h1, connect.CodeUnavailable, nil)
		retried, err3 := answer(h1, receipt)
		acknowledged, err4 := answer(h2, receipt)
		if err := errors.Join(err1, err2, err3, err4); err != nil {
			t.Fatal(err)
		}
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), seeded([]string{chatKey}, older, newer)); err != nil {
			t.Fatal(err)
		}
		windows, stub, stop := running(t, s, accepted, down, retried, acknowledged)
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
			if got := len(httpstub.SentTo(stub)); got != step.requests {
				t.Fatalf("%s: %d uploads so far, want %d", step.name, got, step.requests)
			}
		}
		stop()
	})
}

// A chat the server refuses as in no active Space has Run read the server's state again before its next upload: a
// newer state that assigns neither chat then forgets the other's window, so the server is sent one refused upload
// alone, however long the app stays in front.
func TestARefusalReadsTheStateAgainBeforeTheNextUpload(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), seeded([]string{chatKey, other}, arrived("M1")...)); err != nil {
			t.Fatal(err)
		}
		if err := s.Write(t.Context(), func(q *coredb.Queries) error {
			_, err := inserted(t.Context(), q, other, line{id: "Q1", at: time.Now(), sender: alice, text: "hi"})
			return err
		}); err != nil {
			t.Fatal(err)
		}
		first, err1 := stated("", paid(7, chatKey, other))
		refusal, err2 := httpstub.ConnectError(connect.NewError(connect.CodePermissionDenied, errors.New("no Space")))
		lapsed, err3 := stated(`"7"`, paid(8))
		stateURL, err4 := httpstub.GetURL(server, apiv1connect.StateServiceGetStateProcedure, &apiv1.GetStateRequest{})
		if err := errors.Join(err1, err2, err3, err4); err != nil {
			t.Fatal(err)
		}
		uploadURL := server + apiv1connect.ChatServiceUploadWindowProcedure
		stub := httpstub.New(t, first, httpstub.Checked(http.MethodPost, uploadURL,
			func(http.Header, []byte) error { return nil }, refusal), lapsed)
		windows := syncOf(t, s, stub.Transport, host{token: "t"})
		ctx, cancel := context.WithCancel(t.Context())
		done := make(chan struct{})
		go func() {
			defer close(done)
			windows.Run(ctx, windows.Refresh)
		}()
		time.Sleep(time.Hour)
		synctest.Wait()
		cancel()
		<-done
		var got []string
		for _, sent := range httpstub.SentTo(stub) {
			got = append(got, sent.URL)
		}
		if want := []string{stateURL, uploadURL, stateURL}; !slices.Equal(got, want) {
			t.Errorf("the server was sent %q; want %q", got, want)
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
		windows, stub, stop := running(t, s, acknowledged)
		synctest.Wait()
		if err := arrive(t.Context(), s, arrived("M1")[0]); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if got := len(httpstub.SentTo(stub)); got != 0 {
			t.Fatalf("%d uploads before the kick, want none within the pace", got)
		}
		windows.Kick()
		synctest.Wait()
		if got := len(httpstub.SentTo(stub)); got != 1 {
			t.Errorf("%d uploads after the kick, want 1", got)
		}
		stop()
	})
}
