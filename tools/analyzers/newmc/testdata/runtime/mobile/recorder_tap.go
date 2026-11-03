//go:build recorder

package mobile

import wa "go.mau.fi/mautrix-whatsapp/pkg/connector"

// The one place that may set the hook: the tap's file, built only under the recorder tag.
func init() {
	wa.NewMC = newRecorderMC
}

func newRecorderMC() wa.MC { return nil }
