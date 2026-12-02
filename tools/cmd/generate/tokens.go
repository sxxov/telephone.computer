package main

import (
	"errors"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"google.golang.org/protobuf/reflect/protodesc"
	"google.golang.org/protobuf/reflect/protoreflect"
	"gopkg.in/yaml.v3"

	"telephone.computer/tools/internal/files"
	"telephone.computer/tools/internal/protoset"
	"telephone.computer/tools/internal/tokens"
)

// tokenFiles are the design tokens (RFC 6.5), each file and where its output goes. schema/design/tokens.yaml generates
// DesignSystem's Tokens.swift, and designsystem's Tokens.kt and colour resources; Android's root and package give
// Tokens.kt's folder, as buf.gen.yaml gives the core's Kotlin client an out folder and a package. The generator's
// fixture writes every kind of value as each platform draws it into its own gen/, as tools/cmd/codegen/fixture does the
// core's plugin's.
var tokenFiles = []struct {
	source string
	out    tokens.Out
}{
	{appTokens, tokens.Out{
		Swift:   "ios/Packages/DesignSystem/Sources/DesignSystem/gen",
		Android: "android/designsystem/gen",
		Package: "computer.telephone.design.system",
	}},
	{"tools/internal/tokens/fixture/tokens.yaml", tokens.Out{
		Swift:   "tools/internal/tokens/fixture/gen/ios",
		Android: "tools/internal/tokens/fixture/gen/android",
		Package: "computer.telephone.design.system",
	}},
}

// appTokens is the apps' tokens file, whose Space colours are spaceColor's cases.
const appTokens = "schema/design/tokens.yaml"

// spaceColor is the schema's enum of a Space's colours: each case but the unset one, which means blue, names an
// appTokens color.content.space token by its lowercase suffix.
const spaceColor protoreflect.FullName = "api.v1.SpaceColor"

// generateTokens writes each tokens file's output, rooted at dir, once the apps' Space colours are spaceColor's cases.
func generateTokens(dir string) error {
	for _, file := range tokenFiles {
		src, err := os.ReadFile(file.source)
		if err != nil {
			return err
		}
		if file.source == appTokens {
			if err := checkSpaceColours(src); err != nil {
				return err
			}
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

// checkSpaceColours fails naming each colour that only one of spaceColor, as buf builds it, and src's
// color.content.space has.
func checkSpaceColours(src []byte) error {
	set, err := protoset.Build(".")
	if err != nil {
		return err
	}
	schema, err := protodesc.NewFiles(set)
	if err != nil {
		return err
	}
	found, err := schema.FindDescriptorByName(spaceColor)
	if err != nil {
		return err
	}
	enum, ok := found.(protoreflect.EnumDescriptor)
	if !ok {
		return fmt.Errorf("%s is not an enum", spaceColor)
	}
	cases := map[string]bool{}
	const prefix = "SPACE_COLOR_"
	for i := 1; i < enum.Values().Len(); i++ {
		cases[strings.ToLower(strings.TrimPrefix(string(enum.Values().Get(i).Name()), prefix))] = true
	}
	var doc struct {
		Color struct {
			Content struct {
				Space yaml.Node
			}
		}
	}
	if err := yaml.Unmarshal(src, &doc); err != nil {
		return err
	}
	space := doc.Color.Content.Space
	var errs []error
	drawn := map[string]bool{}
	for i := 0; i+1 < len(space.Content); i += 2 {
		key := space.Content[i]
		drawn[key.Value] = true
		if !cases[key.Value] {
			errs = append(errs, fmt.Errorf("%s:%d: color.content.space.%s: %q is not a %s",
				appTokens, key.Line, key.Value, key.Value, enum.Name()))
		}
	}
	for _, name := range slices.Sorted(maps.Keys(cases)) {
		if !drawn[name] {
			errs = append(errs, fmt.Errorf("%s: color.content.space: %s %q has no token", appTokens, enum.Name(), name))
		}
	}
	return errors.Join(errs...)
}
