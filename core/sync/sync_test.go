package sync

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"net/http"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
	"testing/synctest"
	"time"
	"unicode/utf8"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/backend"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/harness/templates"
	"telephone.computer/shared/window"
)

// The device is the durable queue: a window the server accepted outlives the server's restart, which loses its run,
// and the core's, and is uploaded again once due until its receipt, which it is acknowledged by once.
func TestAWindowSurvivesARestartOfTheServerAndIsAcknowledgedOnce(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		lines := makeArrivals("M1", "M2", "M3")
		lines[1].sender = self
		want := prepareSent(addKeys(&apiv1.UploadWindowRequest{
			Kind: apiv1.WindowKind_WINDOW_KIND_LIVE, Messages: buildWires(lines...), Self: []string{self},
		}))
		accepted, err1 := backend.AnswerUpload(want, backend.AnswerPending(time.Minute))
		down, err2 := backend.RefuseUpload(want, connect.CodeUnavailable, nil)
		acknowledged, err3 := backend.AnswerUpload(want, backend.Receipt)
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
		if err := s.Write(t.Context(), seedChats([]string{backend.ChatKey}, lines...)); err != nil {
			t.Fatal(err)
		}
		start, server := time.Now(), &stub.Restartable{}
		for _, step := range []struct {
			name      string
			at        time.Duration // since the first pass
			exchanges []stub.Exchange
			reopen    bool          // the core restarts, and opens core.sqlite again
			next      time.Duration // since the first pass; 0 when none waits
		}{
			{name: "the server accepts the window, with no receipt yet", exchanges: []stub.Exchange{accepted},
				next: time.Minute},
			{name: "before it is due, nothing is uploaded", at: 30 * time.Second, next: time.Minute},
			{name: "the server restarts, and is down when it is due", at: time.Minute,
				exchanges: []stub.Exchange{down}, next: time.Minute + uploadBackoffMin},
			{name: "the core restarts, and the server, up again, gives the receipt", at: time.Minute + uploadBackoffMin,
				exchanges: []stub.Exchange{acknowledged}, reopen: true},
			{name: "once acknowledged, it is never uploaded again", at: 2 * time.Hour},
		} {
			time.Sleep(time.Until(start.Add(step.at)))
			if step.exchanges != nil {
				server.Restart(stub.New(t, step.exchanges...))
			}
			if step.reopen {
				if err := s.Close(); err != nil {
					t.Fatal(err)
				}
				if s, err = store.Open(t.Context(), path); err != nil {
					t.Fatal(err)
				}
			}
			next, err := newSync(s, server, app.Host{Token: "t"}).Pass(t.Context(), makeAssigned(backend.ChatKey), true)
			if want := start.Add(step.next); err != nil || step.next == 0 && !next.IsZero() ||
				step.next != 0 && !next.Equal(want) {
				t.Fatalf("%s: Pass = %v, %v; want %v (zero for none)", step.name, next, err, step.next)
			}
		}
	})
}

// answered is an upload of the window buildLiveUpload("M1") answered by res, or refused with code, with header, or by
// the session gate as signed out.
type answered struct {
	res       *apiv1.UploadWindowResponse
	code      connect.Code
	header    http.Header
	signedOut bool
}

func (a answered) buildExchange() (stub.Exchange, error) {
	switch {
	case a.res != nil:
		return backend.AnswerUpload(prepareUpload("M1"), a.res)
	case a.signedOut:
		refusal, err := backend.RefuseSignedOut()
		if err != nil {
			return stub.Exchange{}, err
		}
		return backend.BuildUploadExchange(prepareUpload("M1"), refusal)
	}
	return backend.RefuseUpload(prepareUpload("M1"), a.code, a.header)
}

// answerCarrying returns the answer to an upload of any window that carries the sentinel.
func (a answered) answerCarrying() (stub.Exchange, error) {
	e, err := a.buildExchange()
	carries := func(_ http.Header, body []byte) error {
		if !bytes.Contains(body, []byte(sink.Sentinel)) {
			return errors.New("the window does not carry the sentinel")
		}
		return nil
	}
	return stub.Expect(e.Request.Method, e.Request.URL, carries, e.Response), err
}

