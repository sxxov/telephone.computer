package core

import (
	"encoding/json"

	"buf.build/go/protovalidate"
)

type StartRequest struct{}

func Start(req *StartRequest) error {
	_ = json.Unmarshal(nil, req)       // want `decoding into`
	return protovalidate.Validate(req) // want `protovalidate runs once, at the boundary`
}
