package fcm

import (
	"bytes"
	"encoding/json"
	"log/slog"
	"net/http"

	"telephone.computer/shared/sensitive"
)

func request(doorbell sensitive.Identifier) (*http.Request, error) {
	body, err := encodeMessage(doorbell)
	if err != nil {
		return nil, err
	}
	return http.NewRequest(http.MethodPost, "https://example.test", bytes.NewReader(body))
}

func encodeMessage(doorbell sensitive.Identifier) ([]byte, error) {
	return json.Marshal(map[string]string{"doorbell": sensitive.RevealIdentifier(doorbell)})
}

func logDoorbell(doorbell sensitive.Identifier) {
	slog.Info("push", "doorbell", sensitive.RevealIdentifier(doorbell)) // want `a revealed secret goes where it may leave: only its consumer`
}
