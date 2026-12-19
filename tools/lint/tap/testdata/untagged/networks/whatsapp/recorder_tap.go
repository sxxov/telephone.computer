package whatsapp

import wa "go.mau.fi/mautrix-whatsapp/pkg/connector"

// The tap's file, but built into every build.
func init() {
	wa.NewMC = nil // want `does not need the recorder tag: release builds would hold the tap`
}
