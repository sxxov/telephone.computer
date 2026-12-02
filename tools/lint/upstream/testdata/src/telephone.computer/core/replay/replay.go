package replay

import "go.mau.fi/whatsmeow" // core/replay records the protocol clients' own events

func Connected(cli *whatsmeow.Client) bool { return cli.IsConnected() }

func StillBad(cli *whatsmeow.Client) {
	_ = cli.DangerousInternals() // want `DangerousInternals is upstream's escape hatch`
}
