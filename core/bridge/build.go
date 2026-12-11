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

// BuildConfig is the bridgev2 configuration this side needs of every bridge:
//   - no message is a command to the bridge, so what the user writes reaches the chat as written, whatever it starts
//     with (the empty CommandPrefix is no prefix under our carried patch to bridgev2, mautrix-go's 0003);
//   - every event id is stable and names its row: a part bridgev2 saves takes the id this side mints for it, and a send
//     from this device goes under the id its network named it by at the tap, so bridgev2 answers a repeat with the
//     part already sent;
//   - a person's number reaches their row only through the tel: identifiers bridgev2 keeps;
//   - unlinking takes an account's chats with it; bad credentials leave its chats available for relinking.
func BuildConfig() *bridgeconfig.BridgeConfig {
	deleteEvery := bridgeconfig.CleanupOnLogout{Private: bridgeconfig.CleanupActionDelete,
		Relayed: bridgeconfig.CleanupActionDelete, SharedNoUsers: bridgeconfig.CleanupActionDelete,
		SharedHasUsers: bridgeconfig.CleanupActionDelete}
	keepEvery := bridgeconfig.CleanupOnLogout{Private: bridgeconfig.CleanupActionNothing,
		Relayed: bridgeconfig.CleanupActionNothing, SharedNoUsers: bridgeconfig.CleanupActionNothing,
		SharedHasUsers: bridgeconfig.CleanupActionNothing}
	return &bridgeconfig.BridgeConfig{
		CommandPrefix:             "",
		Permissions:               bridgeconfig.PermissionConfig{string(UserID): {SendEvents: true, Login: true}},
		OutgoingMessageReID:       true,
		DeduplicateMatrixMessages: true,
		PhoneNumbersInProfile:     true,
		OnlyBridgeTags:            []event.RoomTag{PinnedTag, ArchiveTag},
		Backfill:                  bridgeconfig.BackfillConfig{Enabled: true, MaxInitialMessages: InitialBackfill},
		// bridgev2 refuses to turn split portals off once a bridge's database has run with them.
		SplitPortals:    true,
		CleanupOnLogout: bridgeconfig.CleanupOnLogouts{Enabled: true, Manual: deleteEvery, BadCredentials: keepEvery},
	}
}

// Build initializes one bridge over the network's SQLite database. The bridge owns the database once built.
func Build(sqlite *sql.DB, matrix bridgev2.MatrixConnector, network bridgev2.TransactionIDGeneratingNetwork,
	config *bridgeconfig.BridgeConfig, log *slog.Logger,
) (*bridgev2.Bridge, error) {
	db, err := dbutil.NewWithDB(sqlite, "sqlite3")
	if err != nil {
		return nil, err
	}
	db.Log = dbutil.ZeroLogger(zerolog.Nop())
	db.DeadlockDetection = false
	if c, ok := matrix.(*Connector); ok {
		c.networkDB = sqlite
	}
	return bridgev2.NewBridge("", db, WrapLog(log), config, matrix, network, commands.NewProcessor), nil
}
