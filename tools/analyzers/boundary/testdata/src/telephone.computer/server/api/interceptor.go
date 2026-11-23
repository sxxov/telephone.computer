package api

import (
	"encoding/json"

	"buf.build/go/protovalidate"

	gen "telephone.computer/shared/gen/api"
)

// Decode is the boundary: it may decode and validate.
func Decode(body []byte) (gen.Window, error) {
	var window gen.Window
	if err := json.Unmarshal(body, &window); err != nil {
		return window, err
	}
	return window, protovalidate.Validate(&window)
}
