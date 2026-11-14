package main

import (
	"maps"
	"os"
	"path/filepath"
	"slices"

	"telephone.computer/tools/codegen/tokens"
	"telephone.computer/tools/internal/files"
)

// tokenFiles are the design tokens (RFC 6.5), each file and where its output goes. schema/design/tokens.yaml generates
// DesignSystem's Tokens.swift, and designsystem's Tokens.kt and colour resources; Android's root and package give
// Tokens.kt's folder, as buf.gen.yaml gives the core's Kotlin client an out folder and a package. The generator's
// fixture writes every kind of value as each platform draws it into its own gen/, as tools/codegen/fixture does the
// core's plugin's.
var tokenFiles = []struct {
	source string
	out    tokens.Out
}{
	{"schema/design/tokens.yaml", tokens.Out{
		Swift:   "ios/Packages/DesignSystem/Sources/DesignSystem/gen",
		Android: "android/designsystem/gen",
		Package: "computer.telephone.designsystem",
	}},
	{"tools/codegen/tokens/fixture/tokens.yaml", tokens.Out{
		Swift:   "tools/codegen/tokens/fixture/gen/ios",
		Android: "tools/codegen/tokens/fixture/gen/android",
		Package: "computer.telephone.designsystem",
	}},
}

// tokensInto writes each tokens file's output, rooted at dir.
func tokensInto(dir string) error {
	for _, file := range tokenFiles {
		src, err := os.ReadFile(file.source)
		if err != nil {
			return err
		}
		generated, err := tokens.Generate(file.source, src, file.out)
		if err != nil {
			return err
		}
		for _, path := range slices.Sorted(maps.Keys(generated)) {
			if err := files.Write(filepath.Join(dir, path), generated[path]); err != nil {
				return err
			}
		}
	}
	return nil
}
