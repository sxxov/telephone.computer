package ingest

import (
	"net/http"

	"telephone.computer/shared/direct"
)

// Clients makes http.Clients every way there is without a Transport, each of which sends through net/http's default
// transport and so through any proxy HTTP_PROXY names.
func Clients(req *http.Request, c *http.Client) {
	_, _ = (&http.Client{}).Do(req)                    // want `an http.Client without a Transport sends through net/http's default one, which takes its proxy from the environment`
	_ = http.Client{CheckRedirect: nil}                // want `an http.Client without a Transport`
	_ = &http.Client{Transport: nil}                   // want `an http.Client without a Transport`
	_ = []http.Client{{}}                              // want `an http.Client without a Transport`
	_ = new(http.Client)                               // want `an http.Client without a Transport`
	var zero http.Client                               // want `an http.Client without a Transport`
	c.Transport = nil                                  // want `an http.Client without a Transport`
	_, _ = http.DefaultClient.Do(req)                  // want `net/http.DefaultClient reads the environment`
	_ = &http.Client{Transport: direct.NewTransport()} // a client with its own transport takes no proxy
	var given *http.Client                             // nor does a pointer to a client made elsewhere
	_, _ = zero, given
}
