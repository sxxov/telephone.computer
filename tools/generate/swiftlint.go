package main

import (
	"path/filepath"

	"telephone.computer/tools/codegen/swiftlint"
	"telephone.computer/tools/internal/files"
)

// swiftLintInto writes SwiftLint's custom rules (tools/codegen/swiftlint) where ios/.swiftlint.yml reads them, rooted
// at dir.
func swiftLintInto(dir string) error {
	config, err := swiftlint.Config(swiftlint.Rules)
	if err != nil {
		return err
	}
	return files.Write(filepath.Join(dir, swiftlint.Path), config)
}
