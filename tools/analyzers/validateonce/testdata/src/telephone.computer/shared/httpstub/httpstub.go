package httpstub

import "encoding/json"

type exchange struct{ URL string }

// Play decodes a cassette file: the harness reads its own fixture files, which is where they enter.
func Play(cassette []byte) ([]exchange, error) {
	var exchanges []exchange
	err := json.Unmarshal(cassette, &exchanges)
	return exchanges, err
}
