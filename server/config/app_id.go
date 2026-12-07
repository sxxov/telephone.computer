package config

import (
	"errors"
	"regexp"
)

// appID is an app's id at a store, a bundle id or a package name: dot-separated words of letters, digits, dashes and
// underscores.
var appID = regexp.MustCompile(`^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)+$`)

// checkAppBundleID refuses v unless it has the form of an app's bundle id.
func checkAppBundleID(v string) error {
	if !appID.MatchString(v) {
		return errors.New("not a bundle id")
	}
	return nil
}
