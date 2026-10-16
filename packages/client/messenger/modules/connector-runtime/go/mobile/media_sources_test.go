package mobile

import (
	"testing"

	"go.mau.fi/mautrix-meta/pkg/connector"
	"go.mau.fi/mautrix-meta/pkg/igconnector"
	"maunium.net/go/mautrix/bridgev2"
)

// Open turns direct media on for a source that serves it (M3d), and leaves
// any other as it is. At the pinned connector versions all three sources the
// runtime opens serve it; an update that dropped it would put that network's
// attachments back on the reupload the local adapter refuses, with no sign
// in Open. Meta and Instagram mint handles for message attachments only:
// their avatars carry a download and no handle, so the adapter keeps each
// picture when it changes (M3f).
func TestEverySourceTheRuntimeOpensServesDirectMedia(t *testing.T) {
	sources := map[string]bridgev2.NetworkConnector{
		"whatsapp":           newNativeWhatsAppConnector(),
		"facebook_messenger": &connector.MetaConnector{},
		"instagram":          &igconnector.IGConnector{},
	}
	for network, source := range sources {
		if _, ok := source.(bridgev2.DirectMediableNetwork); !ok {
			t.Errorf("%s source does not serve direct media; Open would leave its media on the reupload path", network)
		}
	}
}
