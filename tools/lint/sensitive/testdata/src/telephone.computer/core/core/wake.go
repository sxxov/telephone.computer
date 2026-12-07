package core

import (
	"encoding/json"
	"log/slog"

	"telephone.computer/core/doorbell"
	"telephone.computer/shared/sensitive"
)

func Wake(d sensitive.Identifier) (json.RawMessage, error) {
	return doorbell.Decode(d)
}

func logDoorbell(d sensitive.Identifier) {
	slog.Info("wake", "doorbell", sensitive.RevealIdentifier(d)) // want `RevealIdentifier reveals an opaque push identifier: only server/push/fcm, server/push/apns and core/doorbell may`
}
