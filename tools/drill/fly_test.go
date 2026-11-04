package main

import (
	"slices"
	"testing"
)

// A drill volume is made as fly.toml's [mounts] makes the server's: its size in GB and its scheduled snapshots, with
// Fly's defaults for what [mounts] leaves out. A size in another unit fails before anything is made.
func TestADrillVolumeIsMadeAsTheMountSays(t *testing.T) {
	t.Parallel()
	off := false
	for _, tc := range []struct {
		name  string
		m     mount
		want  []string
		fails bool
	}{
		{
			name: "a size and snapshots off", m: mount{InitialSize: "10GB", ScheduledSnapshots: &off},
			want: []string{"--size", "10", "--scheduled-snapshots=false"},
		},
		{name: "nothing said", m: mount{}},
		{name: "a size in another unit", m: mount{InitialSize: "500mb"}, fails: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			args, err := tc.m.createArgs()
			if (err != nil) != tc.fails || !slices.Equal(args, tc.want) {
				t.Fatalf("createArgs() = %q, %v; want %q", args, err, tc.want)
			}
		})
	}
}
