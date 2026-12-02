module example.com/server

go 1.27.0

// It requires the GPL-3.0 module without linking it: only what the build links counts.
require (
	go.mau.fi/libsignal v0.0.0
	maunium.net/go/mautrix v0.0.0
)

replace (
	go.mau.fi/libsignal => ../fakes/libsignal
	maunium.net/go/mautrix => ../fakes/mautrix
)
