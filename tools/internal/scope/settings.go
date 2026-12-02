package scope

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
)

// ReadSettings returns the settings of rules' rule name as a T (Rule.DecodeSettings), and panics with what is wrong
// when it cannot, or when the rule or its settings are missing: a rule that read no settings would pass everything by.
// A rule reads them as its package starts, in the initializer of a package variable, so every other variable can use
// them.
func ReadSettings[T any](rules map[string]Rule, name string) T {
	var settings T
	rule, ok := rules[name]
	err := rule.DecodeSettings(&settings)
	if !ok || rule.Settings.IsZero() {
		err = errors.New("missing")
	}
	if err != nil {
		panic(fmt.Sprintf("%s: %s's settings: %v", LintName, name, err))
	}
	return settings
}

// checkSettingsFolder reports a folder that a setting, value, names when it is not one in the tree Lint was read
// from.
func checkSettingsFolder(value, folder string) error {
	if folder == "" {
		return fmt.Errorf("%q names no package of ours", value)
	}
	info, err := os.Stat(filepath.Join(lintRoot, filepath.FromSlash(folder)))
	if err != nil || !info.IsDir() {
		return fmt.Errorf("%s names no folder in the tree", value)
	}
	return nil
}
