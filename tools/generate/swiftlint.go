package main

import (
	"path/filepath"

	"telephone.computer/tools/codegen/swiftlint"
	"telephone.computer/tools/internal/files"
)

// writeSwiftlintRules writes tools/codegen/swiftlint's rules under dir where ios/.swiftlint.yml reads its child.
func writeSwiftlintRules(dir string) error {
	rules, err := swiftlint.ListRules()
	if err != nil {
		return err
	}
	config, err := swiftlint.BuildConfig(rules)
	if err != nil {
		return err
	}
	return files.Write(filepath.Join(dir, swiftlint.ConfigPath), config)
}
