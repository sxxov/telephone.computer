package direct

import "net/http"

// NewTransport clones the default transport with no proxy: the one package that may name it.
func NewTransport() *http.Transport {
	t := http.DefaultTransport.(*http.Transport).Clone()
	t.Proxy = nil
	return t
}

// Client is the default client, which reads the environment here as anywhere: only the transport is direct's.
var Client = http.DefaultClient // want `net/http.DefaultClient reads the environment`
