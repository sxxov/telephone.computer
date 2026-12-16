// Package binds holds the arch test of what the apps' bound core holds (proposal 0045): the bind's package,
// core/api, loaded for each app's target, iOS and Android on arm64, with the tags the binds set and neither the
// recorder's nor the replay's, depends on no package of core/replay or core/harness and embeds no testdata file, so
// no release build holds the player, a recording or a test's helper; and the same package in the replay build depends
// on the player and embeds its case, so the test cannot pass by loading nothing.
package binds
