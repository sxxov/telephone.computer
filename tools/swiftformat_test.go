package tools_test

import (
	"bytes"
	"errors"
	"fmt"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"telephone.computer/tools/baselines"
	"telephone.computer/tools/driver"
	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/fixture"
)

// swiftFormatFinding is a line swift format lint writes to stderr for a finding: file:line:column: severity: message.
var swiftFormatFinding = regexp.MustCompile(`^(.+):(\d+):\d+: (?:error|warning): (.*)$`)

// swift format, configured by ios/.swift-format and ios/.swift-format-ignore, reports each mark in
// testdata/swift-format and nothing else: indentation by four spaces and lines of up to 120 columns, and nothing in the
// generated folder the ignore file names. The fixture is linted in a copy with both files at its root, as
// check:swift-format lints ios/.
func TestSwiftFormatOnTheFixture(t *testing.T) {
	t.Parallel()
	if !command.IsInstalled("swift") {
		t.Fatal("swift is not on PATH; run the tests through mise")
	}
	lint := func(dir string) ([]baselines.Finding, error) {
		var stderr bytes.Buffer
		err := command.Run(t.Context(), command.Spec{Dir: dir, Stderr: &stderr}, "swift", "format", "lint", "--strict",
			"--recursive", "--parallel", dir) // as check:swift-format
		var failed *command.Error
		if err != nil && (!errors.As(err, &failed) || failed.ReadExitCode() != 1) { // 1: it found something
			return nil, fmt.Errorf("%w\n%s", err, stderr.Bytes())
		}
		var found []baselines.Finding
		for line := range strings.Lines(stderr.String()) {
			m := swiftFormatFinding.FindStringSubmatch(strings.TrimSuffix(line, "\n"))
			if m == nil {
				return nil, fmt.Errorf("swift format wrote a line that is no finding: %q", line)
			}
			file := m[1]
			if !filepath.IsAbs(file) { // it names a file inside its working folder relative to it
				file = filepath.Join(dir, file)
			}
			rel, err := filepath.Rel(dir, file)
			if err != nil {
				return nil, err
			}
			found = append(found, baselines.Finding{Pos: filepath.ToSlash(rel) + ":" + m[2], Message: m[3]})
		}
		return found, nil
	}
	configs := []string{fixture.FindOutside(t, "ios/.swift-format"), fixture.FindOutside(t, "ios/.swift-format-ignore")}
	fixture.Lint(t, filepath.Join("testdata", "swift-format"), driver.SlashMark, configs, lint)
}
