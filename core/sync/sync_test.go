package sync

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"path/filepath"
	"slices"
	"testing"
	"testing/synctest"
	"time"

	"connectrpc.com/connect"

	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/httpstub"
)

// The device is the durable queue: a window the server accepted outlives the server's restart, which loses its run,
// and the core's, and is uploaded again once due until its receipt, which it is acknowledged by once.
func TestAWindowSurvivesARestartOfTheServerAndIsAcknowledgedOnce(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		want := uploaded("M1", "M2", "M3")
		accepted, err1 := answer(want, pendingAfter(time.Minute))
		down, err2 := refuse(want, http.StatusServiceUnavailable, connect.CodeUnavailable, nil)
		acknowledged, err3 := answer(want, receipt)
		if err := errors.Join(err1, err2, err3); err != nil {
			t.Fatal(err)
		}
		path := filepath.Join(t.TempDir(), "core.sqlite")
		s, err := store.Open(t.Context(), path)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			if err := s.Close(); err != nil {
				t.Error(err)
			}
		})
		if err := s.Write(t.Context(), seeded([]string{chatKey}, arrived("M1", "M2", "M3")...)); err != nil {
			t.Fatal(err)
		}
		start, server := time.Now(), &httpstub.Restartable{}
		for _, step := range []struct {
			name   string
			at     time.Duration // since the first pass
			stub   []httpstub.Exchange
			reopen bool          // the core restarts, and opens core.sqlite again
			next   time.Duration // since the first pass; 0 when none waits
		}{
			{name: "the server accepts the window, with no receipt yet", stub: []httpstub.Exchange{accepted},
				next: time.Minute},
			{name: "before it is due, nothing is uploaded", at: 30 * time.Second, next: time.Minute},
			{name: "the server restarts, and is down when it is due", at: time.Minute,
				stub: []httpstub.Exchange{down}, next: time.Minute + backoffMin},
			{name: "the core restarts, and the server, up again, gives the receipt", at: time.Minute + backoffMin,
				stub: []httpstub.Exchange{acknowledged}, reopen: true},
			{name: "once acknowledged, it is never uploaded again", at: 2 * time.Hour},
		} {
			time.Sleep(time.Until(start.Add(step.at)))
			if step.stub != nil {
				server.Restart(httpstub.New(t, step.stub...))
			}
			if step.reopen {
				if err := s.Close(); err != nil {
					t.Fatal(err)
				}
				if s, err = store.Open(t.Context(), path); err != nil {
					t.Fatal(err)
				}
			}
			next, err := syncOf(s, server, host{token: "t"}).Pass(t.Context(), []string{chatKey}, true)
			if want := start.Add(step.next); err != nil || step.next == 0 && !next.IsZero() ||
				step.next != 0 && !next.Equal(want) {
				t.Fatalf("%s: Pass = %v, %v; want %v (zero for none)", step.name, next, err, step.next)
			}
		}
	})
}

// answered is an upload of the window uploaded("M1") answered by res, or refused with code in status, with header.
type answered struct {
	res    *apiv1.UploadWindowResponse
	status int
	code   connect.Code
	header http.Header
}

func (a answered) exchange() (httpstub.Exchange, error) {
	if a.res != nil {
		return answer(uploaded("M1"), a.res)
	}
	return refuse(uploaded("M1"), a.status, a.code, a.header)
}

