package tools_test

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"gopkg.in/yaml.v3"

	"telephone.computer/tools/baselines"
	"telephone.computer/tools/codegen/swiftlint"
	"telephone.computer/tools/codegen/tokens"
	"telephone.computer/tools/driver"
	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/fixture"
)

// swiftLintConfig is the iOS app's SwiftLint configuration, which a fixture is linted beside, by its path from the
// repository's root (fixture.FindOutside). Its custom rules are in its child configuration, swiftlint.ConfigPath, which
// `mise run gen` writes and runSwiftLint copies beside it.
const swiftLintConfig = "ios/.swiftlint.yml"

// The SwiftLint configuration, ios/.swiftlint.yml, reports each literal and system style in testdata/swiftlint's
// feature module, each animation outside DesignSystem's Motion folder, the benchmark's too, and each name and comment
// proposal 0029 refuses, at its want mark, and nothing else: not DesignSystem's own values and styles, not its Motion
// folder's animation, not the timeline benchmark's control list's, not a comment or a string, not what a feature may
// write, not a name an exemption keeps or a comment that says why. The fixture is linted in a copy
// with the configuration beside it, as check:swiftlint lints ios/, because SwiftLint lints only the configuration's own
// included folders.
func TestSwiftLintRulesOnTheFixture(t *testing.T) {
	t.Parallel()
	config := fixture.FindOutside(t, swiftLintConfig)
	fixture.Lint(t, filepath.Join("testdata", "swiftlint"), driver.SlashMark, []string{config}, runSwiftLint(t))
}

// Every system colour and text style a design token may name on iOS (tools/codegen/tokens) is one the configuration
// bans in a feature module, so a feature cannot name what DesignSystem's tokens give it.
func TestSwiftLintBansWhatTheTokensName(t *testing.T) {
	t.Parallel()
	var b strings.Builder
	b.WriteString("import SwiftUI\nimport UIKit\n\n// Each name a token may take, at its mark.\n")
	b.WriteString("func paint(_ label: UILabel, _ text: Text) {\n")
	for _, name := range tokens.ListIOSSystemColourValues() {
		fmt.Fprintf(&b, "    label.textColor = .%s // want \"semantic system colour\"\n", name)
	}
	for _, style := range tokens.ListIOSTextStyleValues() {
		fmt.Fprintf(&b, "    _ = text.font(.%s) // want \"system text style\"\n", style)
	}
	b.WriteString("}\n")
	dir := t.TempDir()
	fixture.Write(t, dir, map[string]string{"Packages/Features/Chats/Names.swift": b.String()})
	fixture.Lint(t, dir, driver.SlashMark, []string{fixture.FindOutside(t, swiftLintConfig)}, runSwiftLint(t))
}

// The configuration writes no custom rule of its own and reads the generated ones as its child, so every custom rule
// is built from tools/codegen/swiftlint's fragments, each written once.
func TestSwiftLintTakesItsCustomRulesFromTheGenerator(t *testing.T) {
	t.Parallel()
	config, err := os.ReadFile(fixture.FindOutside(t, swiftLintConfig))
	if err != nil {
		t.Fatal(err)
	}
	for _, problem := range listOwnRules(t, config) {
		t.Errorf("%s: %s", swiftLintConfig, problem)
	}
	bad := "custom_rules:\n  mine:\n    regex: print\nchild_config: rules.yml\n"
	if got := listOwnRules(t, []byte(bad)); len(got) != 2 {
		t.Errorf("a configuration with rules of its own and another child has problems %q, want two", got)
	}
}

// listOwnRules lists how a SwiftLint configuration strays from taking its custom rules from swiftlint.ConfigPath alone.
func listOwnRules(t *testing.T, config []byte) []string {
	t.Helper()
	var doc struct {
		Custom map[string]any `yaml:"custom_rules"`
		Child  string         `yaml:"child_config"`
	}
	if err := yaml.Unmarshal(config, &doc); err != nil {
		t.Fatal(err)
	}
	child, err := filepath.Rel(filepath.Dir(swiftLintConfig), swiftlint.ConfigPath)
	if err != nil {
		t.Fatal(err)
	}
	var problems []string
	if doc.Custom != nil {
		problems = append(problems, "custom_rules belong in tools/codegen/swiftlint, which `mise run gen` writes")
	}
	if doc.Child != filepath.ToSlash(child) {
		problems = append(problems, fmt.Sprintf("child_config is %q, want the generated rules, %s", doc.Child, child))
	}
	return problems
}

// runSwiftLint lints a folder as check:swiftlint does, with the generated custom rules where the configuration reads
// them, and returns its findings, each file relative to the folder.
func runSwiftLint(t *testing.T) func(dir string) ([]baselines.Finding, error) {
	t.Helper()
	if !command.IsInstalled("swiftlint") {
		t.Fatal("swiftlint is not on PATH; run the tests through mise")
	}
	rules, err := os.ReadFile(fixture.FindOutside(t, swiftlint.ConfigPath))
	if err != nil {
		t.Fatal(err)
	}
	child, err := filepath.Rel(filepath.Dir(swiftLintConfig), swiftlint.ConfigPath)
	if err != nil {
		t.Fatal(err)
	}
	return func(dir string) ([]baselines.Finding, error) {
		fixture.Write(t, dir, map[string]string{filepath.ToSlash(child): string(rules)})
		out, err := command.CaptureOutput(t.Context(), command.Spec{Dir: dir}, "swiftlint", "lint", "--strict", "--quiet",
			"--no-cache", "--reporter", "json", "--config", filepath.Join(dir, ".swiftlint.yml")) // as check:swiftlint
		var failed *command.Error
		if err != nil && (!errors.As(err, &failed) || failed.ReadExitCode() != 2) { // 2: it found a serious violation
			return nil, err
		}
		var violations []struct {
			File   string `json:"file"`
			Line   int    `json:"line"`
			Reason string `json:"reason"`
			Rule   string `json:"rule_id"`
		}
		if err := json.Unmarshal(out, &violations); err != nil {
			return nil, fmt.Errorf("read swiftlint's report: %w\n%s", err, out)
		}
		found := make([]baselines.Finding, 0, len(violations))
		for _, v := range violations {
			rel, err := filepath.Rel(dir, v.File) // SwiftLint names a file by its real path
			if err != nil {
				return nil, err
			}
			pos := filepath.ToSlash(rel) + ":" + strconv.Itoa(v.Line)
			found = append(found, baselines.Finding{Pos: pos, Message: v.Reason + " (" + v.Rule + ")"})
		}
		return found, nil
	}
}