// answerSummarised returns a pending answer that asks for the window again after after, with the summary of its
// processing.
func answerSummarised(after time.Duration) *apiv1.UploadWindowResponse {
	res := backend.AnswerPending(after)
	res.Summary = &apiv1.WindowSummary{Memories: 2, Replyable: []string{"M1"}}
	return res
}

// answerCases are each answer the server gives an upload of buildLiveUpload("M1"), and what each leaves.
var answerCases = map[string]struct {
	host   app.Host
	answer *answered     // nil: nothing is sent
	next   time.Duration // after the pass; 0 when none waits
	err    error         // the pass's, which leaves the window due
	code   connect.Code  // the pass's error's, which leaves the window due
	held   bool          // the chat uploads nothing more, not even a message that arrives later
}{
	"a receipt forgets the window": {answer: &answered{res: backend.Receipt}},
	"a chat in no active Space forgets its windows and uploads nothing more": {
		answer: &answered{code: connect.CodePermissionDenied}, held: true,
	},
	"a window the server finds invalid is forgotten":        {answer: &answered{code: connect.CodeInvalidArgument}},
	"a window the server refuses in its state is forgotten": {answer: &answered{code: connect.CodeFailedPrecondition}},
	"a summary without a receipt keeps it for the delay asked": {
		answer: &answered{res: answerSummarised(30 * time.Second)}, next: 30 * time.Second},
	"an answer with neither waits a backoff": {answer: &answered{res: unanswered}, next: uploadBackoffMin},
	"a refusal for quota waits its Retry-After": {answer: &answered{code: connect.CodeResourceExhausted,
		header: http.Header{"Retry-After": {"120"}}}, next: 2 * time.Minute},
	"a server that is down waits a backoff": {answer: &answered{code: connect.CodeUnavailable}, next: uploadBackoffMin},
	"a server that serves no uploads waits the longest backoff": {answer: &answered{code: connect.CodeUnimplemented},
		next: uploadBackoffMax},
	"a refusal with no detail leaves it due": {answer: &answered{code: connect.CodeUnauthenticated},
		code: connect.CodeUnauthenticated},
	"a refusal as signed out leaves it due, for Run to end the session": {
		answer: &answered{code: connect.CodeUnauthenticated, signedOut: true}, code: connect.CodeUnauthenticated},
	"signed out, nothing is sent": {host: app.Host{}, err: ErrSignedOut},
	"a keychain that cannot be read sends nothing, and is not signed out": {host: app.Host{Token: "t", Locked: true},
		err: app.ErrLocked},
}

