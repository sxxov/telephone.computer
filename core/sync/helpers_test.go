package sync

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"strconv"
	gosync "sync"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/httpstub"
	"telephone.computer/shared/sqlitetest"
	"telephone.computer/shared/window"
)

// coreSQLite is the template of core.sqlite as the core opens it, migrated.
var coreSQLite = sqlitetest.New(store.Open)

// server is the server's base URL in every test, which the strict stub matches.
const server = "https://api.telephone.test"

// chatKey is the chat the tests' windows come from.
const chatKey = "761be09ba247188ea422c78cad02893427589f8fde428069c8e14d6640572cb6"

// testNetwork is the account's network, which the core never decides by.
const testNetwork = "testnet"

// self is the account's own id on its network; alice and bob are people in its chats, of whom the device has a name
// for alice alone.
const (
	self  = "60100000000"
	alice = "60123456789"
	bob   = "60198765432"
)

var (
	// errLocked is a keychain the app cannot read, as before the device's first unlock.
	errLocked = errors.New("the keychain is locked")
	// errDeadline is how a call that ran out of time ends.
	errDeadline = context.DeadlineExceeded
)

// The server's answers to an upload.
var (
	receipt = &apiv1.UploadWindowResponse{Outcome: &apiv1.UploadWindowResponse_Receipt{Receipt: &apiv1.WindowReceipt{}}}
	// unanswered is an answer that holds neither a receipt nor a delay.
	unanswered = &apiv1.UploadWindowResponse{}
)

// pendingAfter is the server's answer that it has no receipt yet, asking for the window again after after.
func pendingAfter(after time.Duration) *apiv1.UploadWindowResponse {
	return &apiv1.UploadWindowResponse{Outcome: &apiv1.UploadWindowResponse_Pending{
		Pending: &apiv1.WindowPending{RetryAfterMs: uint32(after / time.Millisecond)},
	}}
}

// answer is the server answering an upload of req with res, as the generated types encode both.
func answer(req *apiv1.UploadWindowRequest, res *apiv1.UploadWindowResponse) (httpstub.Exchange, error) {
	body, err := proto.Marshal(res)
	if err != nil {
		return httpstub.Exchange{}, err
	}
	return exchange(req, httpstub.Response{Status: http.StatusOK,
		Header: http.Header{"Content-Type": {"application/proto"}}, Body: body})
}

// refuse is the server refusing an upload of req with code, in HTTP status, as Connect's protocol writes an error, and
// with header's fields too.
func refuse(req *apiv1.UploadWindowRequest, status int, code connect.Code, header http.Header,
) (httpstub.Exchange, error) {
	fields := http.Header{"Content-Type": {"application/json"}}
	maps.Copy(fields, header)
	return exchange(req, httpstub.Response{Status: status, Header: fields,
		Body: fmt.Appendf(nil, `{"code":%q}`, code.String())})
}

// exchange is an upload of req answered by res.
func exchange(req *apiv1.UploadWindowRequest, res httpstub.Response) (httpstub.Exchange, error) {
	body, err := proto.Marshal(req)
	return httpstub.Exchange{
		Request: httpstub.Request{Method: http.MethodPost, URL: server + apiv1connect.ChatServiceUploadWindowProcedure,
			Body: body},
		Response: res,
	}, err
}

// restartable is the server as a test restarts it: from each restart it answers through a new strict stub, which
// knows nothing of the requests the last one saw.
type restartable struct {
	mu   gosync.Mutex
	stub http.RoundTripper
}

func (r *restartable) restart(stub *http.Client) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.stub = stub.Transport
}

func (r *restartable) RoundTrip(req *http.Request) (*http.Response, error) {
	r.mu.Lock()
	stub := r.stub
	r.mu.Unlock()
	return stub.RoundTrip(req)
}

// host answers the platform host's calls as the app does, through the generated client: the session token, or none,
// or a keychain it cannot read; and the device's time zone, UTC unless it names one.
type host struct {
	token  string // "" for none
	locked bool
	zone   string
}

func (h host) client() corev1.PlatformHostService {
	return corev1.NewPlatformHostServiceClient(func(procedure string, _ []byte) ([]byte, error) {
		switch procedure {
		case corev1.PlatformHostServiceReadSecretProcedure:
			switch {
			case h.locked:
				return nil, errLocked
			case h.token == "":
				return proto.Marshal(&corev1.ReadSecretResponse{
					Outcome: &corev1.ReadSecretResponse_Missing_{Missing: &corev1.ReadSecretResponse_Missing{}},
				})
			}
			return proto.Marshal(&corev1.ReadSecretResponse{
				Outcome: &corev1.ReadSecretResponse_Found_{Found: &corev1.ReadSecretResponse_Found{Value: h.token}},
			})
		case corev1.PlatformHostServiceTimeZoneProcedure:
			zone := h.zone
			if zone == "" {
				zone = "UTC"
			}
			return proto.Marshal(&corev1.TimeZoneResponse{Name: zone})
		}
		return nil, fmt.Errorf("the tests' host does not answer %s", procedure)
	})
}

