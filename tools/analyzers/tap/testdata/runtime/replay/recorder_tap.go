//go:build recorder

package replay

import wa "go.mau.fi/mautrix-whatsapp/pkg/connector"

// The tap's file name and tag, in the wrong package.
func init() {
	wa.NewMC = nil // want `only recorder_tap.go in telephone.computer/core/networks/whatsapp or telephone.computer/connector-runtime/mobile may`
}