func TestEachAnswerDecidesWhenTheWindowUploadsNext(t *testing.T) {
	t.Parallel()
	summarised := pendingAfter(30 * time.Second)
	summarised.Summary = &apiv1.WindowSummary{Memories: 2, Replyable: []string{"M1"}}
	for name, tc := range map[string]struct {
		host   host
		answer *answered     // nil: nothing is sent
		next   time.Duration // after the pass; 0 when none waits
		err    error         // the pass's, which leaves the window due
		code   connect.Code  // the pass's error's, which leaves the window due
	}{
		"a receipt forgets the window": {answer: &answered{res: receipt}},
		"a summary without a receipt keeps it for the delay asked": {answer: &answered{res: summarised},
			next: 30 * time.Second},
		"no delay waits at least pendingMin":     {answer: &answered{res: pendingAfter(0)}, next: pendingMin},
		"an answer with neither waits a backoff": {answer: &answered{res: unanswered}, next: backoffMin},
		"a refusal for quota waits its Retry-After": {answer: &answered{status: http.StatusTooManyRequests,
			code: connect.CodeResourceExhausted, header: http.Header{"Retry-After": {"120"}}}, next: 2 * time.Minute},
		"a server that is down waits a backoff": {answer: &answered{status: http.StatusServiceUnavailable,
			code: connect.CodeUnavailable}, next: backoffMin},
		"a revoked session leaves it due": {answer: &answered{status: http.StatusUnauthorized,
			code: connect.CodeUnauthenticated}, code: connect.CodeUnauthenticated},
		"signed out, nothing is sent": {host: host{}, err: ErrSignedOut},
		"a keychain that cannot be read sends nothing, and is not signed out": {host: host{token: "t", locked: true},
			err: errLocked},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				var exchanges []httpstub.Exchange
				if tc.answer != nil {
					e, err := tc.answer.exchange()
					if err != nil {
						t.Fatal(err)
					}
					exchanges = append(exchanges, e)
				}
				s := coreSQLite.Open(t)
				if err := s.Write(t.Context(), seeded([]string{chatKey}, arrived("M1")...)); err != nil {
					t.Fatal(err)
				}
				h := tc.host
				if tc.err == nil {
					h.token = "t"
				}
				next, err := syncOf(s, httpstub.New(t, exchanges...).Transport, h).Pass(t.Context(),
					[]string{chatKey}, true)
				failed := tc.err != nil || tc.code != 0
				switch {
				case tc.err != nil && !errors.Is(err, tc.err), tc.code != 0 && connect.CodeOf(err) != tc.code,
					!failed && err != nil:
					t.Fatalf("Pass = %v; want %v %v", err, tc.err, tc.code)
				case !failed && tc.next == 0 && !next.IsZero(), tc.next != 0 && time.Until(next) != tc.next:
					t.Errorf("the next upload is at %v, want in %v (0 for none)", next, tc.next)
				}
				if !failed {
					return
				}
				acknowledged, err := answer(uploaded("M1"), receipt)
				if err != nil {
					t.Fatal(err)
				}
				// Signed in again, the window uploads at once.
				next, err = syncOf(s, httpstub.New(t, acknowledged).Transport, host{token: "t"}).Pass(t.Context(),
					[]string{chatKey}, true)
				if err != nil || !next.IsZero() {
					t.Errorf("the next pass = %v, %v; want the window acknowledged", next, err)
				}
			})
		})
	}
}

// A window carries the window.ContextMessages messages before it and each message it quotes from further back, and
// names who is who: each sender the device has a name for, and the account. History waits for no summary.
func TestAWindowCarriesItsContextAndWhoIsWho(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		before := time.Date(1999, 12, 30, 10, 0, 0, 0, time.UTC)
		var day1 []line
		for i := range 10 {
			sender := alice
			if i%2 == 1 {
				sender = bob
			}
			day1 = append(day1, line{id: fmt.Sprintf("H%d", i+1), at: before.Add(time.Duration(i) * time.Minute),
				sender: sender, text: "earlier"})
		}
		day2 := []line{
			{id: "D1", at: before.Add(24 * time.Hour), sender: self, text: "about that", replyTo: "H1"},
			{id: "D2", at: before.Add(24*time.Hour + time.Minute), sender: alice, text: "yes"},
		}
		history := apiv1.WindowKind_WINDOW_KIND_HISTORY
		// The later day uploads first, with H1, which it quotes, and the eight messages before it.
		later := &apiv1.UploadWindowRequest{Kind: history, Messages: wires(day2...),
			Context: wires(append([]line{day1[0]}, day1[2:]...)...)}
		earlier := &apiv1.UploadWindowRequest{Kind: history, Messages: wires(day1...)}
		var exchanges []httpstub.Exchange
		for _, req := range []*apiv1.UploadWindowRequest{keyed(later), keyed(earlier)} {
			e, err := answer(sent(req), receipt)
			if err != nil {
				t.Fatal(err)
			}
			exchanges = append(exchanges, e)
		}
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), seeded([]string{chatKey}, append(day1, day2...)...)); err != nil {
			t.Fatal(err)
		}
		next, err := syncOf(s, httpstub.New(t, exchanges...).Transport, host{token: "t"}).Pass(t.Context(),
			[]string{chatKey}, true)
		if err != nil || !next.IsZero() {
			t.Errorf("Pass = %v, %v; want both windows acknowledged", next, err)
		}
	})
}

