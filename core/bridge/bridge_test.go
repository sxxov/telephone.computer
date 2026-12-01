package bridge

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"sync/atomic"
	"time"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/simplevent"
	"maunium.net/go/mautrix/event"

	"telephone.computer/core/harness/network"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/templates"
	"telephone.computer/shared/logging"
)

// coreSQLite is the template of the core.sqlite files the cases' bridges write.
var coreSQLite = templates.New(store.Open)

// The test network, and the user's one login to it.
const (
	testNetwork = "testnet"
	login       = networkid.UserLoginID("login")
)

var (
	// me is the user, on any of their devices; alice is a contact.
	me    = bridgev2.EventSender{IsFromMe: true, Sender: "me", SenderLogin: login}
	alice = bridgev2.EventSender{Sender: "alice"}
	// dm is the user's chat with Alice, which is theirs alone; family is a group, which every login in it shares.
	dm     = networkid.PortalKey{ID: "alice", Receiver: login}
	family = networkid.PortalKey{ID: "family"}
)

// world is what the test network says of a case's chats: each login's client answers what bridgev2 asks from it,
// and sends nothing to the network.
type world struct {
	info     bridgev2.ChatInfo
	features event.RoomFeatures
	// history is what a chat's first backfill fetches.
	history bridgev2.FetchMessagesResponse
	// people are the profiles of the network's users, as the network gives them.
	people map[networkid.UserID]bridgev2.UserInfo
	// send answers a message the user sends from this device.
	send func(*bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse, error)
	// read are the messages the user's reads in this app reached the network for, in turn. bridgev2 hands a read to
	// the client in the call that queues it, so only that call's goroutine appends.
	read []networkid.MessageID
	// manyReactions is a network whose senders react to a message with any number of emoji, each its own reaction,
	// which the network names by the emoji; else a sender has one reaction to a message, with no emoji id.
	manyReactions bool
	// reacted are the user's reactions in this app that reached the network, in turn, as their emoji; an unreaction
	// as "". bridgev2 hands each to the client in the call that queues it.
	reacted []string
	// media is the outbox's media directory, or "" for one that holds no file.
	media string
	// offline is a login that is not logged in, as a client whose connection is down says: bridgev2 hands it nothing.
	offline atomic.Bool
}

var (
	_ bridgev2.BackfillingNetworkAPI         = client{}
	_ bridgev2.ReadReceiptHandlingNetworkAPI = client{}
	_ bridgev2.ReactionHandlingNetworkAPI    = client{}
)

// client is a login's client of the test network.
type client struct{ n *world }

func (c client) Connect(context.Context)                                  {}
func (c client) Disconnect()                                              {}
func (c client) IsLoggedIn() bool                                         { return !c.n.offline.Load() }
func (c client) LogoutRemote(context.Context)                             {}
func (c client) IsThisUser(_ context.Context, user networkid.UserID) bool { return user == me.Sender }

func (c client) GetChatInfo(context.Context, *bridgev2.Portal) (*bridgev2.ChatInfo, error) {
	info := c.n.info
	return &info, nil
}

func (c client) GetUserInfo(_ context.Context, ghost *bridgev2.Ghost) (*bridgev2.UserInfo, error) {
	info, ok := c.n.people[ghost.ID]
	if !ok {
		return nil, nil
	}
	return &info, nil
}

func (c client) GetCapabilities(context.Context, *bridgev2.Portal) *event.RoomFeatures {
	features := c.n.features
	return &features
}

func (c client) HandleMatrixMessage(_ context.Context, msg *bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse,
	error,
) {
	if c.n.send == nil {
		return nil, errors.ErrUnsupported
	}
	return c.n.send(msg)
}

func (c client) HandleMatrixReadReceipt(_ context.Context, receipt *bridgev2.MatrixReadReceipt) error {
	if receipt.ExactMessage == nil {
		return errors.New("a read of no message bridgev2 holds")
	}
	c.n.read = append(c.n.read, receipt.ExactMessage.ID)
	return nil
}

func (c client) PreHandleMatrixReaction(_ context.Context, msg *bridgev2.MatrixReaction) (
	bridgev2.MatrixReactionPreResponse, error,
) {
	key := msg.Content.RelatesTo.Key
	if c.n.manyReactions {
		return bridgev2.MatrixReactionPreResponse{SenderID: me.Sender, EmojiID: networkid.EmojiID(key), Emoji: key},
			nil
	}
	return bridgev2.MatrixReactionPreResponse{SenderID: me.Sender, Emoji: key, MaxReactions: 1}, nil
}

func (c client) HandleMatrixReaction(_ context.Context, msg *bridgev2.MatrixReaction) (*database.Reaction, error) {
	c.n.reacted = append(c.n.reacted, msg.PreHandleResp.Emoji)
	return nil, nil
}

