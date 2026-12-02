module example.com/server

go 1.27.0

require (
	example.com/helper v0.0.0
	go.mau.fi/libsignal v0.0.0
	maunium.net/go/mautrix v0.0.0
)

replace (
	example.com/helper => ../fakes/helper
	go.mau.fi/libsignal => ../fakes/libsignal
	maunium.net/go/mautrix => ../fakes/mautrix
)