// A message edited before its window uploads is uploaded as it stands, so the window carries its new revision under a
// new key; a window whose messages are all gone is forgotten unsent.
func TestAWindowUploadsItsMessagesAsTheyStand(t *testing.T) {
	t.Parallel()
	edit := arrived("M1")[0]
	edit.text, edit.edited = "message M1, edited", time.Date(2000, 1, 1, 0, 30, 0, 0, time.UTC)
	for name, tc := range map[string]struct {
		change func(context.Context, *coredb.Queries) error // of the window's one row
		want   *apiv1.UploadWindowRequest                   // nil: nothing is sent
	}{
		"an edit": {
			change: func(ctx context.Context, q *coredb.Queries) error {
				return q.EditMessage(ctx, coredb.EditMessageParams{Text: edit.text, EditedTs: edit.edited.UnixMilli(),
					Rowid: 1})
			},
			want: sent(keyed(&apiv1.UploadWindowRequest{Kind: apiv1.WindowKind_WINDOW_KIND_LIVE, Messages: wires(edit)})),
		},
		"a delete": {change: func(ctx context.Context, q *coredb.Queries) error { return q.DeleteMessage(ctx, 1) }},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				var exchanges []httpstub.Exchange
				if tc.want != nil {
					e, err := answer(tc.want, receipt)
					if err != nil {
						t.Fatal(err)
					}
					exchanges = append(exchanges, e)
				}
				s := coreSQLite.Open(t)
				if err := s.Write(t.Context(), seeded([]string{chatKey}, arrived("M1")...)); err != nil {
					t.Fatal(err)
				}
				// The window is cut, then its message changes before it uploads.
				if err := syncOf(s, httpstub.New(t).Transport, host{token: "t"}).plan(t.Context(),
					`["`+chatKey+`"]`); err != nil {
					t.Fatal(err)
				}
				if err := s.Write(t.Context(), func(q *coredb.Queries) error { return tc.change(t.Context(), q) }); err != nil {
					t.Fatal(err)
				}
				next, err := syncOf(s, httpstub.New(t, exchanges...).Transport, host{token: "t"}).Pass(t.Context(),
					[]string{chatKey}, true)
				if err != nil || !next.IsZero() {
					t.Errorf("Pass = %v, %v; want the window gone", next, err)
				}
			})
		})
	}
}

// Windows upload live before history, the most recently active chat first; a chat's live windows oldest first, and
// its history newest first, so the memory import walks back from today.
func TestWindowsUploadLiveFirstThenTheMostRecentlyActiveChatFirst(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		quiet := "9f2b4c1d0e8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c3d2e1f0a9b8c7d6e5f4a3b2c"
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), seeded([]string{quiet, chatKey})); err != nil {
			t.Fatal(err)
		}
		// Each chat has a message on each of four days, each a window of its own, which its rowids name.
		now, day := time.Now(), 24*time.Hour
		days := map[string]string{}
		for _, key := range []string{quiet, chatKey} {
			if err := s.Write(t.Context(), func(q *coredb.Queries) error {
				for i, name := range []string{"2 days ago", "yesterday", "today", "tomorrow"} {
					l := line{id: fmt.Sprintf("%.4s-%d", key, i), at: now.Add(time.Duration(i-2) * day), sender: alice}
					rowid, err := inserted(t.Context(), q, key, l)
					if err != nil {
						return err
					}
					days[fmt.Sprintf("[%d]", rowid)] = name
				}
				return nil
			}); err != nil {
				t.Fatal(err)
			}
		}
		keys := `["` + quiet + `","` + chatKey + `"]`
		if err := syncOf(s, httpstub.New(t).Transport, host{token: "t"}).plan(t.Context(), keys); err != nil {
			t.Fatal(err)
		}
		var due []coredb.DueUploadsRow
		if err := s.Read(t.Context(), func(q *coredb.Queries) (err error) {
			due, err = q.DueUploads(t.Context(), coredb.DueUploadsParams{Now: now.UnixMilli(), Keys: keys, Limit: 10})
			return err
		}); err != nil {
			t.Fatal(err)
		}
		var got []string
		for _, u := range due {
			kind, _ := u.Kind.Value()
			got = append(got, fmt.Sprintf("%.4s %s %s", u.ChatKey, kind, days[u.Rowids]))
		}
		want := []string{
			"761b live today", "761b live tomorrow", "9f2b live today", "9f2b live tomorrow",
			"761b history yesterday", "761b history 2 days ago", "9f2b history yesterday", "9f2b history 2 days ago",
		}
		if !slices.Equal(got, want) {
			t.Errorf("the windows upload in the order %q, want %q", got, want)
		}
	})
}

