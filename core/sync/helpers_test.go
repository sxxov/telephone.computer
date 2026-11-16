package sync

import (
	"context"
	"database/sql"
	"net/http"
	"strconv"
	"time"

	"google.golang.org/protobuf/types/known/timestamppb"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/host/hosttest"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/core/sync/windowtest"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/sqlitetest"
	"telephone.computer/shared/window"
)

// coreSQLite is the template of core.sqlite as the core opens it, migrated, holding testAccount's account.
var coreSQLite = sqlitetest.Seeded(store.Open, testAccount)

// testAccount writes the tests' account to core.sqlite over db: login on testNetwork, whose own id is self. No query
// of the core's records a login's own id yet, so the tests write it themselves.
func testAccount(ctx context.Context, db *sql.DB) error {
	_, err := db.ExecContext(ctx, `INSERT INTO account (network, login_id, self_id) VALUES (?, 'login', ?)`, testNetwork,
		self)
	return err
}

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

// syncOf is the memory windows of s, uploaded to the server over transport, as the device signed in as h.
func syncOf(s *store.Store, transport http.RoundTripper, h hosttest.Host) *Sync {
	return New(s, NewClient(transport, windowtest.Server, h.Client()), h.Client())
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

// keyed is req as a window of windowtest.ChatKey's chat: keyed as shared/window keys the messages it carries.
func keyed(req *apiv1.UploadWindowRequest) *apiv1.UploadWindowRequest {
	req.ChatKey = windowtest.ChatKey
	req.WindowKey = window.Key(windowtest.ChatKey, req.Kind, window.Sources(req.Messages, window.Uploaded))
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

// seeded writes a chat of the template's account (coreSQLite) for each key, each more recently active than the one
// before, and alice and bob, of whom the device has a name for alice alone; then the lines of windowtest.ChatKey's chat.
func seeded(keys []string, lines ...line) func(*coredb.Queries) error {
	return func(q *coredb.Queries) error {
		ctx := context.Background()
		account, err := q.Account(ctx, coredb.AccountParams{Network: testNetwork, LoginID: "login"})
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
			if _, err := inserted(ctx, q, windowtest.ChatKey, l); err != nil {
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
