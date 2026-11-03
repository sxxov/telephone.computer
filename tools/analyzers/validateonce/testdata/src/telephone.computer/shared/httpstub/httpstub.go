package httpstub

import (
	"encoding/json"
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

// Check validates a fixture's message: the harness's exemption covers JSON decoding only.
func Check(window *gen.Window) error {
	return protovalidate.Validate(window) // want `protovalidate runs once, at the boundary`
}
