package whatsapp

import (
	"testing"

	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
)

func TestSwap(t *testing.T) {
	saved := wa.NewMC
	wa.NewMC = nil                         // want `sets connector.NewMC`
	t.Cleanup(func() { wa.NewMC = saved }) // want `sets connector.NewMC`
}
