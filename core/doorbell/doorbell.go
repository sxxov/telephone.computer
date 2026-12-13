// Package doorbell is the core's boundary for the OS push payload.
package doorbell

import (
	"encoding/json"
	"errors"

	"buf.build/go/protovalidate"
	"maunium.net/go/mautrix/bridgev2"

	"telephone.computer/shared/chime"
	"telephone.computer/shared/sensitive"
)

// errInvalidDoorbell quotes neither the payload nor a decoder's error.
var errInvalidDoorbell = errors.New("wake: invalid doorbell")

// Decode validates the doorbell at the OS boundary and returns the account it names, "" for our server's own changes;
// its challenge, set on the challenge doorbell alone, whose echo proves the app's token; and the background sync's
// params, which hold nothing of the payload: RawData is an empty object, since the doorbell carries nothing of the
// network's push (RFC §5.6). The payload stays out of it, keys the OS adds included, so no connector reads its own push
// there: mautrix-whatsapp would send a "data" key's "pn" to WhatsApp, and mautrix-meta decrypts all of it as web push.
// A refresh has no push payload, and nil params.
func Decode(payload sensitive.Identifier) (account string, challenge sensitive.Secret,
	params *bridgev2.ConnectBackgroundParams, err error,
) {
	raw := json.RawMessage(sensitive.RevealIdentifier(payload))
	if len(raw) == 0 {
		return "", sensitive.Secret{}, nil, nil
	}
	bell, err := chime.Decode(raw)
	if err != nil || protovalidate.Validate(bell) != nil {
		return "", sensitive.Secret{}, nil, errInvalidDoorbell
	}
	return bell.GetLogin(), sensitive.NewSecret(bell.GetChallenge()),
		&bridgev2.ConnectBackgroundParams{RawData: json.RawMessage(`{}`)}, nil
}
