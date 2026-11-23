//go:build recorder

package meta

import wa "go.mau.fi/mautrix-whatsapp/pkg/connector"

// The tap's file name and tag, in another network's package.
func init() {
	wa.NewMC = nil // want `sets connector.NewMC, which sees every raw event`
}
