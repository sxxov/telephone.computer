//go:build !recorder

package whatsapp

import "go.mau.fi/mautrix-whatsapp/pkg/connector"

// hooked reads the hook, which any file may.
func hooked() bool { return connector.NewMC != nil }

// options sets a field that shares the hook's name.
func options() connector.Options {
	var options connector.Options
	options.NewMC = nil
	return options
}
