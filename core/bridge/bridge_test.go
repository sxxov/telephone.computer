package bridge

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"reflect"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/simplevent"
	"maunium.net/go/mautrix/bridgev2/status"
	"maunium.net/go/mautrix/event"

	corev1 "telephone.computer/core/api/gen/core/v1"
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
	// dm is the user's chat with Alice, which is theirs alone; family is a group, which every member shares (groups),
	// as the login sees it.
	dm     = networkid.PortalKey{ID: "alice", Receiver: login}
	family = networkid.PortalKey{ID: "family", Receiver: login}
	groups = []networkid.PortalID{family.ID}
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
	// refused, if set, runs each time the login says it is not logged in, before bridgev2 has its answer.
	refused func()
	// live is the states besides Connected and Backfilling in which the network calls its client's connection up, or
	// nil for none.
	live LiveState
}

var (
	_ bridgev2.BackfillingNetworkAPI         = client{}
	_ bridgev2.ReadReceiptHandlingNetworkAPI = client{}
	_ bridgev2.ReactionHandlingNetworkAPI    = client{}
)

// makePhotoFeatures returns a chat's features that take a JPEG photo, fresh for each case: its map holds pointers.
func makePhotoFeatures() event.RoomFeatures {
	return event.RoomFeatures{File: event.FileFeatureMap{event.MsgImage: {
		MimeTypes: map[string]event.CapabilitySupportLevel{"image/jpeg": event.CapLevelFullySupported},
	}}}
}

// client is a login's client of the test network.
type client struct{ n *world }

func (c client) Connect(context.Context) {}
func (c client) Disconnect()             {}
func (c client) IsLoggedIn() bool {
	if !c.n.offline.Load() {
		return true
	}
	if c.n.refused != nil {
		c.n.refused()
	}
	return false
}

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
	testnet := &network.Connector{ID: testNetwork, Groups: groups,
		Client: func(*bridgev2.UserLogin) bridgev2.NetworkAPI { return client{n} }}
	matrix := New(s, n.media, logging.New(io.MultiWriter(logged, side))).SetLiveState(n.live).
		SetIsShared(testnet.IsShared)
	built, err := Build(upstream, matrix, testnet, BuildConfig(),
		slog.New(slog.NewJSONHandler(logged, &slog.HandlerOptions{Level: slog.LevelError})))
	if err != nil {
		return nil, err
	}
	br, err := network.Start(ctx, built, Stop, UserID, database.UserLogin{ID: login, RemoteName: "Me"})
	if err != nil {
		return nil, err
	}
	return &bridged{store: s, matrix: matrix, bridge: br, login: br.Accounts[0], errors: logged}, nil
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

func (b *bridged) readChatRows(ctx context.Context, key networkid.PortalKey) (rows, error) {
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
			// The row's own ids and seq are the store's, and a send's command id its network's, random; a case names a
			// part by its network ids.
			r.parts[i].Rowid, r.parts[i].ChatID, r.parts[i].Seq, r.parts[i].CommandID = 0, 0, 0, sql.NullString{}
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

// claimDue claims what a notify pass would take now, in every chat, and names each row by its message's source id and
// part, "reaction to" the message for a reaction's, sorted.
func (b *bridged) claimDue(ctx context.Context) ([]string, error) {
	var due []string
	err := b.store.Write(ctx, func(q *coredb.Queries) error {
		claimed, err := q.ClaimNotifyDue(ctx, coredb.ClaimNotifyDueParams{Now: 1, Stale: 1})
		if err != nil {
			return err
		}
		for _, row := range claimed {
			parts, err := q.ListChatParts(ctx, row.ChatID)
			if err != nil {
				return err
			}
			i := slices.IndexFunc(parts, func(p coredb.Message) bool { return p.Rowid == row.MessageRowid })
			if i < 0 {
				return fmt.Errorf("due row %d names no part of its chat", row.ID)
			}
			name := parts[i].SourceID.String + parts[i].Part
			if row.ReactionRowid.Valid {
				name = "reaction to " + name
			}
			due = append(due, name)
		}
		return nil
	})
	slices.Sort(due)
	return due, err
}

// deriveEventTime returns the time of a case's nth event.
func deriveEventTime(n int) time.Time { return time.UnixMilli(1_700_000_000_000 + int64(n)*1000) }

// makeEventMeta returns the metadata of an event of a type in a chat, from a sender, at its nth time. It makes the chat
// if need be.
func makeEventMeta(key networkid.PortalKey, t bridgev2.RemoteEventType, sender bridgev2.EventSender,
	n int,
) simplevent.EventMeta {
	return simplevent.EventMeta{Type: t, PortalKey: key, Sender: sender, Timestamp: deriveEventTime(n), CreatePortal: true}
}

// A loop of bridgev2's that begins only once its bridge has stopped ends at once (mautrix-go's carried patch 0006), so
// a bridge the lifecycle stops right after Open, before the loops Open began are running, leaves none running.
func TestALoopBegunAfterItsBridgeStoppedEndsAtOnce(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		config := BuildConfig()
		config.Backfill.Queue.Enabled, config.Backfill.Queue.BatchDelay = true, 20
		testnet := &network.Connector{ID: testNetwork,
			Capabilities: &bridgev2.NetworkGeneralCapabilities{DisappearingMessages: true}}
		br, _, _, err := Open(t.Context(), t.TempDir(), coreSQLite.Open(t), &Network{Connector: testnet, Config: config},
			logging.New(io.Discard))
		if err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		Stop(br)
		ended := make(chan struct{})
		go func() {
			br.RunBackfillQueue()
			br.DisappearLoop.Start()
			close(ended)
		}()
		select {
		case <-ended:
		case <-time.After(time.Minute):
			t.Fatal("a loop begun after its bridge stopped still runs a minute on")
		}
	})
}