func (c client) HandleMatrixReactionRemove(context.Context, *bridgev2.MatrixReactionRemove) error {
	c.n.reacted = append(c.n.reacted, "")
	return nil
}

func (c client) FetchMessages(context.Context, bridgev2.FetchMessagesParams) (*bridgev2.FetchMessagesResponse, error) {
	history := c.n.history
	return &history, nil
}

// bridged is a case's bridge: bridgev2 over a database of its own, with this side writing to core.sqlite, and the
// user's login to the network, on which the case has the network send events.
type bridged struct {
	store *store.Store
	// matrix is this side, which the core calls for what the user does in this app.
	matrix *Connector
	bridge *network.Bridge
	login  *bridgev2.UserLogin
	// errors is what bridgev2 and this side logged at error level, such as a write of this side's that failed.
	errors *sink.Writer
}

// start starts a bridge of n over upstream, bridgev2's database, with this side writing to s, and signs the user in.
// Its caller stops it.
func start(ctx context.Context, s *store.Store, upstream *sql.DB, n *world) (*bridged, error) {
	return startLogging(ctx, s, upstream, n, io.Discard)
}

// startLogging is start, with this side's log written to side too.
func startLogging(ctx context.Context, s *store.Store, upstream *sql.DB, n *world, side io.Writer) (*bridged,
	error,
) {
	logged := &sink.Writer{}
	matrix := New(s, n.media, logging.New(io.MultiWriter(logged, side)))
	testnet := &network.Connector{ID: testNetwork,
		Client: func(*bridgev2.UserLogin) bridgev2.NetworkAPI { return client{n} }}
	built, err := Build(upstream, matrix, testnet, BuildConfig(),
		slog.New(slog.NewJSONHandler(logged, &slog.HandlerOptions{Level: slog.LevelError})))
	if err != nil {
		return nil, err
	}
	br, err := network.Start(ctx, built, Stop, UserID, database.UserLogin{ID: login, RemoteName: "Me"})
	if err != nil {
		return nil, err
	}
	return &bridged{store: s, matrix: matrix, bridge: br, login: br.Logins[0], errors: logged}, nil
}

// send has the network send the events in turn, each of which bridgev2 handles before it returns, and fails if one
// was not handled or bridgev2 logged an error.
func (b *bridged) send(events ...bridgev2.RemoteEvent) error {
	for i, evt := range events {
		if res := b.login.QueueRemoteEvent(evt); !res.Success {
			return fmt.Errorf("event %d (%s) was not handled: %v", i, evt.GetType(), res.Error)
		}
	}
	if logged := b.errors.String(); logged != "" {
		return fmt.Errorf("bridgev2 logged errors: %s", logged)
	}
	return nil
}

// rows are a chat's rows, as the user's login sees it: the chat's, its parts, oldest first, its reactions and its
// receipts.
type rows struct {
	chat      coredb.Chat
	parts     []coredb.Message
	reactions []coredb.Reaction
	receipts  []coredb.Receipt
}

// read reads the rows of a portal's chat.
func (b *bridged) read(ctx context.Context, key networkid.PortalKey) (rows, error) {
	var r rows
	err := b.store.Read(ctx, func(q *coredb.Queries) error {
		var err error
		if r.chat, err = q.LoadChat(ctx, canon.FormatChatKey(testNetwork, string(login), string(key.ID))); err != nil {
			return err
		}
		if r.parts, err = q.ListChatParts(ctx, r.chat.ID); err != nil {
			return err
		}
		for i := range r.parts {
			// The row's own ids and seq are the store's; a case names a part by its network ids.
			r.parts[i].Rowid, r.parts[i].ChatID, r.parts[i].Seq = 0, 0, 0
		}
		if r.reactions, err = q.ListChatReactions(ctx, r.chat.ID); err != nil {
			return err
		}
		for i := range r.reactions {
			r.reactions[i].ChatID = 0
		}
		r.receipts, err = q.ListChatReceipts(ctx, r.chat.ID)
		for i := range r.receipts {
			r.receipts[i].ChatID = 0
		}
		return err
	})
	return r, err
}

// deriveEventTime returns the time of a case's nth event.
func deriveEventTime(n int) time.Time { return time.UnixMilli(1_700_000_000_000 + int64(n)*1000) }

// makeEventMeta returns the metadata of an event of a type in a chat, from a sender, at its nth time. It makes the chat
// if need be.
func makeEventMeta(key networkid.PortalKey, t bridgev2.RemoteEventType, sender bridgev2.EventSender, n int) simplevent.EventMeta {
	return simplevent.EventMeta{Type: t, PortalKey: key, Sender: sender, Timestamp: deriveEventTime(n), CreatePortal: true}
}
