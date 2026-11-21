package doorbell

import (
	"encoding/json"
	"errors"
	"log/slog"

	"telephone.computer/shared/sensitive"
)

func Decode(d sensitive.Identifier) (json.RawMessage, error) {
	raw := json.RawMessage(sensitive.RevealIdentifier(d))
	_ = errors.New(string(raw)) // want `goes where it may leave: only its consumer`
	if !json.Valid(raw) {
		return nil, errors.New("invalid doorbell")
	}
	return raw, nil
}

func logDoorbell(d sensitive.Identifier) {
	slog.Info("wake", "doorbell", sensitive.RevealIdentifier(d)) // want `goes where it may leave: only its consumer`
}
