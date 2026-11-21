package core

import (
	"context"
	"database/sql"
	"errors"
	"net/url"
	"os"
	"path/filepath"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/bridgeconfig"

	"telephone.computer/core/bridge"
	"telephone.computer/core/store"
)

// Network is the connector, bridge configuration and liveness probe supplied by a network package.
type Network struct {
	Connector bridgev2.NetworkConnector
	Config    *bridgeconfig.BridgeConfig
	Probe     probe
}

// openBridge opens the network's own database and loads its existing logins. The lifecycle connects them.
func (c *Core) openBridge(ctx context.Context, dir string, s *store.Store) (*bridgev2.Bridge, error) {
	networks := filepath.Join(dir, "networks")
	if err := os.MkdirAll(networks, 0700); err != nil {
		return nil, err
	}
	name := c.network.Connector.GetName().NetworkID
	uri := url.URL{Scheme: "file", Path: filepath.Join(networks, name+".sqlite"),
		RawQuery: "_journal_mode=WAL&_foreign_keys=on&_txlock=immediate&_busy_timeout=5000"}
	db, err := sql.Open("sqlite3", uri.String())
	if err != nil {
		return nil, err
	}
	br, err := bridge.Build(db, bridge.New(s, c.log), c.network.Connector, c.network.Config, c.log)
	if err != nil {
		return nil, errors.Join(err, db.Close())
	}
	ctx = br.Log.WithContext(ctx)
	if err := br.StartConnectors(ctx); err != nil {
		bridge.Stop(br)
		return nil, err
	}
	if _, err := br.GetUsersToStart(ctx); err != nil {
		bridge.Stop(br)
		return nil, err
	}
	return br, nil
}
