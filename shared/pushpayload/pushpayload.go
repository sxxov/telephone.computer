// Package pushpayload owns the doorbell push payload's shape: an unpadded base64url protobuf under one JSON key.
package pushpayload

import (
	"encoding/base64"
	"encoding/json"
	"errors"

	"google.golang.org/protobuf/proto"

	apiv1 "telephone.computer/shared/gen/api/v1"
)

// Key names the doorbell in the FCM data and APNs payload, as apiv1.Doorbell's comment fixes it.
const Key = "doorbell"

// Encode writes bell as the string value of Key.
func Encode(bell *apiv1.Doorbell) (string, error) {
	wire, err := proto.MarshalOptions{Deterministic: true}.Marshal(bell)
	if err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(wire), nil
}

// Decode reads the doorbell from the OS's JSON payload. The caller validates the message at its boundary.
func Decode(raw []byte) (*apiv1.Doorbell, error) {
	var payload map[string]json.RawMessage
	if err := json.Unmarshal(raw, &payload); err != nil {
		return nil, err
	}
	var encoded *string
	if err := json.Unmarshal(payload[Key], &encoded); err != nil {
		return nil, err
	}
	if encoded == nil {
		return nil, errors.New("doorbell is null")
	}
	wire, err := base64.RawURLEncoding.DecodeString(*encoded)
	if err != nil {
		return nil, err
	}
	bell := new(apiv1.Doorbell)
	if err := proto.Unmarshal(wire, bell); err != nil {
		return nil, err
	}
	return bell, nil
}
