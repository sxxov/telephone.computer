//go:build !recorder

package mobile

import (
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
)

// Builds without the recorder tag, every release build among them, have no
// recorder: these do nothing, and neither the tap nor the replay package is
// compiled in. build-mobile.sh checks every bound binary for the replay
// package after each bind.

func (source *nativeWhatsAppConnector) armRecorder(string) error { return nil }

func (source *nativeWhatsAppConnector) closeRecorder() error { return nil }

func (source *nativeWhatsAppConnector) recordSend(types.JID, *waE2E.Message, whatsmeow.SendResponse, error) {
}
