package sync

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"
	"unicode/utf8"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"

	"telephone.computer/core/host/hosttest"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/core/sync/windowtest"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/httpstub"
	"telephone.computer/shared/logtest"
)

// The device is the durable queue: a window the server accepted outlives the server's restart, which loses its run,
// and the core's, and is uploaded again once due until its receipt, which it is acknowledged by once.
func TestAWindowSurvivesARestartOfTheServerAndIsAcknowledgedOnce(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		lines := arrived("M1", "M2", "M3")
		lines[1].sender = self
		want := sent(keyed(&apiv1.UploadWindowRequest{
			Kind: apiv1.WindowKind_WINDOW_KIND_LIVE, Messages: wires(lines...), Self: []string{self},
		}))
		accepted, err1 := windowtest.Answer(want, windowtest.PendingAfter(time.Minute))
		down, err2 := windowtest.Refuse(want, connect.CodeUnavailable, nil)
		acknowledged, err3 := windowtest.Answer(want, windowtest.Receipt)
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
		if err := s.Write(t.Context(), seeded([]string{windowtest.ChatKey}, lines...)); err != nil {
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
			next, err := syncOf(s, server, hosttest.Host{Token: "t"}).Pass(t.Context(), assigned(windowtest.ChatKey), true)
			if want := start.Add(step.next); err != nil || step.next == 0 && !next.IsZero() ||
				step.next != 0 && !next.Equal(want) {
				t.Fatalf("%s: Pass = %v, %v; want %v (zero for none)", step.name, next, err, step.next)
			}
		}
	})
}

// answered is an upload of the window uploaded("M1") answered by res, or refused with code, with header.
type answered struct {
	res    *apiv1.UploadWindowResponse
	code   connect.Code
	header http.Header
}

func (a answered) exchange() (httpstub.Exchange, error) {
	if a.res != nil {
		return windowtest.Answer(uploaded("M1"), a.res)
	}
	return windowtest.Refuse(uploaded("M1"), a.code, a.header)
}

// carrying is the answer to an upload of any window that carries the sentinel.
func (a answered) carrying() (httpstub.Exchange, error) {
	e, err := a.exchange()
	carries := func(_ http.Header, body []byte) error {
		if !bytes.Contains(body, []byte(logtest.Sentinel)) {
			return errors.New("the window does not carry the sentinel")
		}
		return nil
	}
	return httpstub.Checked(e.Request.Method, e.Request.URL, carries, e.Response), err
}

// summarised is a pending answer that asks for the window again after after, with the summary of its processing.
func summarised(after time.Duration) *apiv1.UploadWindowResponse {
	res := windowtest.PendingAfter(after)
	res.Summary = &apiv1.WindowSummary{Memories: 2, Replyable: []string{"M1"}}
	return res
}

// answerCases are each answer the server gives an upload of uploaded("M1"), and what each leaves.
var answerCases = map[string]struct {
	host   hosttest.Host
	answer *answered     // nil: nothing is sent
	next   time.Duration // after the pass; 0 when none waits
	err    error         // the pass's, which leaves the window due
	code   connect.Code  // the pass's error's, which leaves the window due
	held   bool          // the chat uploads nothing more, not even a message that arrives later
}{
	"a receipt forgets the window": {answer: &answered{res: windowtest.Receipt}},
	"a chat in no active Space forgets its windows and uploads nothing more": {
		answer: &answered{code: connect.CodePermissionDenied}, held: true,
	},
	"a window the server finds invalid is forgotten":        {answer: &answered{code: connect.CodeInvalidArgument}},
	"a window the server refuses in its state is forgotten": {answer: &answered{code: connect.CodeFailedPrecondition}},
	"a summary without a receipt keeps it for the delay asked": {answer: &answered{res: summarised(30 * time.Second)},
		next: 30 * time.Second},
	"an answer with neither waits a backoff": {answer: &answered{res: unanswered}, next: backoffMin},
	"a refusal for quota waits its Retry-After": {answer: &answered{code: connect.CodeResourceExhausted,
		header: http.Header{"Retry-After": {"120"}}}, next: 2 * time.Minute},
	"a server that is down waits a backoff": {answer: &answered{code: connect.CodeUnavailable}, next: backoffMin},
	"a server that serves no uploads waits the longest backoff": {answer: &answered{code: connect.CodeUnimplemented},
		next: backoffMax},
	"a revoked session leaves it due": {answer: &answered{code: connect.CodeUnauthenticated},
		code: connect.CodeUnauthenticated},
	"signed out, nothing is sent": {host: hosttest.Host{}, err: ErrSignedOut},
	"a keychain that cannot be read sends nothing, and is not signed out": {host: hosttest.Host{Token: "t", Locked: true},
		err: hosttest.ErrLocked},
}

