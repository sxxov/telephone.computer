package core

import (
	"context"
	"errors"
	"os"
	"path/filepath"

	"go.mau.fi/util/exhttp"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/bridgeconfig"

	"telephone.computer/core/bridge"
	"telephone.computer/core/store"
)

// Network is the connector, bridge configuration and liveness probe supplied by a network package, how its clients
// dial (nil for bridgev2's default), and what it tells of its chats' history beyond bridgev2's (bridge.History).
type Network struct {
	Connector bridgev2.NetworkConnector
	Config    *bridgeconfig.BridgeConfig
	Probe     lifecycleProbe
	Dial      *exhttp.ClientSettings
	History   bridge.History
}

// openNetworkBridge opens the network's own database and loads its existing logins, which the lifecycle connects, and
// returns the bridge with its Matrix side.
func (c *Core) openNetworkBridge(ctx context.Context, dir string, s *store.Store) (*bridgev2.Bridge, *bridge.Connector, error) {
	networks := filepath.Join(dir, "networks")
	if err := os.MkdirAll(networks, 0700); err != nil {
		return nil, nil, err
	}
	name := c.network.Connector.GetName().NetworkID
	db, err := store.OpenNetwork(filepath.Join(networks, name+".sqlite"))
	if err != nil {
		return nil, nil, err
	}
	// The files the user sends wait here until they leave the outbox (bridge.File).
	sending := filepath.Join(dir, "sending")
	if err := os.MkdirAll(sending, 0700); err != nil {
		return nil, nil, errors.Join(err, db.Close())
	}
	matrix := bridge.New(s, sending, c.log).SetHistory(c.network.History)
	if c.network.Dial != nil {
		matrix.Dial(*c.network.Dial)
	}
	br, err := bridge.Build(db, matrix, c.network.Connector, c.network.Config, c.log)
	if err != nil {
		return nil, nil, errors.Join(err, db.Close())
	}
	ctx = br.Log.WithContext(ctx)
	if err := br.StartConnectors(ctx); err != nil {
		bridge.Stop(br)
		return nil, nil, err
	}
	if _, err := br.GetUsersToStart(ctx); err != nil {
		bridge.Stop(br)
		return nil, nil, err
	}
	// What bridgev2's Start does after it starts the logins, which the lifecycle connects instead: the backfill queue,
	// which StartLogins alone starts, until the bridge stops; then the post-start pass, on the bridge's own context,
	// since Start's ends when Start answers. Beside the queue, the Matrix side keeps the chats' history rows and
	// drives their full syncs through it, until the bridge stops.
	go br.RunBackfillQueue()
	go matrix.RunHistory(br.BackgroundCtx)
	go br.PostStart(br.BackgroundCtx)
	return br, matrix, nil
}