func TestEachAnswerDecidesWhenTheWindowUploadsNext(t *testing.T) {
	t.Parallel()
	for name, tc := range answerCases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				var exchanges []stub.Exchange
				if tc.answer != nil {
					e, err := tc.answer.buildExchange()
					if err != nil {
						t.Fatal(err)
					}
					exchanges = append(exchanges, e)
				}
				s := coreSQLite.Open(t)
				if err := s.Write(t.Context(), seedChats([]string{backend.ChatKey}, makeArrivals("M1")...)); err != nil {
					t.Fatal(err)
				}
				h := tc.host
				if tc.err == nil {
					h.Token = "t"
				}
				next, err := newSync(s, stub.New(t, exchanges...).Transport, h).Pass(t.Context(),
					makeAssigned(backend.ChatKey), true)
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
					if err := arrive(t.Context(), s, makeArrivals("M1", "M2")[1]); err != nil {
						t.Fatal(err)
					}
					next, err := newSync(s, stub.New(t).Transport, h).Pass(t.Context(), makeAssigned(backend.ChatKey), true)
					if err != nil || !next.IsZero() {
						t.Errorf("the next pass = %v, %v; want nothing to upload", next, err)
					}
				}
				if !failed {
					return
				}
				acknowledged, err := backend.AnswerUpload(prepareUpload("M1"), backend.Receipt)
				if err != nil {
					t.Fatal(err)
				}
				// Signed in again, the window uploads at once.
				next, err = newSync(s, stub.New(t, acknowledged).Transport, app.Host{Token: "t"}).Pass(t.Context(),
					makeAssigned(backend.ChatKey), true)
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
		host   app.Host
		answer *answered
	}{"a host's answer with no outcome": {host: app.Host{Unset: true}}}
	for name, tc := range answerCases {
		cases[name] = struct {
			host   app.Host
			answer *answered
		}{tc.host, tc.answer}
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				var exchanges []stub.Exchange
				if tc.answer != nil {
					e, err := tc.answer.answerCarrying()
					if err != nil {
						t.Fatal(err)
					}
					exchanges = append(exchanges, e)
				}
				s := coreSQLite.Open(t)
				said := line{id: "M1", at: time.Now(), sender: alice, text: sink.Sentinel}
				if err := s.Write(t.Context(), seedChats([]string{backend.ChatKey}, said)); err != nil {
					t.Fatal(err)
				}
				if err := s.Write(t.Context(), func(q *coredb.Queries) error {
					return q.SetPerson(t.Context(), coredb.SetPersonParams{Network: testNetwork, ID: alice,
						Name: sink.Sentinel})
				}); err != nil {
					t.Fatal(err)
				}
				h := tc.host
				if h.Token != "" || tc.answer != nil {
					h.Token = "session-" + sink.Sentinel
				}
				_, err := newSync(s, stub.New(t, exchanges...).Transport, h).Pass(t.Context(), makeAssigned(backend.ChatKey), true)
				if err == nil {
					return
				}
				if form, held := sink.FindSentinel(fmt.Sprintf("%v %+v %#v", err, err, err)); held {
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
		later := &apiv1.UploadWindowRequest{Kind: history, Messages: buildWires(day2...),
			Context: buildWires(append([]line{day1[0]}, day1[2:]...)...)}
		earlier := &apiv1.UploadWindowRequest{Kind: history, Messages: buildWires(day1...)}
		var exchanges []stub.Exchange
		for _, req := range []*apiv1.UploadWindowRequest{addKeys(later), addKeys(earlier)} {
			req.Self = []string{self} // The owner's D1 row identifies them in both windows.
			e, err := backend.AnswerUpload(prepareSent(req), backend.Receipt)
			if err != nil {
				t.Fatal(err)
			}
			exchanges = append(exchanges, e)
		}
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), seedChats([]string{backend.ChatKey}, append(day1, day2...)...)); err != nil {
			t.Fatal(err)
		}
		next, err := newSync(s, stub.New(t, exchanges...).Transport, app.Host{Token: "t"}).Pass(t.Context(),
			makeAssigned(backend.ChatKey), true)
		if err != nil || !next.IsZero() {
			t.Errorf("Pass = %v, %v; want both windows acknowledged", next, err)
		}
	})
}

