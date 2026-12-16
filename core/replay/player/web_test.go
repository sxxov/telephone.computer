package player

import (
	"errors"
	"net/http"
	"testing"
	"testing/synctest"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/socket"
	"go.mau.fi/whatsmeow/store"

	"telephone.computer/shared/harness/sink"
)

// A client compiled from the player's settings fetches the web client's version from the player, as mautrix-whatsapp
// does at its first connect, and gets the version this whatsmeow speaks; offline, the fetch fails. A transport
// configured with the settings dials nowhere. The player reports nothing in any case.
func TestTheSettingsReachThePlayersWebClientPage(t *testing.T) {
	t.Parallel()
	for name, test := range map[string]struct {
		offline bool
		visits  int
	}{
		"online, the page names whatsmeow's version": {visits: 1},
		"offline, the page is unreachable":           {offline: true},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				checked := &sink.T{TB: t}
				server, err := New(Reporter{ReportError: checked.Errorf, RegisterCleanup: checked.Cleanup}, t.TempDir())
				if err != nil {
					t.Fatal(err)
				}
				server.SetOffline(test.offline)
				version, err := whatsmeow.GetLatestVersion(t.Context(), server.MakeWebSettings().Compile())
				switch {
				case test.offline && err == nil:
					t.Errorf("fetched %v from a player that is offline", version)
				case !test.offline && (err != nil || *version != store.GetWAVersion()):
					t.Errorf("fetched %v, %v; want %v", version, err, store.GetWAVersion())
				}
				if visits := server.CountWebVisits(); visits != test.visits {
					t.Errorf("the player served its page %d times; want %d", visits, test.visits)
				}
				configured := &http.Client{Transport: server.MakeWebSettings().Configure(&http.Transport{})}
				if _, err := configured.Get(socket.Origin); !errors.Is(err, errNoDial) {
					t.Errorf("a transport configured with the settings fetched %s: %v", socket.Origin, err)
				}
				if reported := checked.End(); len(reported) > 0 {
					t.Errorf("the player reported %q", reported)
				}
			})
		})
	}
}
