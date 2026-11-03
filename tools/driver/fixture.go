package driver

import "strings"

// FixtureEnv is the environment that loads a test's fixture module on its own: no workspace, no network and the local
// toolchain, with goflags as GOFLAGS (such as -mod=mod, so a fixture needs no go.sum).
func FixtureEnv(goflags ...string) []string {
	return []string{"GOWORK=off", "GOPROXY=off", "GOTOOLCHAIN=local", "GOFLAGS=" + strings.Join(goflags, " ")}
}
