//go:build fakeconnector

package fakeconnector

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"time"

	"maunium.net/go/mautrix/bridgev2"
)

// SourcePushURL is where the fake source keeps the web push endpoint the
// device registers, as WhatsApp's server would: the local end-to-end stack's
// fake source listener (scripts/mobile-e2e-stack.ts --relay), reached from an
// emulator through `adb reverse tcp:8791 tcp:8791`. The stack then sends
// source pushes to the endpoint the way WhatsApp would (plan064 M0).
var SourcePushURL = "http://127.0.0.1:8791/registrations"

const sourcePushTimeout = 5 * time.Second

var _ bridgev2.PushableNetworkAPI = (*client)(nil)

// GetPushConfigs offers web push only, as WhatsApp does to a companion.
func (source *client) GetPushConfigs() *bridgev2.PushConfig {
	return &bridgev2.PushConfig{Web: &bridgev2.WebPushConfig{}}
}

// RegisterPushNotifications hands the endpoint to the fake source's server.
func (source *client) RegisterPushNotifications(ctx context.Context, pushType bridgev2.PushType, endpoint string) error {
	if pushType != bridgev2.PushTypeWeb {
		return errors.New("the fake source takes web push only")
	}
	body, err := json.Marshal(struct {
		AccountID string `json:"accountId"`
		Endpoint  string `json:"endpoint"`
	}{string(source.login.ID), endpoint})
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, sourcePushTimeout)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, SourcePushURL, bytes.NewReader(body))
	if err != nil {
		return err
	}
	request.Header.Set("Content-Type", "application/json")
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusNoContent {
		return fmt.Errorf("fake source refused the push registration: %d", response.StatusCode)
	}
	return nil
}
