package httpstub

import (
	"encoding/json"
	"net/http"
	"os"

	"buf.build/go/protovalidate"

	gen "telephone.computer/shared/gen/api"
)

type exchange struct{ URL string }

// Play decodes a cassette file: the harness reads its own fixture files, which is where they enter.
func Play(cassette []byte) ([]exchange, error) {
	var exchanges []exchange
	err := json.Unmarshal(cassette, &exchanges)
	return exchanges, err
}

// Scratch makes a folder in TMPDIR's: the harness keeps files that outlive one test, so it may read TMPDIR.
func Scratch() (string, error) { return os.MkdirTemp("", "httpstub") }

// Live records over the default transport, which only shared/direct may name, not a package beside it.
func Live() http.RoundTripper {
	return http.DefaultTransport // want `net/http.DefaultTransport reads the environment`
}

// Check validates a fixture's message: the harness's exemption covers JSON decoding only.
func Check(window *gen.Window) error {
	return protovalidate.Validate(window) // want `protovalidate runs once, at the boundary`
}
