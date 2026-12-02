package core

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strconv"
	"testing"
	"testing/synctest"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/types/known/timestamppb"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/backend"
	"telephone.computer/core/harness/network"
	coredb "telephone.computer/core/store/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/harness/templates"
	"telephone.computer/shared/window"
)

// endCore closes c, then stops br, its bridge, which disconnects each login as it stops.
func endCore(c *Core, br *network.Bridge) error {
	err := c.Close()
	br.Stop()
	return err
}

// answerStates returns the server answering n reads of its state: the first with a state at version 1 whose one Space,
// paid for with no end, assigns backend.ChatKey's chat, and each after it, which names that state's ETag, with Not
// Modified, but the last when failLast, which fails; then the uploads of seeded("alice", sentAt)'s window, answered in
// turn from answers, each with its answer, or, when it is nil, as Unavailable.
func answerStates(n int, failLast bool, sentAt time.Time, answers []*apiv1.UploadWindowResponse) ([]stub.Exchange, error) {
	var out []stub.Exchange
	paid := backend.MakePaidState(1, backend.ChatKey)
	tag, err := backend.DeriveETag(paid)
	if err != nil {
		return nil, err
	}
	for i := range n {
		etag, state := "", paid
		if i > 0 {
			etag, state = tag, nil
		}
		e, err := backend.AnswerState(etag, state, time.Minute)
		if failLast && i == n-1 {
			e, err = backend.FailState(http.StatusInternalServerError)
		}
		if err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	messages := []*apiv1.WindowMessage{{Id: "M1", SentAt: timestamppb.New(sentAt), Sender: "alice",
		Parts: []*apiv1.WindowPart{{Text: "hi"}}}}
	history := apiv1.WindowKind_WINDOW_KIND_HISTORY
	req := &apiv1.UploadWindowRequest{ChatKey: backend.ChatKey, Kind: history, Messages: messages,
		WindowKey: window.DeriveKey(backend.ChatKey, history, window.ListSources(messages, window.ReadUploaded))}
	for _, res := range answers {
		e, err := backend.Refuse(req, connect.CodeUnavailable, nil)
		if res != nil {
			e, err = backend.Answer(req, res)
		}
		if err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, nil
}

// seedHistory writes an account, the chat keyed backend.ChatKey, and one message from sender sent at each of at, M1
// first, which are history to the chat's first plan. The account's own id is unset, as the core leaves it until its
// bridge records one, so the window names none (core/sync's tests cover one that does).
func seedHistory(sender string, at ...time.Time) func(*coredb.Queries) error {
	return func(q *coredb.Queries) error {
		ctx := context.Background()
		account, err := q.ReadAccount(ctx, coredb.ReadAccountParams{Network: "testnet", LoginID: "l"})
		if err != nil {
			return err
		}
		chat, err := q.UpsertChat(ctx, coredb.UpsertChatParams{Key: backend.ChatKey, AccountID: account,
			Capabilities: "{}"})
		if err != nil {
			return err
		}
		for i, sent := range at {
			if _, err := q.InsertMessage(ctx, coredb.InsertMessageParams{ChatID: chat, Sender: sender, Text: "hi",
				SourceID: sql.NullString{String: "M" + strconv.Itoa(i+1), Valid: true}, SortTs: sent.UnixMilli(),
				Status: corev1.MessageStatus_MESSAGE_STATUS_DELIVERED}); err != nil {
				return err
			}
		}
		return nil
	}
}

// pending asks for the window again in a minute.
var pending = backend.AnswerPending(time.Minute)

// timed is a step run at a time since the case began.
type timed struct {
	at  time.Duration
	run step
}

// expectFailure wraps s, which must fail.
func expectFailure(s step) step {
	return func(c *Core, a, b *client) error {
		if err := s(c, a, b); err == nil {
			return errors.New("a step that must fail did not")
		}
		return nil
	}
}

// Each case starts a core that names a server, unless it says none, with one assigned chat whose one window waits to
// upload; sends it lifecycle calls, each at its time once the last has settled; and says when the window was
// uploaded, over the hour after the case began. The server answers each upload in turn from answers (nil: it is down).
func TestTheLifecycleDrivesTheMemoryWindows(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		noServer bool
		reads    int  // of the server's state
		failLast bool // the last read fails
		answers  []*apiv1.UploadWindowResponse
		steps    []timed
		uploads  []time.Duration
	}{
		"a refresh whose read fails uploads nothing on the state the device holds": {
			reads: 2, failLast: true, answers: []*apiv1.UploadWindowResponse{pending},
			steps:   []timed{{0, sendForeground}, {0, sendBackground(0)}, {2 * time.Minute, expectFailure(refresh(time.Minute))}},
			uploads: []time.Duration{0},
		},
		"Foreground uploads at once, and Background stops the uploads until the next Foreground": {
			reads: 2, answers: []*apiv1.UploadWindowResponse{pending, backend.Receipt},
			steps:   []timed{{0, sendForeground}, {0, sendBackground(0)}, {2 * time.Minute, sendForeground}},
			uploads: []time.Duration{0, 2 * time.Minute},
		},
		"a refresh uploads once its connections are done": {
			reads: 1, answers: []*apiv1.UploadWindowResponse{backend.Receipt},
			steps:   []timed{{0, refresh(time.Minute)}},
			uploads: []time.Duration{refreshFor},
		},
		"a doorbell uploads once its login's connection is done": {
			reads: 1, answers: []*apiv1.UploadWindowResponse{backend.Receipt},
			steps:   []timed{{0, disableBackgroundSync}, {0, ring(time.Minute)}},
			uploads: []time.Duration{refreshFor},
		},
		"back online, the state is read again, and a window a failed upload holds back uploads at once": {
			reads: 2, answers: []*apiv1.UploadWindowResponse{nil, backend.Receipt},
			steps:   []timed{{0, sendForeground}, {time.Second, reportConnectivity(true)}},
			uploads: []time.Duration{0, time.Second},
		},
		"a core that names no server uploads nothing": {
			noServer: true,
			steps:    []timed{{0, sendForeground}, {0, sendBackground(0)}, {0, refresh(time.Minute)}},
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				a, b := newClient(closed), newClient(closed)
				sentAt := a.start.Add(-time.Hour)
				exchanges, err := answerStates(tc.reads, tc.failLast, sentAt, tc.answers)
				if err != nil {
					t.Fatal(err)
				}
				stubbed := stub.New(t, exchanges...)
				c, br, err := startCore(templates.Empty.Open(t), app.Host{Token: "t"}.Serve(), stubbed.Transport, a, b)
				if err != nil {
					t.Fatal(err)
				}
				url := backend.Server
				if tc.noServer {
					url = ""
				}
				if _, err := c.Start(t.Context(), &corev1.StartRequest{DataDirectory: t.TempDir(), ServerUrl: url}); err != nil {
					t.Fatal(errors.Join(err, endCore(c, br)))
				}
				errs := []error{c.store.Load().Write(t.Context(), seedHistory("alice", sentAt))}
				for _, s := range tc.steps {
					time.Sleep(time.Until(a.start.Add(s.at)))
					errs = append(errs, s.run(c, a, b))
					synctest.Wait()
				}
				time.Sleep(time.Until(a.start.Add(time.Hour)))
				synctest.Wait()
				_, got, err := backend.MeasureSends(stubbed, a.start)
				if errs = append(errs, err); !slices.Equal(got, tc.uploads) {
					errs = append(errs, fmt.Errorf("the window was uploaded at %v; want %v", got, tc.uploads))
				}
				if err := errors.Join(append(errs, endCore(c, br))...); err != nil {
					t.Error(err)
				}
			})
		})
	}
}