// A bridge Open makes keeps its network's shared fact: a group the network shares is a shared chat, and a DM is not.
func TestABridgeOpenedOverANetworkSharesWhatTheNetworkShares(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		ctx := t.Context()
		s := coreSQLite.Open(t)
		testnet := &network.Connector{ID: testNetwork, Groups: groups,
			Client: func(*bridgev2.UserLogin) bridgev2.NetworkAPI { return client{&world{}} }}
		br, matrix, _, err := Open(ctx, t.TempDir(), s,
			&Network{Connector: testnet, Config: BuildConfig(), IsShared: testnet.IsShared}, logging.New(io.Discard))
		if err != nil {
			t.Fatal(err)
		}
		defer func() {
			synctest.Wait() // Open's loops start in goroutines of their own; once each waits, Stop can end them
			Stop(br)
		}()
		user, err := br.GetUserByMXID(ctx, UserID)
		if err != nil {
			t.Fatal(err)
		}
		account, err := user.NewLogin(ctx, &database.UserLogin{ID: login}, nil)
		if err != nil {
			t.Fatal(err)
		}
		b := &bridged{store: s, matrix: matrix, login: account, errors: &sink.Writer{}}
		if err := b.send(makeMessage(family, "g1", alice, 1, makeText("hi")),
			makeMessage(dm, "d1", alice, 2, makeText("hi"))); err != nil {
			t.Fatal(err)
		}
		for key, want := range map[networkid.PortalKey]bool{family: true, dm: false} {
			got, err := b.readChatRows(ctx, key)
			if err != nil {
				t.Fatal(err)
			}
			if got.chat.Shared != want {
				t.Errorf("%s's chat is shared %t; want %t, as the network says", key.ID, got.chat.Shared, want)
			}
		}
	})
}

// A login's state, as bridgev2 reports it, is its account's, with the name the network gave it.
func TestALoginsStateIsItsAccounts(t *testing.T) {
	t.Parallel()
	for name, state := range map[string]status.BridgeStateEvent{
		"connected":       status.StateConnected,
		"signed out":      status.StateBadCredentials,
		"failing to sync": status.StateTransientDisconnect,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), &world{})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			filled := status.BridgeState{StateEvent: state}.Fill(b.login)
			if err := b.bridge.Matrix.SendBridgeStatus(t.Context(), &filled); err != nil {
				t.Fatal(err)
			}
			var account coredb.Account
			err = b.store.Read(t.Context(), func(q *coredb.Queries) (err error) {
				account, err = q.FindAccount(t.Context(), coredb.FindAccountParams{Network: testNetwork,
					LoginID: string(login)})
				return err
			})
			if err != nil || account.State != string(state) || account.Name != "Me" {
				t.Errorf("account %+v, %v; want %s, named Me", account, err, state)
			}
		})
	}
}