func TestEachAnswerDecidesWhenTheWindowUploadsNext(t *testing.T) {
	t.Parallel()
	for name, tc := range answerCases {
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
				if err := s.Write(t.Context(), seeded([]string{windowtest.ChatKey}, arrived("M1")...)); err != nil {
					t.Fatal(err)
				}
				h := tc.host
				if tc.err == nil {
					h.Token = "t"
				}
				next, err := syncOf(s, httpstub.New(t, exchanges...).Transport, h).Pass(t.Context(),
					assigned(windowtest.ChatKey), true)
				failed := tc.err != nil || tc.code != 0
				switch {
				case tc.err != nil && !errors.Is(err, tc.err), tc.code != 0 && connect.CodeOf(err) != tc.code,
					!failed && err != nil:
					t.Fatalf("Pass = %v; want %v %v", err, tc.err, tc.code)
				case !failed && tc.next == 0 && !next.IsZero(), tc.next != 0 && time.Until(next) != tc.next:
					t.Errorf("the next upload is at %v, want in %v (0 for none)", next, tc.next)
				}
				if tc.held {
					// A minute later another message arrives, and the next pass sends nothing.
					time.Sleep(time.Minute)
					if err := arrive(t.Context(), s, arrived("M1", "M2")[1]); err != nil {
						t.Fatal(err)
					}
					next, err := syncOf(s, httpstub.New(t).Transport, h).Pass(t.Context(), assigned(windowtest.ChatKey), true)
					if err != nil || !next.IsZero() {
						t.Errorf("the next pass = %v, %v; want nothing to upload", next, err)
					}
				}
				if !failed {
					return
				}
				acknowledged, err := windowtest.Answer(uploaded("M1"), windowtest.Receipt)
				if err != nil {
					t.Fatal(err)
				}
				// Signed in again, the window uploads at once.
				next, err = syncOf(s, httpstub.New(t, acknowledged).Transport, hosttest.Host{Token: "t"}).Pass(t.Context(),
					assigned(windowtest.ChatKey), true)
				if err != nil || !next.IsZero() {
					t.Errorf("the next pass = %v, %v; want the window acknowledged", next, err)
				}
			})
		})
	}
}

