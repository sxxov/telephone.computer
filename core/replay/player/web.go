package player

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"

	"go.mau.fi/util/exhttp"
	"go.mau.fi/whatsmeow/store"
)

// MakeWebSettings are the HTTP client settings a bridge's Matrix side gives bridgev2 (bridgev2's
// MatrixConnectorWithHTTPSettings), from which a network's connector builds its clients: whatsmeow's, for its socket
// and its media, and its own, for the web client's version. A client compiled from them reaches the player alone,
// whatever the host, as Linked's and Unlinked's do; a transport configured with them dials nowhere. Their timeouts are
// bridgev2's defaults.
func (s *Server) MakeWebSettings() exhttp.ClientSettings {
	settings := exhttp.SensibleClientSettings.WithDial(func(context.Context, string, string) (net.Conn, error) {
		return nil, errNoDial
	})
	settings.TransportOverride = func(exhttp.ClientSettings) http.RoundTripper { return s.client.Transport }
	return settings
}

// errNoDial is the dial of a transport configured with Settings, which has no network but the player's.
var errNoDial = errors.New("player: the settings' clients reach the player only through their compiled transport")

// serveWeb serves the page of web.whatsapp.com that names the web client's version, which mautrix-whatsapp fetches at
// its first connect (whatsmeow.GetLatestVersion) and then logs in with. The player names the version this whatsmeow
// speaks, so a fetch leaves the client as it was. Offline, the page is unreachable too.
func (s *Server) serveWeb(writer http.ResponseWriter) {
	s.mu.Lock()
	offline := s.offline
	if !offline {
		s.visits++
	}
	s.mu.Unlock()
	if offline {
		http.Error(writer, "offline", http.StatusServiceUnavailable)
		return
	}
	if _, err := fmt.Fprintf(writer, `<script>{"client_revision":%d,}</script>`, store.GetWAVersion()[2]); err != nil {
		s.reporter.ReportError("player: %v", err)
	}
}

// CountWebVisits is how many times a client fetched the web client's page from the player.
func (s *Server) CountWebVisits() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.visits
}
