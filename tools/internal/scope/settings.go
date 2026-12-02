package scope

import (
	"fmt"
	"os"
	"path/filepath"
)

// ReadSettings decodes the settings of rules' rule name into v (Rule.DecodeSettings), and panics with what is wrong
// when it cannot: a rule that read no settings would pass everything by.
func ReadSettings(rules map[string]Rule, name string, v any) {
	if err := rules[name].DecodeSettings(v); err != nil {
		panic(fmt.Sprintf("%s: %s's settings: %v", LintName, name, err))
	}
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