// No error a pass ends with holds a message's text, a participant's name or the session token, whatever the server
// answers (answerCases) and whatever the host does.
func TestNoErrorOfAPassHoldsContentOrTheToken(t *testing.T) {
	t.Parallel()
	cases := map[string]struct {
		host   hosttest.Host
		answer *answered
	}{"a host's answer with no outcome": {host: hosttest.Host{Unset: true}}}
	for name, tc := range answerCases {
		cases[name] = struct {
			host   hosttest.Host
			answer *answered
		}{tc.host, tc.answer}
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				var exchanges []httpstub.Exchange
				if tc.answer != nil {
					e, err := tc.answer.carrying()
					if err != nil {
						t.Fatal(err)
					}
					exchanges = append(exchanges, e)
				}
				s := coreSQLite.Open(t)
				said := line{id: "M1", at: time.Now(), sender: alice, text: logtest.Sentinel}
				if err := s.Write(t.Context(), seeded([]string{windowtest.ChatKey}, said)); err != nil {
					t.Fatal(err)
				}
				if err := s.Write(t.Context(), func(q *coredb.Queries) error {
					return q.SetPerson(t.Context(), coredb.SetPersonParams{Network: testNetwork, ID: alice,
						Name: logtest.Sentinel})
				}); err != nil {
					t.Fatal(err)
				}
				h := tc.host
				if h.Token != "" || tc.answer != nil {
					h.Token = "session-" + logtest.Sentinel
				}
				_, err := syncOf(s, httpstub.New(t, exchanges...).Transport, h).Pass(t.Context(), assigned(windowtest.ChatKey), true)
				if err == nil {
					return
				}
				if form, held := logtest.Holds(fmt.Sprintf("%v %+v %#v", err, err, err)); held {
					t.Errorf("the pass's error holds the sentinel, %s: %v", form, err)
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
			req.Self = []string{self} // The owner's D1 row identifies them in both windows.
			e, err := windowtest.Answer(sent(req), windowtest.Receipt)
			if err != nil {
				t.Fatal(err)
			}
			exchanges = append(exchanges, e)
		}
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), seeded([]string{windowtest.ChatKey}, append(day1, day2...)...)); err != nil {
			t.Fatal(err)
		}
		next, err := syncOf(s, httpstub.New(t, exchanges...).Transport, hosttest.Host{Token: "t"}).Pass(t.Context(),
			assigned(windowtest.ChatKey), true)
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
					e, err := windowtest.Answer(tc.want, windowtest.Receipt)
					if err != nil {
						t.Fatal(err)
					}
					exchanges = append(exchanges, e)
				}
				s := coreSQLite.Open(t)
				if err := s.Write(t.Context(), seeded([]string{windowtest.ChatKey}, arrived("M1")...)); err != nil {
					t.Fatal(err)
				}
				// The window is cut, then its message changes before it uploads.
				if err := syncOf(s, httpstub.New(t).Transport, hosttest.Host{Token: "t"}).plan(t.Context(),
					`["`+windowtest.ChatKey+`"]`, `"1"`); err != nil {
					t.Fatal(err)
				}
				if err := s.Write(t.Context(), func(q *coredb.Queries) error { return tc.change(t.Context(), q) }); err != nil {
					t.Fatal(err)
				}
				next, err := syncOf(s, httpstub.New(t, exchanges...).Transport, hosttest.Host{Token: "t"}).Pass(t.Context(),
					assigned(windowtest.ChatKey), true)
				if err != nil || !next.IsZero() {
					t.Errorf("Pass = %v, %v; want the window gone", next, err)
				}
			})
		})
	}
}

// Signed out, the device forgets every window and every chat's plan, of the user who signed out: a chat the next user's
// state lists plans afresh. A keychain it cannot read forgets nothing.
func TestSignOutForgetsEveryWindowAndPlan(t *testing.T) {
	t.Parallel()
	keys := `["` + windowtest.ChatKey + `","` + other + `"]`
	for name, tc := range map[string]struct {
		host   hosttest.Host
		err    error
		forgot bool
	}{
		"signed out":                     {host: hosttest.Host{}, err: ErrSignedOut, forgot: true},
		"a keychain that cannot be read": {host: hosttest.Host{Token: "t", Locked: true}, err: hosttest.ErrLocked},
	} {
		t.Run(name, func(t *testing.T) {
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
				if err := syncOf(s, httpstub.New(t).Transport, hosttest.Host{Token: "t"}).plan(t.Context(), keys, `"1"`); err != nil {
					t.Fatal(err)
				}
				_, err := syncOf(s, httpstub.New(t).Transport, tc.host).Pass(t.Context(), assigned(windowtest.ChatKey, other), true)
				if !errors.Is(err, tc.err) {
					t.Fatalf("Pass = %v; want %v", err, tc.err)
				}
				var chats []coredb.PlannedChatsRow
				var next int64
				if err := s.Read(t.Context(), func(q *coredb.Queries) (err error) {
					if chats, err = q.PlannedChats(t.Context(), keys); err != nil {
						return err
					}
					next, err = q.NextUpload(t.Context(), keys)
					return err
				}); err != nil {
					t.Fatal(err)
				}
				for _, chat := range chats {
					if planned := chat.LiveFrom.Valid; planned == tc.forgot {
						t.Errorf("chat %s planned: %t; want %t", chat.Key, planned, !tc.forgot)
					}
				}
				if waits := next != 0; waits == tc.forgot {
					t.Errorf("a window waits: %t; want %t", waits, !tc.forgot)
				}
			})
		})
	}
}