// A state that reaches this side after bridgev2 deleted its login, as a logout's last state does from bridgev2's queue,
// writes no account row: the account erased once the login is gone stays erased.
func TestAStateOfADeletedLoginWritesNoAccount(t *testing.T) {
	t.Parallel()
	b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), &world{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.bridge.Stop)
	late := status.BridgeState{StateEvent: status.StateLoggedOut}.Fill(b.login)
	b.login.Delete(t.Context(), status.BridgeState{}, bridgev2.DeleteOpts{DontCleanupRooms: true})
	if err := b.store.DeleteAccount(t.Context(), testNetwork, string(login)); err != nil {
		t.Fatal(err)
	}
	if err := b.bridge.Matrix.SendBridgeStatus(t.Context(), &late); err != nil {
		t.Fatal(err)
	}
	err = b.store.Read(t.Context(), func(q *coredb.Queries) error {
		_, err := q.FindAccount(t.Context(), coredb.FindAccountParams{Network: testNetwork, LoginID: string(login)})
		return err
	})
	if !errors.Is(err, sql.ErrNoRows) {
		t.Errorf("reading the erased account after its late state returned %v; want no row", err)
	}
}

// A message for a chat new to a login bridgev2 deleted, as one already queued as the login goes, makes no room: the
// account erased once the login is gone keeps no row, chat or text.
func TestAMessageForADeletedLoginMakesNoChat(t *testing.T) {
	t.Parallel()
	b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), &world{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.bridge.Stop)
	b.login.Delete(t.Context(), status.BridgeState{}, bridgev2.DeleteOpts{DontCleanupRooms: true})
	if err := b.store.DeleteAccount(t.Context(), testNetwork, string(login)); err != nil {
		t.Fatal(err)
	}
	sendErr := b.send(makeMessage(dm, "m1", alice, 1, makeText(sink.Sentinel)))
	err = b.store.Read(t.Context(), func(q *coredb.Queries) error {
		_, err := q.FindAccount(t.Context(), coredb.FindAccountParams{Network: testNetwork, LoginID: string(login)})
		return err
	})
	if !errors.Is(err, sql.ErrNoRows) {
		t.Errorf("reading the erased account after a late message returned %v (the send: %v); want no row", err, sendErr)
	}
	if _, err := b.readChatRows(t.Context(), dm); !errors.Is(err, sql.ErrNoRows) {
		t.Errorf("reading the late message's chat returned %v (the send: %v); want no row", err, sendErr)
	}
}

// A read in this app reads the chat here up to a part, as a read on another device does, and bridgev2 sends it to the
// network as the read of that exact message.
func TestAReadInThisAppReadsTheChatAndReachesTheNetwork(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		upTo     networkid.MessageID
		statuses []corev1.MessageStatus // of m1 and m2, which Alice sent
		unread   int64
	}{
		"up to the newest": {upTo: "m2", statuses: []corev1.MessageStatus{statusRead, statusRead}},
		"up to an older message": {
			upTo: "m1", statuses: []corev1.MessageStatus{statusRead, statusDelivered}, unread: 1,
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			dmType := database.RoomTypeDM
			n := &world{info: bridgev2.ChatInfo{Type: &dmType}}
			b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), n)
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("a")),
				makeMessage(dm, "m2", alice, 2, makeText("b"))); err != nil {
				t.Fatal(err)
			}
			before, err := b.readChatRows(t.Context(), dm)
			if err != nil {
				t.Fatal(err)
			}
			b.reportConnected(t)
			if err := b.matrix.ReadViaOutbox(t.Context(), before.chat.ID, string(tc.upTo), "", deriveEventTime(3)); err != nil {
				t.Fatal(err)
			}
			// The read is handed over off the call, by a worker the bridge's wait covers.
			b.matrix.workers.running.Wait()
			if _, err := b.readChatRead(t, before.chat.ID); !errors.Is(err, sql.ErrNoRows) {
				t.Errorf("the chat's read command is %v once the network took it, want it gone", err)
			}
			if logged := b.errors.String(); logged != "" {
				t.Fatalf("bridgev2 logged errors: %s", logged)
			}
			got, err := b.readChatRows(t.Context(), dm)
			if err != nil {
				t.Fatal(err)
			}
			statuses := make([]corev1.MessageStatus, len(got.parts))
			for i, p := range got.parts {
				statuses[i] = p.Status
			}
			if want := []networkid.MessageID{tc.upTo}; !reflect.DeepEqual(n.read, want) {
				t.Errorf("the network was told of reads up to %v; want %v", n.read, want)
			}
			if !reflect.DeepEqual(statuses, tc.statuses) || got.chat.Unread != tc.unread {
				t.Errorf("statuses %v, %d unread; want %v, %d", statuses, got.chat.Unread, tc.statuses, tc.unread)
			}
		})
	}
}

