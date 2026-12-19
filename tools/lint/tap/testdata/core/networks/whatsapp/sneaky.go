package whatsapp

import wa "go.mau.fi/mautrix-whatsapp/pkg/connector"

func init() {
	wa.NewMC = nil // want `sets connector.NewMC, which sees every raw event: only recorder_tap.go`
}

var hook = &wa.NewMC // want `sets connector.NewMC`