// A window carries text and names within the API's bounds: the core shortens a longer one to its first characters.
func TestAWindowShortensTextAndNamesToTheAPIsBounds(t *testing.T) {
	t.Parallel()
	const textMax, nameMax = apiv1.WindowPart_TextMaxLen, apiv1.Participant_NameMaxLen
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		long := line{id: "M1", at: time.Now(), sender: alice, text: strings.Repeat("é", textMax+1)}
		if err := s.Write(t.Context(), seeded([]string{windowtest.ChatKey}, long)); err != nil {
			t.Fatal(err)
		}
		if err := s.Write(t.Context(), func(q *coredb.Queries) error {
			return q.SetPerson(t.Context(), coredb.SetPersonParams{Network: testNetwork, ID: alice,
				Name: strings.Repeat("名", nameMax+1)})
		}); err != nil {
			t.Fatal(err)
		}
		bounded := func(_ http.Header, body []byte) error {
			var req apiv1.UploadWindowRequest
			if err := proto.Unmarshal(body, &req); err != nil {
				return err
			}
			text, name := req.GetMessages()[0].GetParts()[0].GetText(), req.GetParticipants()[0].GetName()
			if text != strings.Repeat("é", textMax) || name != strings.Repeat("名", nameMax) {
				return fmt.Errorf("the window carries %d characters of text and %d of name, want %d and %d",
					utf8.RuneCountInString(text), utf8.RuneCountInString(name), textMax, nameMax)
			}
			return nil
		}
		acknowledged, err := windowtest.Answer(uploaded("M1"), windowtest.Receipt)
		if err != nil {
			t.Fatal(err)
		}
		stub := httpstub.New(t, httpstub.Checked(http.MethodPost, windowtest.Server+apiv1connect.ChatServiceUploadWindowProcedure,
			bounded, acknowledged.Response))
		next, err := syncOf(s, stub.Transport, hosttest.Host{Token: "t"}).Pass(t.Context(), assigned(windowtest.ChatKey), true)
		if err != nil || !next.IsZero() {
			t.Errorf("Pass = %v, %v; want the window acknowledged", next, err)
		}
	})
}

// A window carries rows of its own chat alone: one queued with another chat's row has nothing left to cite, and is
// forgotten unsent.
func TestAWindowCarriesNoRowOfAnotherChat(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), seeded([]string{windowtest.ChatKey, other})); err != nil {
			t.Fatal(err)
		}
		if err := s.Write(t.Context(), func(q *coredb.Queries) error {
			rowid, err := inserted(t.Context(), q, other, line{id: "Q1", at: time.Now(), sender: alice, text: "hi"})
			if err != nil {
				return err
			}
			chats, err := q.PlannedChats(t.Context(), `["`+windowtest.ChatKey+`"]`)
			if err != nil || len(chats) != 1 {
				return fmt.Errorf("PlannedChats = %v, %w; want windowtest.ChatKey's chat", chats, err)
			}
			return q.InsertUpload(t.Context(), coredb.InsertUploadParams{WindowKey: "w", ChatID: chats[0].ID,
				Kind: apiv1.WindowKind_WINDOW_KIND_LIVE, Rowids: fmt.Sprintf("[%d]", rowid), NextAt: time.Now().UnixMilli()})
		}); err != nil {
			t.Fatal(err)
		}
		next, err := syncOf(s, httpstub.New(t).Transport, hosttest.Host{Token: "t"}).Pass(t.Context(), assigned(windowtest.ChatKey), true)
		if err != nil || !next.IsZero() {
			t.Errorf("Pass = %v, %v; want the window forgotten unsent", next, err)
		}
	})
}

// A refusal the next window would meet alike ends the pass: the next chat's window, due still, waits for the next
// pass. That is a chat in no active Space, since the device's state is behind the server's, and the next pass, which
// reads it again, is due at once; and a server that serves no uploads yet, or cannot be reached, whose next pass is due
// backoffMin later, so the windows due go one a pass rather than back to back.
func TestARefusalTheNextWindowWouldMeetEndsThePass(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		code connect.Code
		next time.Duration // from the refusal
	}{
		"a chat in no active Space":       {code: connect.CodePermissionDenied},
		"a server that serves no uploads": {code: connect.CodeUnimplemented, next: backoffMin},
		"a server that is down":           {code: connect.CodeUnavailable, next: backoffMin},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				s := coreSQLite.Open(t)
				if err := s.Write(t.Context(), seeded([]string{other, windowtest.ChatKey}, arrived("M1")...)); err != nil {
					t.Fatal(err)
				}
				if err := s.Write(t.Context(), func(q *coredb.Queries) error {
					_, err := inserted(t.Context(), q, other, line{id: "Q1", at: time.Now(), sender: alice, text: "hi"})
					return err
				}); err != nil {
					t.Fatal(err)
				}
				refusal, err := httpstub.ConnectError(connect.NewError(tc.code, errors.New("refused")))
				if err != nil {
					t.Fatal(err)
				}
				anyWindow := func(http.Header, []byte) error { return nil }
				stub := httpstub.New(t, httpstub.Checked(http.MethodPost,
					windowtest.Server+apiv1connect.ChatServiceUploadWindowProcedure, anyWindow, refusal))
				next, err := syncOf(s, stub.Transport, hosttest.Host{Token: "t"}).Pass(t.Context(),
					assigned(other, windowtest.ChatKey), true)
				if sent := len(httpstub.SentTo(stub)); err != nil || sent != 1 || !next.Equal(time.Now().Add(tc.next)) {
					t.Errorf("Pass = %v, %v after %d uploads; want one upload, and the next pass due in %v", next, err,
						sent, tc.next)
				}
			})
		})
	}
}

