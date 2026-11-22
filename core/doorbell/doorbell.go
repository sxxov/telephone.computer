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

// Decode validates the doorbell at the OS boundary and returns the login it names, with the background sync's params,
// which hold nothing of the payload: RawData is an empty object, since the doorbell carries nothing of the network's
// push (RFC §5.6). The payload stays out of it, keys the OS adds included, so no connector reads its own push there:
// mautrix-whatsapp would send a "data" key's "pn" to WhatsApp, and mautrix-meta decrypts all of it as web push. A
// refresh has no push payload.
func Decode(payload sensitive.Identifier) (string, *bridgev2.ConnectBackgroundParams, error) {
	raw := json.RawMessage(sensitive.RevealIdentifier(payload))
	if len(raw) == 0 {
		return "", nil, nil
	}
	bell, err := pushpayload.Decode(raw)
	if err != nil || protovalidate.Validate(bell) != nil {
		return "", nil, errDoorbell
	}
	return bell.GetLogin(), &bridgev2.ConnectBackgroundParams{RawData: json.RawMessage(`{}`)}, nil
}
