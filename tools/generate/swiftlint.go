package main

import (
	"path/filepath"

	"telephone.computer/tools/codegen/swiftlint"
	"telephone.computer/tools/internal/files"
)

// writeSwiftLintRules writes tools/codegen/swiftlint's rules under dir where ios/.swiftlint.yml reads its child.
func writeSwiftLintRules(dir string) error {
	rules, err := swiftlint.ListRules()
	if err != nil {
		return err
	}
	config, err := swiftlint.Config(rules)
	if err != nil {
		return err
	}
	return files.Write(filepath.Join(dir, swiftlint.Path), config)
}