// syncOf is the memory windows of s, uploaded to the server over transport, as the device signed in as h.
func syncOf(s *store.Store, transport http.RoundTripper, h host) *Sync {
	return New(s, NewClient(&http.Client{Transport: transport}, server, h.client()), h.client())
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

func (l line) row(chat int64) coredb.InsertMessageParams {
	return coredb.InsertMessageParams{ChatID: chat, SourceID: sql.NullString{String: l.id, Valid: true},
		SortTs: l.at.UnixMilli(), Sender: l.sender, FromMe: l.sender == self, Text: l.text, ReplyTo: l.replyTo,
		Status: corev1.MessageStatus_MESSAGE_STATUS_DELIVERED}
}

func (l line) wire() *apiv1.WindowMessage {
	return &apiv1.WindowMessage{Id: l.id, Revision: l.revision(), SentAt: timestamppb.New(l.at), Sender: l.sender,
		ReplyTo: l.replyTo, Parts: []*apiv1.WindowPart{{Text: l.text}}}
}

// revision is the message's revision as a window names it: the time of its edit, in milliseconds, or "".
func (l line) revision() string {
	if l.edited.IsZero() {
		return ""
	}
	return strconv.FormatInt(l.edited.UnixMilli(), 10)
}

// arrived is a message from alice for each id, sent a minute apart from 2000-01-01, the bubble's start, each saying
// "message " and its id.
func arrived(ids ...string) []line {
	lines := make([]line, len(ids))
	for i, id := range ids {
		lines[i] = line{id: id, at: time.Date(2000, 1, 1, 0, i, 0, 0, time.UTC), sender: alice, text: "message " + id}
	}
	return lines
}

// wires is lines as a window carries them.
func wires(lines ...line) []*apiv1.WindowMessage {
	var out []*apiv1.WindowMessage
	for _, l := range lines {
		out = append(out, l.wire())
	}
	return out
}

// keyed is req as a window of chatKey's chat: keyed as shared/window keys the messages it carries.
func keyed(req *apiv1.UploadWindowRequest) *apiv1.UploadWindowRequest {
	req.ChatKey = chatKey
	req.WindowKey = window.Key(chatKey, req.Kind, window.Sources(req.Messages))
	return req
}

// upload is the live window of arrived(ids...).
func upload(ids ...string) *apiv1.UploadWindowRequest {
	return keyed(&apiv1.UploadWindowRequest{Kind: apiv1.WindowKind_WINDOW_KIND_LIVE, Messages: wires(arrived(ids...)...)})
}

// sent is req as the core sends it in the foreground, from a chat whose only named sender is alice: naming her and
// the account, and, for a live window, waiting for its summary.
func sent(req *apiv1.UploadWindowRequest) *apiv1.UploadWindowRequest {
	req.Participants = []*apiv1.Participant{{Id: alice, Name: "Alice"}}
	req.Self = []string{self}
	if req.Kind == apiv1.WindowKind_WINDOW_KIND_LIVE {
		req.WaitMs = uint32(liveWait / time.Millisecond)
	}
	return req
}

// uploaded is upload(ids...) as the core sends it in the foreground.
func uploaded(ids ...string) *apiv1.UploadWindowRequest { return sent(upload(ids...)) }

// seeded writes an account whose own id is self, a chat of it for each key, each more recently active than the one
// before, and alice and bob, of whom the device has a name for alice alone; then the lines of chatKey's chat.
func seeded(keys []string, lines ...line) func(*coredb.Queries) error {
	return func(q *coredb.Queries) error {
		ctx := context.Background()
		account, err := q.Account(ctx, coredb.AccountParams{Network: testNetwork, LoginID: "login"})
		if err != nil {
			return err
		}
		if err := q.SetAccountSelf(ctx, coredb.SetAccountSelfParams{SelfID: self, ID: account}); err != nil {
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
			if _, err := inserted(ctx, q, chatKey, l); err != nil {
				return err
			}
		}
		return nil
	}
}

// inserted writes l as a row of key's chat, and returns its rowid.
func inserted(ctx context.Context, q *coredb.Queries, key string, l line) (int64, error) {
	chat, err := q.Chat(ctx, key)
	if err != nil {
		return 0, err
	}
	return q.InsertMessage(ctx, l.row(chat.ID))
}
