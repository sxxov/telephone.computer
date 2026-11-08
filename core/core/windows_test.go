package core

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge/bridgetest"
	coredb "telephone.computer/core/store/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/httpstub"
	"telephone.computer/shared/sqlitetest"
	"telephone.computer/shared/window"
)

// ended closes c, then stops br, its bridge, which disconnects each login as it stops.
func ended(c *Core, br *bridgetest.Bridge) error {
	err := c.Close()
	br.Stop()
	return err
}

// server is our server's base URL, which the strict stub matches.
const server = "https://api.telephone.test"

// chatKey is the assigned chat whose one window each case uploads.
const chatKey = "761be09ba247188ea422c78cad02893427589f8fde428069c8e14d6640572cb6"

// uploads passes each upload on to the strict stub, and keeps when it was sent, since the case began.
type uploads struct {
	next  http.RoundTripper
	start time.Time
	mu    sync.Mutex
	at    []time.Duration
}

func (u *uploads) RoundTrip(req *http.Request) (*http.Response, error) {
	u.mu.Lock()
	u.at = append(u.at, time.Since(u.start))
	u.mu.Unlock()
	return u.next.RoundTrip(req)
}

func (u *uploads) sent() []time.Duration {
	u.mu.Lock()
	defer u.mu.Unlock()
	return u.at
}

// signedIn is the app as the platform host, signed in to our server, in UTC.
func signedIn() corev1.PlatformHostService {
	return corev1.NewPlatformHostServiceClient(func(procedure string, _ []byte) ([]byte, error) {
		switch procedure {
		case corev1.PlatformHostServiceReadSecretProcedure:
			return proto.Marshal(&corev1.ReadSecretResponse{
				Outcome: &corev1.ReadSecretResponse_Found_{Found: &corev1.ReadSecretResponse_Found{Value: "t"}},
			})
		case corev1.PlatformHostServiceTimeZoneProcedure:
			return proto.Marshal(&corev1.TimeZoneResponse{Name: "UTC"})
		}
		return nil, fmt.Errorf("the tests' host does not answer %s", procedure)
	})
}

// seeded writes an account whose own id is "me", the chat keyed chatKey, and its one message, M1, sent at, which is
// history to the chat's first plan.
func seeded(at time.Time) func(*coredb.Queries) error {
	return func(q *coredb.Queries) error {
		ctx := context.Background()
		account, err := q.Account(ctx, coredb.AccountParams{Network: "testnet", LoginID: "l"})
		if err != nil {
			return err
		}
		if err := q.SetAccountSelf(ctx, coredb.SetAccountSelfParams{SelfID: "me", ID: account}); err != nil {
			return err
		}
		chat, err := q.UpsertChat(ctx, coredb.UpsertChatParams{Key: chatKey, AccountID: account, Capabilities: "{}"})
		if err != nil {
			return err
		}
		_, err = q.InsertMessage(ctx, coredb.InsertMessageParams{ChatID: chat, Sender: "alice", Text: "hi",
			SourceID: sql.NullString{String: "M1", Valid: true}, SortTs: at.UnixMilli(),
			Status: corev1.MessageStatus_MESSAGE_STATUS_DELIVERED})
		return err
	}
}

// answer is the server's answer to the upload of seeded(at)'s window: res, or, when res is nil, Unavailable.
func answer(at time.Time, res *apiv1.UploadWindowResponse) (httpstub.Exchange, error) {
	messages := []*apiv1.WindowMessage{{Id: "M1", SentAt: timestamppb.New(at), Sender: "alice",
		Parts: []*apiv1.WindowPart{{Text: "hi"}}}}
	history := apiv1.WindowKind_WINDOW_KIND_HISTORY
	body, err := proto.Marshal(&apiv1.UploadWindowRequest{ChatKey: chatKey, Kind: history, Messages: messages,
		WindowKey: window.Key(chatKey, history, window.Sources(messages)), Self: []string{"me"}})
	if err != nil {
		return httpstub.Exchange{}, err
	}
	response := httpstub.Response{Status: http.StatusServiceUnavailable,
		Header: http.Header{"Content-Type": {"application/json"}},
		Body:   fmt.Appendf(nil, `{"code":%q}`, connect.CodeUnavailable.String())}
	if res != nil {
		b, err := proto.Marshal(res)
		if err != nil {
			return httpstub.Exchange{}, err
		}
		response = httpstub.Response{Status: http.StatusOK, Header: http.Header{"Content-Type": {"application/proto"}},
			Body: b}
	}
	return httpstub.Exchange{Request: httpstub.Request{Method: http.MethodPost,
		URL: server + apiv1connect.ChatServiceUploadWindowProcedure, Body: body}, Response: response}, nil
}

