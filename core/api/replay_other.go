//go:build !replay

package api

import (
	"telephone.computer/core"
	"telephone.computer/core/bridge"
)

// installReplay installs nothing outside a replay build, so its core dials only WhatsApp's servers and its product
// holds no replay code; there is nothing to close.
func installReplay(*core.Core, *bridge.Network) func() { return func() {} }