// A read bridgev2 fails on stays the chat's read command for the next wake, and the call that made it succeeds: the chat
// is read on this phone whatever the network does, and bridgev2's error, which can quote the network's ids, is only
// logged by class.
func TestAReadBridgev2FailsOnStaysForTheNextWake(t *testing.T) {
	t.Parallel()
	s, upstream := coreSQLite.Open(t), network.Database.Open(t)
	b, err := start(t.Context(), s, upstream, &world{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.bridge.Stop)
	// A chat whose portal bridgev2 has yet to load, so it looks it up in its database, which is closed.
	var chat int64
	if err := s.Write(t.Context(), func(q *coredb.Queries) error {
		account, err := q.ReadAccount(t.Context(), coredb.ReadAccountParams{Network: testNetwork, LoginID: string(login)})
		if err != nil {
			return err
		}
		chat, err = q.UpsertChat(t.Context(), coredb.UpsertChatParams{Key: canon.FormatChatKey(testNetwork, string(login),
			sink.Sentinel), AccountID: account, Capabilities: "{}"})
		return err
	}); err != nil {
		t.Fatal(err)
	}
	if err := upstream.Close(); err != nil {
		t.Fatal(err)
	}
	b.reportConnected(t)
	if err := b.matrix.ReadViaOutbox(t.Context(), chat, sink.Sentinel, "", deriveEventTime(1)); err != nil {
		t.Fatalf("Read returned %v, want the read made on this phone to succeed", err)
	}
	b.matrix.workers.running.Wait()
	if logged := b.errors.String(); logged == "" || strings.Contains(logged, sink.Sentinel) {
		t.Errorf("the failed hand-over logged %q, want a line with none of the read's text", logged)
	}
	if _, err := b.readChatRead(t, chat); err != nil {
		t.Errorf("the chat's read command is %v, want it kept for the next wake", err)
	}
}

// A read up to a row the network does not hold reads the chat on this phone and queues nothing for the network.
func TestAReadUpToARowTheNetworkDoesNotHoldQueuesNothing(t *testing.T) {
	t.Parallel()
	dmType := database.RoomTypeDM
	n := &world{info: bridgev2.ChatInfo{Type: &dmType}}
	b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), n)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.bridge.Stop)
	if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("a"))); err != nil {
		t.Fatal(err)
	}
	before, err := b.readChatRows(t.Context(), dm)
	if err != nil {
		t.Fatal(err)
	}
	if err := b.matrix.ReadViaOutbox(t.Context(), before.chat.ID, "", "", deriveEventTime(3)); err != nil {
		t.Fatal(err)
	}
	b.matrix.workers.running.Wait()
	got, err := b.readChatRows(t.Context(), dm)
	if err != nil {
		t.Fatal(err)
	}
	if got.chat.Unread != 0 || len(n.read) != 0 {
		t.Errorf("%d unread, the network told of reads %v; want the chat read here and the network told nothing",
			got.chat.Unread, n.read)
	}
}

// reportConnected has the login report itself connected, as a connection does, which lets the outbox hand the user's
// reads and sends over.
func (b *bridged) reportConnected(t *testing.T) {
	connected := status.BridgeState{StateEvent: status.StateConnected}.Fill(b.login)
	if err := b.bridge.Matrix.SendBridgeStatus(t.Context(), &connected); err != nil {
		t.Fatal(err)
	}
}

// readChatRead returns the event of the read command the outbox holds for chat, or sql.ErrNoRows.
func (b *bridged) readChatRead(t *testing.T, chat int64) (string, error) {
	var event string
	err := b.store.Read(t.Context(), func(q *coredb.Queries) (err error) {
		event, err = q.FindChatRead(t.Context(), coredb.FindChatReadParams{ChatID: chat,
			Read: corev1.CommandKind_COMMAND_KIND_READ})
		return err
	})
	return event, err
}
