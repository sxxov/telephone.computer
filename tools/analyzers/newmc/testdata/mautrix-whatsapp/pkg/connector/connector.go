// Package connector stands in for mautrix-whatsapp's connector: only its hook matters here.
package connector

// MC receives each whatsmeow event before the connector does.
type MC interface{ OnEvent(event any) }

// NewMC makes a client's MC; nil means none.
var NewMC func() MC

// Options has a field of the hook's name, which is not the hook.
type Options struct{ NewMC func() MC }
