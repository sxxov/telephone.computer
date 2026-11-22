package bridge

import (
	"database/sql"
	"log/slog"

	"github.com/rs/zerolog"
	"go.mau.fi/util/dbutil"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/bridgeconfig"
	"maunium.net/go/mautrix/bridgev2/commands"
	"maunium.net/go/mautrix/event"
)

// InitialBackfill is how many of a chat's latest messages its first backfill brings at once. Older history comes by
// the backfill queue. The number itself is a product default the owner has yet to confirm.
const InitialBackfill = 50

// Config is the bridgev2 configuration this side needs of every bridge:
//   - the user, UserID, may send events and log in;
//   - a send's part is named by the event id this side generates for it, which its row is keyed by; and a delete of
//     a message bridgev2 never held redacts that event id, which its replies' rows name it by (OutgoingMessageReID);
//   - a person's number reaches their row only through the tel: identifiers bridgev2 keeps (PhoneNumbersInProfile);
//   - of a chat's tags, only those this side reads as pinned and archived are bridged (OnlyBridgeTags);
//   - a chat's history is backfilled, up to its first MaxInitialMessages at once;
//   - no message is a command to the bridge, so what the user writes reaches the chat as written, whatever it starts
//     with: the empty CommandPrefix, which our carried patch to bridgev2 reads as no prefix (mautrix-go's 0003).
func Config() *bridgeconfig.BridgeConfig {
	return &bridgeconfig.BridgeConfig{
		CommandPrefix:         "",
		Permissions:           bridgeconfig.PermissionConfig{string(UserID): {SendEvents: true, Login: true}},
		OutgoingMessageReID:   true,
		PhoneNumbersInProfile: true,
		OnlyBridgeTags:        []event.RoomTag{PinnedTag, ArchiveTag},
		Backfill:              bridgeconfig.BackfillConfig{Enabled: true, MaxInitialMessages: InitialBackfill},
	}
}

// Build initializes one bridge over the network's SQLite database. The bridge owns the database once built.
func Build(sqlite *sql.DB, matrix bridgev2.MatrixConnector, network bridgev2.NetworkConnector,
	config *bridgeconfig.BridgeConfig, log *slog.Logger,
) (*bridgev2.Bridge, error) {
	db, err := dbutil.NewWithDB(sqlite, "sqlite3")
	if err != nil {
		return nil, err
	}
	db.Log = dbutil.ZeroLogger(zerolog.Nop())
	db.DeadlockDetection = false
	return bridgev2.NewBridge("", db, Zerolog(log), config, matrix, network, commands.NewProcessor), nil
}

// Stop shuts down the bridge and ends the login state queues that bridgev2 keeps until the logins are deleted.
func Stop(br *bridgev2.Bridge) {
	br.Stop()
	for _, login := range br.GetAllCachedUserLogins() {
		login.BridgeState.Destroy()
	}
}
