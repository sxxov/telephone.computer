package driver

import "strings"

// MakeFixtureEnv returns the environment that loads a test's fixture module on its own: no workspace, no network and
// the local toolchain, with goflags as GOFLAGS (such as -mod=mod, so a fixture needs no go.sum).
func MakeFixtureEnv(goflags ...string) []string {
	return []string{"GOWORK=off", "GOPROXY=off", "GOTOOLCHAIN=local", "GOFLAGS=" + strings.Join(goflags, " ")}
}
