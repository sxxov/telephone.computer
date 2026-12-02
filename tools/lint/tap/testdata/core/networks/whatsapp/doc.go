// Package whatsapp sets the hook nowhere but its tap's file.
package whatsapp

import wa "go.mau.fi/mautrix-whatsapp/pkg/connector"

// The right package, but a file every build holds.
var restore = func() { wa.NewMC = nil } // want `only recorder_tap.go in telephone.computer/core/networks/whatsapp`
