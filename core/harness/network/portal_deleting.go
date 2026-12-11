package network

import (
	"context"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/event"
)

// PortalDeletingClient deletes a send's portal and returns a cancellation.
type PortalDeletingClient struct{ Taker }

func (*PortalDeletingClient) GetCapabilities(context.Context, *bridgev2.Portal) *event.RoomFeatures {
	return &event.RoomFeatures{File: event.FileFeatureMap{event.MsgFile: {
		MimeTypes: map[string]event.CapabilitySupportLevel{"application/octet-stream": event.CapLevelFullySupported},
	}}}
}

func (*PortalDeletingClient) HandleMatrixMessage(ctx context.Context, msg *bridgev2.MatrixMessage) (
	*bridgev2.MatrixMessageResponse, error,
) {
	// bridgev2 suppresses the status after the portal is removed. Keep the app's row to observe the dispatch result.
	if err := msg.Portal.Delete(ctx); err != nil {
		return nil, err
	}
	return nil, context.Canceled
}
