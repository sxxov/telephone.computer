// Package doorbell is the core's boundary for the OS push payload.
package doorbell

import (
	"encoding/json"
	"errors"

	"buf.build/go/protovalidate"
	"maunium.net/go/mautrix/bridgev2"

	"telephone.computer/shared/pushpayload"
	"telephone.computer/shared/sensitive"
)

// errDoorbell refuses a malformed payload without quoting it or a decoder's error.
var errDoorbell = errors.New("wake: invalid doorbell")

// Decode validates the doorbell at the OS boundary and keeps the original JSON for bridgev2.
// A refresh has no push payload.
func Decode(payload sensitive.Identifier) (string, *bridgev2.ConnectBackgroundParams, error) {
	raw := json.RawMessage(sensitive.RevealIdentifier(payload))
	if len(raw) == 0 {
		return "", nil, nil
	}
	bell, err := pushpayload.Decode(raw)
	if err != nil || protovalidate.Validate(bell) != nil {
		return "", nil, errDoorbell
	}
	return bell.GetLogin(), &bridgev2.ConnectBackgroundParams{RawData: raw}, nil
}