// A message edited before its window uploads is uploaded as it stands, so the window carries its new revision under a
// new key; a window whose messages are all gone is forgotten unsent.
func TestAWindowUploadsItsMessagesAsTheyStand(t *testing.T) {
	t.Parallel()
	edit := makeArrivals("M1")[0]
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
			want: prepareSent(addKeys(&apiv1.UploadWindowRequest{Kind: apiv1.WindowKind_WINDOW_KIND_LIVE,
				Messages: buildWires(edit)})),
		},
		"a delete": {change: func(ctx context.Context, q *coredb.Queries) error { return q.DeleteMessage(ctx, 1) }},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				var exchanges []stub.Exchange
				if tc.want != nil {
					e, err := backend.AnswerUpload(tc.want, backend.Receipt)
					if err != nil {
						t.Fatal(err)
					}
					exchanges = append(exchanges, e)
				}
				s := coreSQLite.Open(t)
				if err := s.Write(t.Context(), seedChats([]string{backend.ChatKey}, makeArrivals("M1")...)); err != nil {
					t.Fatal(err)
				}
				// The window is cut, then its message changes before it uploads.
				if err := newSync(s, stub.New(t).Transport, app.Host{Token: "t"}).planChats(t.Context(),
					`["`+backend.ChatKey+`"]`, `"1"`); err != nil {
					t.Fatal(err)
				}
				if err := s.Write(t.Context(), func(q *coredb.Queries) error { return tc.change(t.Context(), q) }); err != nil {
					t.Fatal(err)
				}
				next, err := newSync(s, stub.New(t, exchanges...).Transport, app.Host{Token: "t"}).Pass(t.Context(),
					makeAssigned(backend.ChatKey), true)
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
	keys := `["` + backend.ChatKey + `","` + other + `"]`
	for name, tc := range map[string]struct {
		host   app.Host
		err    error
		forgot bool
	}{
		"signed out":                     {host: app.Host{}, err: ErrSignedOut, forgot: true},
		"a keychain that cannot be read": {host: app.Host{Token: "t", Locked: true}, err: app.ErrLocked},
	} {
		t.Run(name, func(t *testing.T) {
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
				if err := newSync(s, stub.New(t).Transport, app.Host{Token: "t"}).planChats(t.Context(), keys, `"1"`); err != nil {
					t.Fatal(err)
				}
				_, err := newSync(s, stub.New(t).Transport, tc.host).Pass(t.Context(), makeAssigned(backend.ChatKey, other), true)
				if !errors.Is(err, tc.err) {
					t.Fatalf("Pass = %v; want %v", err, tc.err)
				}
				var chats []coredb.ListPlannedChatsRow
				var next int64
				if err := s.Read(t.Context(), func(q *coredb.Queries) (err error) {
					if chats, err = q.ListPlannedChats(t.Context(), keys); err != nil {
						return err
					}
					next, err = q.FindNextUpload(t.Context(), keys)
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
		if err := s.Write(t.Context(), seedChats([]string{backend.ChatKey}, long)); err != nil {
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
		acknowledged, err := backend.AnswerUpload(prepareUpload("M1"), backend.Receipt)
		if err != nil {
			t.Fatal(err)
		}
		stubbed := stub.New(t, stub.Expect(http.MethodPost, backend.Server+apiv1connect.ChatServiceUploadWindowProcedure,
			bounded, acknowledged.Response))
		next, err := newSync(s, stubbed.Transport, app.Host{Token: "t"}).Pass(t.Context(),
			makeAssigned(backend.ChatKey), true)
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
		if err := s.Write(t.Context(), seedChats([]string{backend.ChatKey, other})); err != nil {
			t.Fatal(err)
		}
		if err := s.Write(t.Context(), func(q *coredb.Queries) error {
			rowid, err := insertLine(t.Context(), q, other, line{id: "Q1", at: time.Now(), sender: alice, text: "hi"})
			if err != nil {
				return err
			}
			chats, err := q.ListPlannedChats(t.Context(), `["`+backend.ChatKey+`"]`)
			if err != nil || len(chats) != 1 {
				return fmt.Errorf("PlannedChats = %v, %w; want backend.ChatKey's chat", chats, err)
			}
			return q.InsertUpload(t.Context(), coredb.InsertUploadParams{WindowKey: "w", ChatID: chats[0].ID,
				Kind: apiv1.WindowKind_WINDOW_KIND_LIVE, Rowids: fmt.Sprintf("[%d]", rowid), NextAt: time.Now().UnixMilli()})
		}); err != nil {
			t.Fatal(err)
		}
		next, err := newSync(s, stub.New(t).Transport, app.Host{Token: "t"}).Pass(t.Context(),
			makeAssigned(backend.ChatKey), true)
		if err != nil || !next.IsZero() {
			t.Errorf("Pass = %v, %v; want the window forgotten unsent", next, err)
		}
	})
}

// A refusal the next window would meet alike ends the pass: the next chat's window, due still, waits for the next
// pass. That is a chat in no active Space, since the device's state is behind the server's, and the next pass, which
// reads it again, is due at once; and a server that serves no uploads yet, or cannot be reached, whose next pass is due
// uploadBackoffMin later, so the windows due go one a pass rather than back to back.
func TestARefusalTheNextWindowWouldMeetEndsThePass(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		code connect.Code
		next time.Duration // from the refusal
	}{
		"a chat in no active Space":       {code: connect.CodePermissionDenied},
		"a server that serves no uploads": {code: connect.CodeUnimplemented, next: uploadBackoffMin},
		"a server that is down":           {code: connect.CodeUnavailable, next: uploadBackoffMin},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				s := coreSQLite.Open(t)
				if err := s.Write(t.Context(), seedChats([]string{other, backend.ChatKey}, makeArrivals("M1")...)); err != nil {
					t.Fatal(err)
				}
				if err := s.Write(t.Context(), func(q *coredb.Queries) error {
					_, err := insertLine(t.Context(), q, other, line{id: "Q1", at: time.Now(), sender: alice, text: "hi"})
					return err
				}); err != nil {
					t.Fatal(err)
				}
				refusal, err := stub.AnswerConnectError(connect.NewError(tc.code, errors.New("refused")))
				if err != nil {
					t.Fatal(err)
				}
				anyWindow := func(http.Header, []byte) error { return nil }
				stubbed := stub.New(t, stub.Expect(http.MethodPost,
					backend.Server+apiv1connect.ChatServiceUploadWindowProcedure, anyWindow, refusal))
				next, err := newSync(s, stubbed.Transport, app.Host{Token: "t"}).Pass(t.Context(),
					makeAssigned(other, backend.ChatKey), true)
				if sent := len(stub.ListSent(stubbed)); err != nil || sent != 1 || !next.Equal(time.Now().Add(tc.next)) {
					t.Errorf("Pass = %v, %v after %d uploads; want one upload, and the next pass due in %v", next, err,
						sent, tc.next)
				}
			})
		})
	}
}

