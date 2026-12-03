// Package flyctl holds what the tools tell flyctl about the server's app (server/fly.toml): where its configuration is,
// how its image is built, and the tag each use gives that image. deploy:staging's releases and the drill's rehearsals
// tag theirs apart, so neither ever overwrites the other's. Every command here runs in the repository's root, or an
// export of it.
package flyctl

import "telephone.computer/tools/internal/git"

// Config is the server's fly.toml, from the repository's root.
const Config = "server/fly.toml"

// drillTagPrefix starts a rehearsal's tag, before its commit's label, which alone is a release's.
const drillTagPrefix = "drill-"

// BuildShow returns flyctl's command that prints the app's configuration as JSON, parsed from Config alone.
func BuildShow() []string { return []string{"config", "show", "--local", "--config", Config} }

// BuildRelease returns flyctl's command that builds commit's image on Fly's remote builder, tagged
// FormatReleaseTag, and deploys it to the app's one machine.
func BuildRelease(commit git.Commit) []string {
	return []string{"deploy", "--config", Config, "--remote-only", "--ha=false", "--image-label", FormatReleaseTag(commit)}
}

// BuildRehearsal returns flyctl's command that builds commit's image on Fly's remote builder and pushes it, tagged
// FormatDrillTag, and deploys nothing.
func BuildRehearsal(commit git.Commit) []string {
	return []string{
		"deploy", "--config", Config, "--build-only", "--push", "--remote-only", "--image-label", FormatDrillTag(commit),
	}
}

// FormatReleaseTag returns the tag of a release's image: its commit's label, which `fly releases --image` shows.
func FormatReleaseTag(commit git.Commit) string { return commit.FormatLabel() }

// FormatDrillTag returns the tag of a rehearsal's image: never a release's, though both build the same commit.
func FormatDrillTag(commit git.Commit) string { return drillTagPrefix + commit.FormatLabel() }

// FormatImage returns the reference of app's image tagged tag in Fly's registry.
func FormatImage(app, tag string) string { return "registry.fly.io/" + app + ":" + tag }
