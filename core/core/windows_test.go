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
	"telephone.computer/core/bridge/bridgetest"
	"telephone.computer/core/host/hosttest"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/core/sync/windowtest"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/harness/templates"
	"telephone.computer/shared/window"
)

// ended closes c, then stops br, its bridge, which disconnects each login as it stops.
func ended(c *Core, br *bridgetest.Bridge) error {
	err := c.Close()
	br.Stop()
	return err
}

// states is the server answering n reads of its state: the first with a state at version 1 whose one Space, paid for
// with no end, assigns windowtest.ChatKey's chat, and each after it, which names that state's ETag, with Not Modified,
// but the last when failLast, which fails; then the uploads of seeded("alice", sentAt)'s window, answered in turn from
// answers, each with its answer, or, when it is nil, as Unavailable.
func states(n int, failLast bool, sentAt time.Time, answers []*apiv1.UploadWindowResponse) ([]stub.Exchange, error) {
	var out []stub.Exchange
	paid := windowtest.Paid(1, windowtest.ChatKey)
	tag, err := windowtest.ETag(paid)
	if err != nil {
		return nil, err
	}
	for i := range n {
		etag, state := "", paid
		if i > 0 {
			etag, state = tag, nil
		}
		e, err := windowtest.State(etag, state, time.Minute)
		if failLast && i == n-1 {
			e, err = windowtest.StateFailed(http.StatusInternalServerError)
		}
		if err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	messages := []*apiv1.WindowMessage{{Id: "M1", SentAt: timestamppb.New(sentAt), Sender: "alice",
		Parts: []*apiv1.WindowPart{{Text: "hi"}}}}
	history := apiv1.WindowKind_WINDOW_KIND_HISTORY
	req := &apiv1.UploadWindowRequest{ChatKey: windowtest.ChatKey, Kind: history, Messages: messages,
		WindowKey: window.Key(windowtest.ChatKey, history, window.Sources(messages, window.Uploaded))}
	for _, res := range answers {
		e, err := windowtest.Refuse(req, connect.CodeUnavailable, nil)
		if res != nil {
			e, err = windowtest.Answer(req, res)
		}
		if err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, nil
}

// seeded writes an account, the chat keyed windowtest.ChatKey, and one message from sender sent at each of at, M1
// first, which are history to the chat's first plan. The account's own id is unset, as the core leaves it until its
// bridge records one, so the window names none (core/sync's tests cover one that does).
func seeded(sender string, at ...time.Time) func(*coredb.Queries) error {
	return func(q *coredb.Queries) error {
		ctx := context.Background()
		account, err := q.Account(ctx, coredb.AccountParams{Network: "testnet", LoginID: "l"})
		if err != nil {
			return err
		}
		chat, err := q.UpsertChat(ctx, coredb.UpsertChatParams{Key: windowtest.ChatKey, AccountID: account,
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
var pending = windowtest.PendingAfter(time.Minute)

// timed is a step run at a time since the case began.
type timed struct {
	at  time.Duration
	run step
}

// failing is s, which must fail.
func failing(s step) step {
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
			steps:   []timed{{0, foreground}, {0, background(0)}, {2 * time.Minute, failing(refresh(time.Minute))}},
			uploads: []time.Duration{0},
		},
		"Foreground uploads at once, and Background stops the uploads until the next Foreground": {
			reads: 2, answers: []*apiv1.UploadWindowResponse{pending, windowtest.Receipt},
			steps:   []timed{{0, foreground}, {0, background(0)}, {2 * time.Minute, foreground}},
			uploads: []time.Duration{0, 2 * time.Minute},
		},
		"a refresh uploads once its connections are done": {
			reads: 1, answers: []*apiv1.UploadWindowResponse{windowtest.Receipt},
			steps:   []timed{{0, refresh(time.Minute)}},
			uploads: []time.Duration{refreshFor},
		},
		"a doorbell uploads once its login's connection is done": {
			reads: 1, answers: []*apiv1.UploadWindowResponse{windowtest.Receipt},
			steps:   []timed{{0, withoutBackgroundSync}, {0, ring(time.Minute)}},
			uploads: []time.Duration{refreshFor},
		},
		"back online, the state is read again, and a window a failed upload holds back uploads at once": {
			reads: 2, answers: []*apiv1.UploadWindowResponse{nil, windowtest.Receipt},
			steps:   []timed{{0, foreground}, {time.Second, network(true)}},
			uploads: []time.Duration{0, time.Second},
		},
		"a core that names no server uploads nothing": {
			noServer: true,
			steps:    []timed{{0, foreground}, {0, background(0)}, {0, refresh(time.Minute)}},
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				a, b := newClient(closed), newClient(closed)
				sentAt := a.start.Add(-time.Hour)
				exchanges, err := states(tc.reads, tc.failLast, sentAt, tc.answers)
				if err != nil {
					t.Fatal(err)
				}
				stubbed := stub.New(t, exchanges...)
				c, br, err := started(templates.Empty.Open(t), hosttest.Host{Token: "t"}.Client(), stubbed.Transport, a, b)
				if err != nil {
					t.Fatal(err)
				}
				url := windowtest.Server
				if tc.noServer {
					url = ""
				}
				if _, err := c.Start(t.Context(), &corev1.StartRequest{DataDirectory: t.TempDir(), ServerUrl: url}); err != nil {
					t.Fatal(errors.Join(err, ended(c, br)))
				}
				errs := []error{c.store.Load().Write(t.Context(), seeded("alice", sentAt))}
				for _, s := range tc.steps {
					time.Sleep(time.Until(a.start.Add(s.at)))
					errs = append(errs, s.run(c, a, b))
					synctest.Wait()
				}
				time.Sleep(time.Until(a.start.Add(time.Hour)))
				synctest.Wait()
				_, got, err := windowtest.Sent(stubbed, a.start)
				if errs = append(errs, err); !slices.Equal(got, tc.uploads) {
					errs = append(errs, fmt.Errorf("the window was uploaded at %v; want %v", got, tc.uploads))
				}
				if err := errors.Join(append(errs, ended(c, br))...); err != nil {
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
		exchanges, err := states(1, false, sentAt, []*apiv1.UploadWindowResponse{windowtest.Receipt})
		if err != nil {
			t.Fatal(err)
		}
		exchanges[1] = stub.Hung(exchanges[1])
		stubbed := stub.New(t, exchanges...)
		dir := t.TempDir()
		c, br, err := started(templates.Empty.Open(t), hosttest.Host{Token: "t"}.Client(), stubbed.Transport, a, b)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := c.Start(t.Context(), &corev1.StartRequest{DataDirectory: dir, ServerUrl: windowtest.Server}); err != nil {
			t.Fatal(errors.Join(err, ended(c, br)))
		}
		errs := []error{c.store.Load().Write(t.Context(), seeded("alice", sentAt))}
		woken := make(chan error, 1)
		// A doorbell that names no login runs the pass at once.
		go func() { woken <- wake(c, doorbellPayload(""), time.Minute) }()
		synctest.Wait()
		answered := make(chan error, 1)
		go func() { answered <- network(true)(c, a, b) }()
		synctest.Wait()
		select {
		case err := <-answered:
			errs = append(errs, err)
		default:
			errs = append(errs, errors.New("NetworkChanged waited for the Wake's pass"), <-answered)
		}
		errs = append(errs, <-woken)
		if err := errors.Join(append(errs, ended(c, br))...); err != nil {
			t.Error(err)
		}
	})
}
