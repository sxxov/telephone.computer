package harden

import (
	"runtime/debug"
	"strings"
	"testing"
)

// A binary reports to Sentry only if it was built with -trimpath, which prints each frame's file as its import path.
// One built without it, as `go run` builds it from a shell or an IDE without mise's GOFLAGS, prints where the machine
// that built it keeps each file, under a user's home, and every panic's and crash's event would carry that.
func TestReportsNeedABuildWithTrimpath(t *testing.T) {
	t.Parallel()
	fts5 := debug.BuildSetting{Key: "-tags", Value: "sqlite_fts5"}
	built := func(settings ...debug.BuildSetting) *debug.BuildInfo { return &debug.BuildInfo{Settings: settings} }
	for name, tc := range map[string]struct {
		info     *debug.BuildInfo // what debug.ReadBuildInfo gives, or nil when it gives nothing
		reported bool
	}{
		"a build with -trimpath": {
			info: built(fts5, debug.BuildSetting{Key: "-trimpath", Value: "true"}), reported: true,
		},
		"a build without it":                 {info: built(fts5)},
		"a build that turned it off":         {info: built(debug.BuildSetting{Key: "-trimpath", Value: "false"})},
		"a binary with no build information": {},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			err := checkTrimmed(tc.info, tc.info != nil)
			if tc.reported && err != nil || !tc.reported && (err == nil || !strings.Contains(err.Error(), "-trimpath")) {
				t.Errorf("trimmed = %v, want it to refuse unless the build had -trimpath", err)
			}
		})
	}
}
