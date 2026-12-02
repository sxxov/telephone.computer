package host_test

import (
	"errors"
	"testing"

	"telephone.computer/core/harness/app"
	"telephone.computer/core/host"
)

// ReadZone returns the zone the host names, and UTC for a name the core's database does not know.
func TestZoneIsTheZoneTheHostNames(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		host app.Host
		want string
	}{
		"a zone it names":     {host: app.Host{Zone: "Asia/Kuala_Lumpur"}, want: "Asia/Kuala_Lumpur"},
		"a zone Go lacks":     {host: app.Host{Zone: "Mars/Olympus_Mons"}, want: "UTC"},
		"UTC, as it names it": {host: app.Host{}, want: "UTC"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			zone, err := host.ReadZone(t.Context(), tc.host.Serve())
			if err != nil || zone.String() != tc.want {
				t.Errorf("Zone = %v, %v; want %s", zone, err, tc.want)
			}
		})
	}
}

// ReadZone fails when the host does not answer, and leaves the fallback to its caller.
func TestZoneFailsWhenTheHostDoesNotAnswer(t *testing.T) {
	t.Parallel()
	if zone, err := host.ReadZone(t.Context(), app.Host{NoZone: true}.Serve()); !errors.Is(err, app.ErrNoZone) {
		t.Errorf("Zone = %v, %v; want app.ErrNoZone", zone, err)
	}
}
