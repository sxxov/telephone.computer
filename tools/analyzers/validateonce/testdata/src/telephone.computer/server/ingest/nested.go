package ingest

import (
	"encoding/json"

	gen "telephone.computer/shared/gen/api"
)

// Nested decodes into a type of ours held deeper than one container, or as a map's key.
func Nested(body []byte) {
	var grid [][]*gen.Window
	_ = json.Unmarshal(body, &grid) // want `decoding into Window outside a boundary`
	var keyed map[gen.Window]bool
	_ = json.Unmarshal(body, &keyed) // want `decoding into Window outside a boundary`
}
