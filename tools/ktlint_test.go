package tools_test

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"testing"

	"telephone.computer/tools/baselines"
	"telephone.computer/tools/driver"
	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/fixture"
)

// ktlint with android/.editorconfig, as check:ktlint runs it, reports each line testdata/ktlint marks and nothing else:
// not a composable named like a type, and not a line within 120 columns. The fixture is linted in a copy with the
// configuration beside it, because ktlint reads the .editorconfig above each file.
func TestKtlintOnTheFixture(t *testing.T) {
	t.Parallel()
	if !command.IsInstalled("ktlint") {
		t.Fatal("ktlint is not on PATH; run the tests through mise")
	}
	lint := func(dir string) ([]baselines.Finding, error) {
		// The report goes to its own file: ktlint logs to stdout too.
		report := filepath.Join(t.TempDir(), "ktlint.json")
		err := command.Run(t.Context(), command.Spec{Dir: dir}, "ktlint", "--reporter=json,output="+report, "--relative")
		var failed *command.Error
		if err != nil && (!errors.As(err, &failed) || failed.ReadExitCode() != 1) { // 1: it found a violation
			return nil, err
		}
		out, err := os.ReadFile(report)
		if err != nil {
			return nil, err
		}
		var files []struct {
			File   string `json:"file"`
			Errors []struct {
				Line    int    `json:"line"`
				Message string `json:"message"`
				Rule    string `json:"rule"`
			} `json:"errors"`
		}
		if err := json.Unmarshal(out, &files); err != nil {
			return nil, fmt.Errorf("read ktlint's report: %w\n%s", err, out)
		}
		var found []baselines.Finding
		for _, file := range files {
			for _, e := range file.Errors {
				pos := filepath.ToSlash(file.File) + ":" + strconv.Itoa(e.Line)
				found = append(found, baselines.Finding{Pos: pos, Message: e.Message + " (" + e.Rule + ")"})
			}
		}
		return found, nil
	}
	config := fixture.FindOutside(t, "android/.editorconfig")
	fixture.Lint(t, filepath.Join("testdata", "ktlint"), driver.SlashMark, []string{config}, lint)
}
