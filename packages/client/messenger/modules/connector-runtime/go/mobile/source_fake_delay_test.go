//go:build fakeconnector

package mobile

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

// The end-to-end build's pairing delay (FAKE_SOURCE_PAIRING_DELAY, linked into
// fakePairingDelay by build-mobile.sh): the fake phone holds the link that long.

func TestFakeConnectorHoldsTheLinkForTheBuildsPairingDelay(t *testing.T) {
	saved := fakePairingDelay
	t.Cleanup(func() { fakePairingDelay = saved })
	fakePairingDelay = "2m"
	path := filepath.Join(t.TempDir(), "whatsapp.db")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	_, fake := openFakeRuntime(t, path)
	if fake.PairingDelay != 2*time.Minute {
		t.Fatalf("pairing delay = %v, want 2m", fake.PairingDelay)
	}
}

func TestFakeConnectorPairingDelayDefaultsWithoutAUsableSetting(t *testing.T) {
	for _, setting := range []string{"", "soon", "0s", "-5s"} {
		if got := pairingDelayOf(setting); got != defaultPairingDelay {
			t.Errorf("pairingDelayOf(%q) = %v, want %v", setting, got, defaultPairingDelay)
		}
	}
	if got := pairingDelayOf("90s"); got != 90*time.Second {
		t.Errorf("pairingDelayOf(90s) = %v, want 90s", got)
	}
}