// A long history plans planBatch rows at a time, each row once, and a message whose parts straddle two batches stays
// whole in one window.
func TestALongHistoryPlansInBatchesEachMessageWhole(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		before := time.Now().Add(-time.Hour)
		var lines []line
		for i := range planBatch - 1 {
			lines = append(lines, line{id: fmt.Sprintf("S%d", i), at: before, sender: alice, text: "hi"})
		}
		if err := s.Write(t.Context(), seeded([]string{chatKey}, lines...)); err != nil {
			t.Fatal(err)
		}
		// The album's two parts are rows planBatch and planBatch+1.
		if err := s.Write(t.Context(), func(q *coredb.Queries) error {
			chat, err := q.Chat(t.Context(), chatKey)
			if err != nil {
				return err
			}
			for _, part := range []string{"1", "2"} {
				album := line{id: "album", at: before.Add(time.Second), sender: alice}.row(chat.ID)
				album.Part = part
				if _, err := q.InsertMessage(t.Context(), album); err != nil {
					return err
				}
			}
			return nil
		}); err != nil {
			t.Fatal(err)
		}
		keys := `["` + chatKey + `"]`
		if err := syncOf(s, httpstub.New(t).Transport, host{token: "t"}).plan(t.Context(), keys); err != nil {
			t.Fatal(err)
		}
		var due []coredb.DueUploadsRow
		if err := s.Read(t.Context(), func(q *coredb.Queries) (err error) {
			due, err = q.DueUploads(t.Context(), coredb.DueUploadsParams{Now: time.Now().UnixMilli(), Keys: keys,
				Limit: planBatch})
			return err
		}); err != nil {
			t.Fatal(err)
		}
		planned := map[int64]int{}
		var album string
		for _, u := range due {
			var rowids []int64
			if err := json.Unmarshal([]byte(u.Rowids), &rowids); err != nil {
				t.Fatal(err)
			}
			for _, rowid := range rowids {
				planned[rowid]++
				if rowid == planBatch {
					album = u.Rowids
				}
			}
		}
		if len(planned) != planBatch+1 || slices.ContainsFunc(slices.Collect(maps.Values(planned)), func(n int) bool {
			return n != 1
		}) {
			t.Errorf("the windows hold %d rows, some more than once: %v", len(planned), planned)
		}
		if want := fmt.Sprintf("[%d,%d]", planBatch, planBatch+1); album != want {
			t.Errorf("the album's window holds %s, want %s", album, want)
		}
	})
}

func TestABackoffDoublesUpToAnHour(t *testing.T) {
	t.Parallel()
	for failures, want := range map[int64]time.Duration{
		0: backoffMin, 1: 2 * backoffMin, 9: 512 * backoffMin, 10: backoffMax, 1 << 40: backoffMax,
	} {
		if got := backoff(failures); got != want {
			t.Errorf("backoff(%d) = %v, want %v", failures, got, want)
		}
	}
}
