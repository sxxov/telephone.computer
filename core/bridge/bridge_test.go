package bridge

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/rs/zerolog"
	"go.mau.fi/util/configupgrade"
	"go.mau.fi/util/dbutil"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/bridgeconfig"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/simplevent"
	"maunium.net/go/mautrix/event"

	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/chatkey"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/logtest"
	"telephone.computer/shared/sqlitetest"
)

// coreSQLite is the template of the core.sqlite files the cases' bridges write.
var coreSQLite = sqlitetest.New(store.Open)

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

// network is the test network as bridgev2 sees it: a connector whose logins' clients answer what bridgev2 asks about
// a chat from what the case set, and send nothing to the network.
type network struct {
	info     bridgev2.ChatInfo
	features event.RoomFeatures
	// history is what a chat's first backfill fetches.
	history bridgev2.FetchMessagesResponse
}

var (
	_ bridgev2.NetworkConnector      = (*network)(nil)
	_ bridgev2.BackfillingNetworkAPI = client{}
)

func (n *network) Init(*bridgev2.Bridge)       {}
func (n *network) Start(context.Context) error { return nil }

func (n *network) GetName() bridgev2.BridgeName {
	return bridgev2.BridgeName{DisplayName: "Test", NetworkID: testNetwork, DefaultPort: 1}
}

func (n *network) GetDBMetaTypes() database.MetaTypes { return database.MetaTypes{} }

func (n *network) GetCapabilities() *bridgev2.NetworkGeneralCapabilities {
	return &bridgev2.NetworkGeneralCapabilities{}
}

func (n *network) GetConfig() (string, any, configupgrade.Upgrader) { return "", nil, nil }

func (n *network) LoadUserLogin(_ context.Context, ul *bridgev2.UserLogin) error {
	ul.Client = client{n}
	return nil
}

func (n *network) GetLoginFlows() []bridgev2.LoginFlow { return nil }

func (n *network) CreateLogin(context.Context, *bridgev2.User, string) (bridgev2.LoginProcess, error) {
	return nil, errors.ErrUnsupported
}

func (n *network) GetBridgeInfoVersion() (int, int) { return 1, 1 }

// client is a login's client of the test network.
type client struct{ n *network }

func (c client) Connect(context.Context)                                  {}
func (c client) Disconnect()                                              {}
func (c client) IsLoggedIn() bool                                         { return true }
func (c client) LogoutRemote(context.Context)                             {}
func (c client) IsThisUser(_ context.Context, user networkid.UserID) bool { return user == me.Sender }

func (c client) GetChatInfo(context.Context, *bridgev2.Portal) (*bridgev2.ChatInfo, error) {
	info := c.n.info
	return &info, nil
}

func (c client) GetUserInfo(context.Context, *bridgev2.Ghost) (*bridgev2.UserInfo, error) {
	return nil, nil
}

func (c client) GetCapabilities(context.Context, *bridgev2.Portal) *event.RoomFeatures {
	features := c.n.features
	return &features
}

func (c client) HandleMatrixMessage(context.Context, *bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse,
	error,
) {
	return nil, errors.ErrUnsupported
}

func (c client) FetchMessages(context.Context, bridgev2.FetchMessagesParams) (*bridgev2.FetchMessagesResponse, error) {
	history := c.n.history
	return &history, nil
}

// bridged is a case's bridge: bridgev2 over a database of its own, with this side writing to core.sqlite, and the
// user's login to the network, on which the case has the network send events.
type bridged struct {
	store  *store.Store
	bridge *bridgev2.Bridge
	login  *bridgev2.UserLogin
	// errors is what bridgev2 and this side logged at error level, such as a write of this side's that failed.
	errors *logtest.Writer
}

// start starts a bridge of n over upstream, bridgev2's database, with this side writing to s, and signs the user in.
// Its caller stops it.
func start(ctx context.Context, s *store.Store, upstream *sql.DB, n *network) (*bridged, error) {
	db, err := dbutil.NewWithDB(upstream, "sqlite3")
	if err != nil {
		return nil, err
	}
	logged := &logtest.Writer{}
	br := bridgev2.NewBridge("test", db, zerolog.New(logged).Level(zerolog.ErrorLevel), &bridgeconfig.BridgeConfig{
		CommandPrefix:  "!test",
		OnlyBridgeTags: []event.RoomTag{PinnedTag, ArchiveTag},
		Backfill:       bridgeconfig.BackfillConfig{Enabled: true, MaxInitialMessages: 50},
	}, New(s, logging.New(logged)), n, func(*bridgev2.Bridge) bridgev2.CommandProcessor { return nil })
	if err := br.StartConnectors(ctx); err != nil {
		return nil, err
	}
	user, err := br.GetUserByMXID(ctx, UserID)
	if err != nil {
		br.Stop()
		return nil, err
	}
	ul, err := user.NewLogin(ctx, &database.UserLogin{ID: login, RemoteName: "Me"}, nil)
	if err != nil {
		br.Stop()
		return nil, err
	}
	return &bridged{store: s, bridge: br, login: ul, errors: logged}, nil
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

// rows are a chat's rows, as the user's login sees it: the chat's, its parts, oldest first, and its reactions.
type rows struct {
	chat      coredb.Chat
	parts     []coredb.Message
	reactions []coredb.Reaction
}

// read reads the rows of a portal's chat.
func (b *bridged) read(ctx context.Context, key networkid.PortalKey) (rows, error) {
	var r rows
	err := b.store.Read(ctx, func(q *coredb.Queries) error {
		var err error
		if r.chat, err = q.Chat(ctx, chatkey.Of(testNetwork, string(login), string(key.ID))); err != nil {
			return err
		}
		if r.parts, err = q.ChatParts(ctx, r.chat.ID); err != nil {
			return err
		}
		for i := range r.parts {
			// The row's own ids and seq are the store's; a case names a part by its network ids.
			r.parts[i].Rowid, r.parts[i].ChatID, r.parts[i].Seq = 0, 0, 0
		}
		r.reactions, err = q.ChatReactions(ctx, r.chat.ID)
		for i := range r.reactions {
			r.reactions[i].ChatID = 0
		}
		return err
	})
	return r, err
}

// at is the time of a case's nth event.
func at(n int) time.Time { return time.UnixMilli(1_700_000_000_000 + int64(n)*1000) }

// in is the metadata of an event of a type in a chat, from a sender, at its nth time. It makes the chat if need be.
func in(key networkid.PortalKey, t bridgev2.RemoteEventType, sender bridgev2.EventSender, n int) simplevent.EventMeta {
	return simplevent.EventMeta{Type: t, PortalKey: key, Sender: sender, Timestamp: at(n), CreatePortal: true}
}
