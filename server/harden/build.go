package harden

import (
	"errors"
	"runtime/debug"
	"slices"
)

// CheckBuildTrimmed fails unless the running binary was built with -trimpath, as server/Dockerfile and mise's GOFLAGS
// build it: the build is a boundary of the server's, as the machine is (RFC §8.3), and the only code that reads its
// build information is this. Only a build with -trimpath prints each frame's file as its import path; one without it,
// as `go run` builds it outside mise, prints where the machine that built it keeps each file, under a user's home,
// which every panic's and crash's report would carry to Sentry. server/sentry's New calls it when reports are on.
func CheckBuildTrimmed() error { return checkTrimmed(debug.ReadBuildInfo()) }

// checkTrimmed checks Trimmed over the build information debug.ReadBuildInfo gives, info and ok. Its refusal quotes
// nothing.
func checkTrimmed(info *debug.BuildInfo, ok bool) error {
	if ok && slices.Contains(info.Settings, debug.BuildSetting{Key: "-trimpath", Value: "true"}) {
		return nil
	}
	return errors.New("error reports need a binary built with -trimpath, or they would name where the machine that " +
		"built it keeps each file")
}
