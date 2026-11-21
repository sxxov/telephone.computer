package bridge

import (
	"database/sql"
	"log/slog"

	"github.com/rs/zerolog"
	"go.mau.fi/util/dbutil"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/bridgeconfig"
	"maunium.net/go/mautrix/bridgev2/commands"
)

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
