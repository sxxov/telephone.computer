package bridge

import (
	"context"

	"go.mau.fi/util/dbutil"
	"go.mau.fi/whatsmeow" // want `go.mau.fi/whatsmeow is a protocol client: only core/networks, core/replay and a network's fake import it`

	"maunium.net/go/mautrix/bridgev2"
)

func Bad(ctx context.Context, br *bridgev2.Bridge, cli *whatsmeow.Client) {
	_, _ = br.DB.Exec(ctx, "DELETE FROM portal")   // want `Exec runs SQL on an upstream database`
	_ = br.DB.QueryRow(ctx, "SELECT 1 FROM ghost") // want `QueryRow runs SQL on an upstream database`
	_ = br.DB.RawDB                                // want `RawDB hands out a raw upstream database handle`
	br.DangerousSetDB(nil)                         // want `DangerousSetDB is upstream's escape hatch`
	_ = cli.IsConnected()
}

func Good(ctx context.Context, br *bridgev2.Bridge) error {
	if err := br.DB.Message.GetPartByMXID("$event"); err != nil { // upstream's typed queries are its API
		return err
	}
	db, err := dbutil.NewWithDialect("file:whatsapp.sqlite", "sqlite3")
	if err != nil {
		return err
	}
	_ = db.Owner
	if err := db.Upgrade(ctx); err != nil {
		return err
	}
	return db.Close()
}
