package sync

import (
	"context"
	"database/sql"
	"net/http"
	"strconv"
	"time"

	"google.golang.org/protobuf/types/known/timestamppb"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/backend"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/harness/templates"
	"telephone.computer/shared/window"
)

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
	return New(s, NewClient(transport, backend.Server, h.Serve()), h.Serve())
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
		Status: corev1.MessageStatus_MESSAGE_STATUS_DELIVERED}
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

// buildWires builds lines as a window carries them.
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

// upload is the live window of arrived(ids...).
func upload(ids ...string) *apiv1.UploadWindowRequest {
	return addKeys(&apiv1.UploadWindowRequest{Kind: apiv1.WindowKind_WINDOW_KIND_LIVE, Messages: buildWires(makeArrivals(ids...)...)})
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

// prepareUpload returns upload(ids...) as the core sends it in the foreground.
func prepareUpload(ids ...string) *apiv1.UploadWindowRequest { return prepareSent(upload(ids...)) }

// seedChats writes a chat of the test account for each key, each more recently active than the one
// before, and alice and bob, of whom the device has a name for alice alone; then the lines of backend.ChatKey's chat.
func seedChats(keys []string, lines ...line) func(*coredb.Queries) error {
	return func(q *coredb.Queries) error {
		ctx := context.Background()
		account, err := q.ReadAccount(ctx, coredb.ReadAccountParams{Network: testNetwork, LoginID: "account"})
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

// insertLine writes l as a row of key's chat, and returns its rowid.
func insertLine(ctx context.Context, q *coredb.Queries, key string, l line) (int64, error) {
	chat, err := q.LoadChat(ctx, key)
	if err != nil {
		return 0, err
	}
	return q.InsertMessage(ctx, l.buildRow(chat.ID))
}
