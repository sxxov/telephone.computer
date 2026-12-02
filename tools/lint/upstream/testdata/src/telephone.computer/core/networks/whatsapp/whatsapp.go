package whatsapp

import "go.mau.fi/whatsmeow" // core/networks may import protocol clients

func Connected(cli *whatsmeow.Client) bool { return cli.IsConnected() }

func StillBad(cli *whatsmeow.Client) {
	_ = cli.DangerousInternals() // want `DangerousInternals is upstream's escape hatch`
}

func StillBadType() *whatsmeow.DangerousInternalClient { return nil } // want `DangerousInternalClient is upstream's escape hatch`
