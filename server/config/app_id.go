package config

import "regexp"

// appID is an app's id at a store, a bundle id or a package name: dot-separated words of letters, digits, dashes and
// underscores.
var appID = regexp.MustCompile(`^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)+$`)
