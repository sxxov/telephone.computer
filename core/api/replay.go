//go:build replay

package api

import (
	"io"

	"telephone.computer/core"
	"telephone.computer/core/bridge"
	"telephone.computer/core/networks/whatsapp"
	"telephone.computer/core/replay/account"
	"telephone.computer/shared/logging"
)

// keypadPort is the loopback port of the replay account's keypad, which the replay binds set (-X) from mise.toml's
// journey port, so Swift and Kotlin never spell it. Unset, as in a test, the keypad does not open.
var keypadPort string

// installReplay puts the replay account (core/replay/account) under c in place of WhatsApp's servers: at Start, the
// account starts the player of the case the network package embeds, and every connection network makes dials the
// player. A core without the account would dial WhatsApp, so a replay build whose account is not installed stops here.
// It returns what closes the player.
func installReplay(c *core.Core, network *bridge.Network) func() {
	// The reporter writes nowhere, as the core's log does in the apps (core's logOutput): its error is one constant
	// line with its frames, and the player closes the socket on a protocol break.
	reporter, closeReplay := account.ReportToLog(logging.New(io.Discard))
	replayer, err := account.Install(c, network, whatsapp.ReplayCase, reporter)
	if err != nil {
		panic("api: the replay account could not be installed under the core")
	}
	if keypadPort != "" {
		if _, err := replayer.ListenKeypad(keypadPort); err != nil {
			reporter.ReportError("api: %v", err)
		}
	}
	return closeReplay
}
