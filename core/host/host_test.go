package host_test

import (
	"errors"
	"testing"

	"telephone.computer/core/host"
	"telephone.computer/core/host/hosttest"
)

// Zone is the zone the host names, and UTC for a name the core's database does not know.
func TestZoneIsTheZoneTheHostNames(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		host hosttest.Host
		want string
	}{
		"a zone it names":     {host: hosttest.Host{Zone: "Asia/Kuala_Lumpur"}, want: "Asia/Kuala_Lumpur"},
		"a zone Go lacks":     {host: hosttest.Host{Zone: "Mars/Olympus_Mons"}, want: "UTC"},
		"UTC, as it names it": {host: hosttest.Host{}, want: "UTC"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			zone, err := host.Zone(t.Context(), tc.host.Client())
			if err != nil || zone.String() != tc.want {
				t.Errorf("Zone = %v, %v; want %s", zone, err, tc.want)
			}
		})
	}
}

// Zone fails when the host does not answer, and leaves the fallback to its caller.
func TestZoneFailsWhenTheHostDoesNotAnswer(t *testing.T) {
	t.Parallel()
	if zone, err := host.Zone(t.Context(), hosttest.Host{NoZone: true}.Client()); !errors.Is(err, hosttest.ErrNoZone) {
		t.Errorf("Zone = %v, %v; want hosttest.ErrNoZone", zone, err)
	}
}