// A server that serves no uploads (Unimplemented) is sent the window again uploadBackoffMax later, a wait kept as one
// the server named: a KickRun, as when the device is back online, leaves it, so no return online sends every window
// again.
func TestAKickRunLeavesTheWaitOfAServerThatServesNoUploads(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), seedChats([]string{backend.ChatKey}, makeArrivals("M1")...)); err != nil {
			t.Fatal(err)
		}
		unserved, err := backend.RefuseUpload(prepareUpload("M1"), connect.CodeUnimplemented, nil)
		if err != nil {
			t.Fatal(err)
		}
		refused := time.Now()
		stubbed := stub.New(t, unserved)
		windows := newSync(s, stubbed.Transport, app.Host{Token: "t"})
		_, err1 := windows.Pass(t.Context(), makeAssigned(backend.ChatKey), true)
		windows.KickRun()
		next, err2 := windows.Pass(t.Context(), makeAssigned(backend.ChatKey), true)
		sent, err3 := countUploads(stubbed)
		if err := errors.Join(err1, err2, err3); err != nil || sent != 1 || !next.Equal(refused.Add(uploadBackoffMax)) {
			t.Errorf("after a KickRun, Pass = %v, %v after %d uploads; want the one upload, and the window due in %v",
				next, err, sent, uploadBackoffMax)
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
		if err := s.Write(t.Context(), seedChats([]string{quiet, backend.ChatKey})); err != nil {
			t.Fatal(err)
		}
		// Each chat has a message on each of four days, each a window of its own, which its rowids name.
		now, day := time.Now(), 24*time.Hour
		days := map[string]string{}
		for _, key := range []string{quiet, backend.ChatKey} {
			if err := s.Write(t.Context(), func(q *coredb.Queries) error {
				for i, name := range []string{"2 days ago", "yesterday", "today", "tomorrow"} {
					l := line{id: fmt.Sprintf("%.4s-%d", key, i), at: now.Add(time.Duration(i-2) * day), sender: alice}
					rowid, err := insertLine(t.Context(), q, key, l)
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
		keys := `["` + quiet + `","` + backend.ChatKey + `"]`
		if err := newSync(s, stub.New(t).Transport, app.Host{Token: "t"}).planChats(t.Context(), keys, `"1"`); err != nil {
			t.Fatal(err)
		}
		var due []coredb.ListDueUploadsRow
		if err := s.Read(t.Context(), func(q *coredb.Queries) (err error) {
			due, err = q.ListDueUploads(t.Context(), coredb.ListDueUploadsParams{Live: apiv1.WindowKind_WINDOW_KIND_LIVE,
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
		if err := s.Write(t.Context(), seedChats([]string{backend.ChatKey}, lines...)); err != nil {
			t.Fatal(err)
		}
		// The album's two parts are rows planBatch and planBatch+1.
		if err := s.Write(t.Context(), func(q *coredb.Queries) error {
			chat, err := q.LoadChat(t.Context(), backend.ChatKey)
			if err != nil {
				return err
			}
			for _, part := range []string{"1", "2"} {
				album := line{id: "album", at: before.Add(time.Second), sender: alice}.buildRow(chat.ID)
				album.Part = part
				if _, err := q.InsertMessage(t.Context(), album); err != nil {
					return err
				}
			}
			return nil
		}); err != nil {
			t.Fatal(err)
		}
		keys := `["` + backend.ChatKey + `"]`
		if err := newSync(s, stub.New(t).Transport, app.Host{Token: "t"}).planChats(t.Context(), keys, `"1"`); err != nil {
			t.Fatal(err)
		}
		var due []coredb.ListDueUploadsRow
		if err := s.Read(t.Context(), func(q *coredb.Queries) (err error) {
			due, err = q.ListDueUploads(t.Context(), coredb.ListDueUploadsParams{Live: apiv1.WindowKind_WINDOW_KIND_LIVE,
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

// coreSQLite is the template of core.sqlite as the core opens it, migrated.
var coreSQLite = templates.New(store.Open)

// testNetwork is the account's network, which the core never decides by.
const testNetwork = "testnet"

// self is the account's own id on its network; alice and bob are people in its chats, of whom the device has a name
// for alice alone.
const (
	self  = "60100000000"
	alice = "60123456789"
	bob   = "60198765432"
)

// errDeadline is how a call that ran out of time ends.
var errDeadline = context.DeadlineExceeded

// unanswered is an answer to an upload that holds neither a receipt nor a delay.
var unanswered = &apiv1.UploadWindowResponse{}

// newSync returns the memory windows of s, uploaded to the server over transport, as the device signed in as h.
func newSync(s *store.Store, transport http.RoundTripper, h app.Host) *Sync {
	return New(s, NewClient(transport, backend.Server, nil, h.Serve()), h.Serve(), slog.New(slog.DiscardHandler))
}

// line is a message of one part in a chat, as a test states it: written by the network as row, carried in a window as
// wire.
type line struct {
	id      string
	at      time.Time
	sender  string
	text    string
	replyTo string    // "" for none
	edited  time.Time // zero as first sent; a test writes the edit with EditMessage
}

func (l line) buildRow(chat int64) coredb.InsertMessageParams {
	return coredb.InsertMessageParams{ChatID: chat, SourceID: sql.NullString{String: l.id, Valid: true},
		SortTs: l.at.UnixMilli(), Sender: l.sender, FromMe: l.sender == self, Text: l.text, ReplyTo: l.replyTo,
		Status: corev1.MessageStatus_MESSAGE_STATUS_DELIVERED, Kind: corev1.RowKind_ROW_KIND_MESSAGE}
}

func (l line) buildWire() *apiv1.WindowMessage {
	return &apiv1.WindowMessage{Id: l.id, Revision: l.formatRevision(), SentAt: timestamppb.New(l.at), Sender: l.sender,
		ReplyTo: l.replyTo, Parts: []*apiv1.WindowPart{{Text: l.text}}}
}

// formatRevision returns the message's revision as a window names it: the time of its edit, in milliseconds, or "".
func (l line) formatRevision() string {
	if l.edited.IsZero() {
		return ""
	}
	return strconv.FormatInt(l.edited.UnixMilli(), 10)
}

// makeArrivals returns a message from alice for each id, sent a minute apart from 2000-01-01, the bubble's start, each
// saying "message " and its id.
func makeArrivals(ids ...string) []line {
	lines := make([]line, len(ids))
	for i, id := range ids {
		lines[i] = line{id: id, at: time.Date(2000, 1, 1, 0, i, 0, 0, time.UTC), sender: alice, text: "message " + id}
	}
	return lines
}

func buildWires(lines ...line) []*apiv1.WindowMessage {
	var out []*apiv1.WindowMessage
	for _, l := range lines {
		out = append(out, l.buildWire())
	}
	return out
}

// addKeys returns req as a window of backend.ChatKey's chat: keyed as shared/window keys the messages it carries.
func addKeys(req *apiv1.UploadWindowRequest) *apiv1.UploadWindowRequest {
	req.ChatKey = backend.ChatKey
	req.WindowKey = window.DeriveKey(backend.ChatKey, req.Kind, window.ListSources(req.Messages, window.ReadUploaded))
	return req
}

// buildLiveUpload builds the live window of makeArrivals(ids...).
func buildLiveUpload(ids ...string) *apiv1.UploadWindowRequest {
	return addKeys(&apiv1.UploadWindowRequest{Kind: apiv1.WindowKind_WINDOW_KIND_LIVE,
		Messages: buildWires(makeArrivals(ids...)...)})
}

// prepareSent returns req as the core sends it in the foreground, from a chat whose only named sender is alice: naming
// her and, for a live window, waiting for its summary.
func prepareSent(req *apiv1.UploadWindowRequest) *apiv1.UploadWindowRequest {
	req.Participants = []*apiv1.Participant{{Id: alice, Name: "Alice"}}
	if req.Kind == apiv1.WindowKind_WINDOW_KIND_LIVE {
		req.WaitMs = uint32(liveWait / time.Millisecond)
	}
	return req
}

// prepareUpload returns buildLiveUpload(ids...) as the core sends it in the foreground.
func prepareUpload(ids ...string) *apiv1.UploadWindowRequest {
	return prepareSent(buildLiveUpload(ids...))
}

// seedChats writes a chat of the test account for each key, each more recently active than the one before, and alice
// and bob, of whom the device has a name for alice alone; then the lines of backend.ChatKey's chat.
func seedChats(keys []string, lines ...line) func(*coredb.Queries) error {
	return func(q *coredb.Queries) error {
		ctx := context.Background()
		account, err := q.ReadAccount(ctx, coredb.ReadAccountParams{Network: testNetwork, LoginID: "login"})
		if err != nil {
			return err
		}
		for i, key := range keys {
			chat, err := q.UpsertChat(ctx, coredb.UpsertChatParams{Key: key, AccountID: account, Capabilities: "{}"})
			if err != nil {
				return err
			}
			if err := q.NoteMessages(ctx, coredb.NoteMessagesParams{SortTs: int64(i + 1), ID: chat}); err != nil {
				return err
			}
		}
		for _, p := range []coredb.SetPersonParams{
			{Network: testNetwork, ID: alice, Name: "Alice"}, {Network: testNetwork, ID: bob},
		} {
			if err := q.SetPerson(ctx, p); err != nil {
				return err
			}
		}
		for _, l := range lines {
			if _, err := insertLine(ctx, q, backend.ChatKey, l); err != nil {
				return err
			}
		}
		return nil
	}
}

func insertLine(ctx context.Context, q *coredb.Queries, key string, l line) (int64, error) {
	chat, err := q.LoadChat(ctx, key)
	if err != nil {
		return 0, err
	}
	return q.InsertMessage(ctx, l.buildRow(chat.ID))
}
