//go:build fake

package whatsapp

import wa "go.mau.fi/mautrix-whatsapp/pkg/connector"

// Outside the build the check loads, so the analyzer reads it as syntax.
func init() {
	wa.NewMC = nil // want `sets connector.NewMC`
}
