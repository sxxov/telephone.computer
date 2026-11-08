package core

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"slices"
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

// uploadedAt is when each upload stub was sent came, since start.
func uploadedAt(stub *http.Client, start time.Time) []time.Duration {
	var out []time.Duration
	for _, sent := range httpstub.SentTo(stub) {
		if sent.URL == server+apiv1connect.ChatServiceUploadWindowProcedure {
			out = append(out, sent.At.Sub(start))
		}
	}
	return out
}

// states is the server answering n reads of its state, with HTTP GET: the first with a state at version 1 whose one
// Space, paid for with no end, assigns chatKey's chat, and each after it, which names that state's ETag, with Not
// Modified; then the uploads of seeded(sentAt)'s window, each answered in turn from answers (answer).
func states(n int, sentAt time.Time, answers []*apiv1.UploadWindowResponse) ([]httpstub.Exchange, error) {
	body, err := proto.Marshal(&apiv1.GetStateResponse{StateVersion: 1,
		Spaces: []*apiv1.Space{{Id: "s", Entitlement: &apiv1.Entitlement{}, Chats: []string{chatKey}}}})
	if err != nil {
		return nil, err
	}
	url, err := httpstub.GetURL(server, apiv1connect.StateServiceGetStateProcedure, &apiv1.GetStateRequest{})
	if err != nil {
		return nil, err
	}
	var out []httpstub.Exchange
	for i := range n {
		etag, res := "", httpstub.Response{Status: http.StatusOK,
			Header: http.Header{"Content-Type": {"application/proto"}, "Etag": {`"1"`}}, Body: body}
		if i > 0 {
			etag, res = `"1"`, httpstub.Response{Status: http.StatusNotModified, Header: http.Header{"Etag": {`"1"`}}}
		}
		out = append(out, httpstub.Checked(http.MethodGet, url, func(header http.Header, _ []byte) error {
			if got := header.Get("If-None-Match"); got != etag {
				return fmt.Errorf("If-None-Match is %q, want %q", got, etag)
			}
			return nil
		}, res))
	}
	for _, res := range answers {
		e, err := answer(sentAt, res)
		if err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, nil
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
	response, err := httpstub.ConnectError(connect.NewError(connect.CodeUnavailable, errors.New("down")))
	if err != nil {
		return httpstub.Exchange{}, err
	}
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
		reads    int // of the server's state
		answers  []*apiv1.UploadWindowResponse
		steps    []timed
		uploads  []time.Duration
	}{
		"Foreground uploads at once, and Background stops the uploads until the next Foreground": {
			reads: 2, answers: []*apiv1.UploadWindowResponse{pending, receipt},
			steps:   []timed{{0, foreground}, {0, background(0)}, {2 * time.Minute, foreground}},
			uploads: []time.Duration{0, 2 * time.Minute},
		},
		"a refresh uploads once its connections are done": {
			reads: 1, answers: []*apiv1.UploadWindowResponse{receipt},
			steps:   []timed{{0, refresh(time.Minute)}},
			uploads: []time.Duration{refreshFor},
		},
		"a doorbell uploads once its login's connection is done": {
			reads: 1, answers: []*apiv1.UploadWindowResponse{receipt},
			steps:   []timed{{0, withoutBackgroundSync}, {0, ring(time.Minute)}},
			uploads: []time.Duration{refreshFor},
		},
		"back online, the state is read again, and a window a failed upload holds back uploads at once": {
			reads: 2, answers: []*apiv1.UploadWindowResponse{nil, receipt},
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
				exchanges, err := states(tc.reads, sentAt, tc.answers)
				if err != nil {
					t.Fatal(err)
				}
				stub := httpstub.New(t, exchanges...)
				c.host, c.transport = signedIn(), stub.Transport
				url := server
				if tc.noServer {
					url = ""
				}
				if _, err := c.Start(t.Context(), &corev1.StartRequest{DataDirectory: dir, ServerUrl: url}); err != nil {
					t.Fatal(errors.Join(err, ended(c, br)))
				}
				errs := []error{c.store.Load().Write(t.Context(), seeded(sentAt))}
				for _, s := range tc.steps {
					time.Sleep(time.Until(a.start.Add(s.at)))
					errs = append(errs, s.run(c, a, b))
					synctest.Wait()
				}
				time.Sleep(time.Until(a.start.Add(time.Hour)))
				synctest.Wait()
				if got := uploadedAt(stub, a.start); !slices.Equal(got, tc.uploads) {
					errs = append(errs, fmt.Errorf("the window was uploaded at %v; want %v", got, tc.uploads))
				}
				if err := errors.Join(append(errs, ended(c, br))...); err != nil {
					t.Error(err)
				}
			})
		})
	}
}