// A Wake runs its pass of the memory windows after it gives the turn back: the pass calls the host and our server, so
// a lifecycle call sent while its upload waits on the server answers at once, and Close waits for the pass.
func TestAWakesPassLeavesTheTurnFree(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		a, b := newClient(closed), newClient(closed)
		sentAt := a.start.Add(-time.Hour)
		exchanges, err := answerStates(1, false, sentAt, []*apiv1.UploadWindowResponse{backend.Receipt})
		if err != nil {
			t.Fatal(err)
		}
		exchanges[1] = stub.Hold(exchanges[1])
		stubbed := stub.New(t, exchanges...)
		dir := t.TempDir()
		c, br, err := startCore(templates.Empty.Open(t), app.Host{Token: "t"}.Serve(), stubbed.Transport, a, b)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := c.Start(t.Context(), &corev1.StartRequest{DataDirectory: dir, ServerUrl: backend.Server}); err != nil {
			t.Fatal(errors.Join(err, endCore(c, br)))
		}
		errs := []error{c.store.Load().Write(t.Context(), seedHistory("alice", sentAt))}
		woken := make(chan error, 1)
		// A doorbell that names no login runs the pass at once.
		go func() { woken <- wake(c, formatDoorbellPayload(""), time.Minute) }()
		synctest.Wait()
		answered := make(chan error, 1)
		go func() { answered <- reportConnectivity(true)(c, a, b) }()
		synctest.Wait()
		select {
		case err := <-answered:
			errs = append(errs, err)
		default:
			errs = append(errs, errors.New("NetworkChanged waited for the Wake's pass"), <-answered)
		}
		errs = append(errs, <-woken)
		if err := errors.Join(append(errs, endCore(c, br))...); err != nil {
			t.Error(err)
		}
	})
}
