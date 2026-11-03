package ingest

import (
	"bytes"
	"encoding/json"

	"buf.build/go/protovalidate"

	gen "telephone.computer/shared/gen/api"
)

type note struct{ Text string }

func Bad(body []byte, window *gen.Window) error {
	if err := protovalidate.Validate(window); err != nil { // want `protovalidate runs once, at the boundary`
		return err
	}
	var again gen.Window
	_ = json.Unmarshal(body, &again) // want `decoding into Window outside a boundary`
	var many []*gen.Window
	_ = json.Unmarshal(body, &many)                            // want `decoding into Window outside a boundary`
	_ = json.NewDecoder(bytes.NewReader(body)).Decode(&note{}) // want `decoding into note outside a boundary`
	return nil
}

func Good(body []byte) (map[string]any, error) {
	var loose map[string]any // decoding into a type that is not ours is not a re-check of ours
	err := json.Unmarshal(body, &loose)
	return loose, err
}
