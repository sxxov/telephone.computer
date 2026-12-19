package whatsapp

import . "go.mau.fi/mautrix-whatsapp/pkg/connector"

func swap(mc func() MC) {
	NewMC = mc // want `sets connector.NewMC`
}

// shadow has a local of the hook's name, which is not the hook.
func shadow() int {
	NewMC := 1
	NewMC++
	return NewMC
}