// A server that serves no uploads (Unimplemented) is sent the window again backoffMax later, a wait kept as one the
// server named: a Kick, as when the device is back online, leaves it, so no return online sends every window again.
func TestAKickLeavesTheWaitOfAServerThatServesNoUploads(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), seeded([]string{windowtest.ChatKey}, arrived("M1")...)); err != nil {
			t.Fatal(err)
		}
		unserved, err := windowtest.Refuse(uploaded("M1"), connect.CodeUnimplemented, nil)
		if err != nil {
			t.Fatal(err)
		}
		refused := time.Now()
		stub := httpstub.New(t, unserved)
		windows := syncOf(s, stub.Transport, hosttest.Host{Token: "t"})
		_, err1 := windows.Pass(t.Context(), assigned(windowtest.ChatKey), true)
		windows.Kick()
		next, err2 := windows.Pass(t.Context(), assigned(windowtest.ChatKey), true)
		sent, err3 := uploads(stub)
		if err := errors.Join(err1, err2, err3); err != nil || sent != 1 || !next.Equal(refused.Add(backoffMax)) {
			t.Errorf("after a Kick, Pass = %v, %v after %d uploads; want the one upload, and the window due in %v",
				next, err, sent, backoffMax)
		}
	})
}

// Windows upload live before history, the most recently active chat first; a chat's live windows oldest first, and
// its history newest first, so the memory import walks back from today.
func TestWindowsUploadLiveFirstThenTheMostRecentlyActiveChatFirst(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		quiet := "9f2b4c1d0e8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c3d2e1f0a9b8c7d6e5f4a3b2c"
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), seeded([]string{quiet, windowtest.ChatKey})); err != nil {
			t.Fatal(err)
		}
		// Each chat has a message on each of four days, each a window of its own, which its rowids name.
		now, day := time.Now(), 24*time.Hour
		days := map[string]string{}
		for _, key := range []string{quiet, windowtest.ChatKey} {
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
		keys := `["` + quiet + `","` + windowtest.ChatKey + `"]`
		if err := syncOf(s, httpstub.New(t).Transport, hosttest.Host{Token: "t"}).plan(t.Context(), keys, `"1"`); err != nil {
			t.Fatal(err)
		}
		var due []coredb.DueUploadsRow
		if err := s.Read(t.Context(), func(q *coredb.Queries) (err error) {
			due, err = q.DueUploads(t.Context(), coredb.DueUploadsParams{Live: apiv1.WindowKind_WINDOW_KIND_LIVE,
				Now: now.UnixMilli(), Keys: keys, Limit: 10})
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
		if err := s.Write(t.Context(), seeded([]string{windowtest.ChatKey}, lines...)); err != nil {
			t.Fatal(err)
		}
		// The album's two parts are rows planBatch and planBatch+1.
		if err := s.Write(t.Context(), func(q *coredb.Queries) error {
			chat, err := q.Chat(t.Context(), windowtest.ChatKey)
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
		keys := `["` + windowtest.ChatKey + `"]`
		if err := syncOf(s, httpstub.New(t).Transport, hosttest.Host{Token: "t"}).plan(t.Context(), keys, `"1"`); err != nil {
			t.Fatal(err)
		}
		var due []coredb.DueUploadsRow
		if err := s.Read(t.Context(), func(q *coredb.Queries) (err error) {
			due, err = q.DueUploads(t.Context(), coredb.DueUploadsParams{Live: apiv1.WindowKind_WINDOW_KIND_LIVE,
				Now: time.Now().UnixMilli(), Keys: keys, Limit: planBatch})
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