var (
	receipt = &apiv1.UploadWindowResponse{Outcome: &apiv1.UploadWindowResponse_Receipt{Receipt: &apiv1.WindowReceipt{}}}
	// pending asks for the window again in a minute.
	pending = &apiv1.UploadWindowResponse{Outcome: &apiv1.UploadWindowResponse_Pending{
		Pending: &apiv1.WindowPending{RetryAfterMs: uint32(time.Minute / time.Millisecond)}}}
)

// timed is a step run at a time since the case began.
type timed struct {
	at  time.Duration
	run step
}

// Each case starts a core that names a server, unless it says none, with one assigned chat whose one window waits to
// upload; sends it lifecycle calls, each at its time once the last has settled; and says when the window was
// uploaded, over the hour after the case began. The server answers each upload in turn from answers (nil: it is down).
func TestTheLifecycleDrivesTheMemoryWindows(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		noServer bool
		answers  []*apiv1.UploadWindowResponse
		steps    []timed
		uploads  []time.Duration
	}{
		"Foreground uploads at once, and Background stops the uploads until the next Foreground": {
			answers: []*apiv1.UploadWindowResponse{pending, receipt},
			steps:   []timed{{0, foreground}, {0, background(0)}, {2 * time.Minute, foreground}},
			uploads: []time.Duration{0, 2 * time.Minute},
		},
		"a refresh uploads once its connections are done": {
			answers: []*apiv1.UploadWindowResponse{receipt},
			steps:   []timed{{0, refresh(time.Minute)}},
			uploads: []time.Duration{refreshFor},
		},
		"a doorbell uploads once its login's connection is done": {
			answers: []*apiv1.UploadWindowResponse{receipt},
			steps:   []timed{{0, withoutBackgroundSync}, {0, ring(time.Minute)}},
			uploads: []time.Duration{refreshFor},
		},
		"back online, a window a failed upload holds back uploads at once": {
			answers: []*apiv1.UploadWindowResponse{nil, receipt},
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
				dir := t.TempDir()
				c, br, err := started(sqlitetest.Empty.Open(t), a, b)
				if err != nil {
					t.Fatal(err)
				}
				sentAt := a.start.Add(-time.Hour)
				var exchanges []httpstub.Exchange
				for _, res := range tc.answers {
					e, err := answer(sentAt, res)
					if err != nil {
						t.Fatal(err)
					}
					exchanges = append(exchanges, e)
				}
				sent := &uploads{next: httpstub.New(t, exchanges...).Transport, start: a.start}
				c.host, c.transport, c.assigned = signedIn(), sent, func() []string { return []string{chatKey} }
				url := server
				if tc.noServer {
					url = ""
				}
				var errs []error
				_, err = c.Start(t.Context(), &corev1.StartRequest{DataDirectory: dir, ServerUrl: url})
				errs = append(errs, err, c.store.Load().Write(t.Context(), seeded(sentAt)))
				for _, s := range tc.steps {
					time.Sleep(time.Until(a.start.Add(s.at)))
					errs = append(errs, s.run(c, a, b))
					synctest.Wait()
				}
				time.Sleep(time.Until(a.start.Add(time.Hour)))
				synctest.Wait()
				if got := sent.sent(); !slices.Equal(got, tc.uploads) {
					errs = append(errs, fmt.Errorf("the window was uploaded at %v; want %v", got, tc.uploads))
				}
				if err := errors.Join(append(errs, ended(c, br))...); err != nil {
					t.Error(err)
				}
			})
		})
	}
}
