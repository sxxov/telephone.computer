//go:build recorder

package whatsapp

import wa "go.mau.fi/mautrix-whatsapp/pkg/connector"

// The one place for the hook: the WhatsApp network package's tap, built only under the recorder tag.
func init() {
	wa.NewMC = newRecorderMC
}

func newRecorderMC() wa.MC { return nil }
