package tools_test

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"testing"

	"telephone.computer/tools/baselines"
	"telephone.computer/tools/driver"
	"telephone.computer/tools/internal/command"
)

// ktlint with android/.editorconfig, as check:ktlint runs it, reports each line testdata/ktlint marks and nothing else:
// not a composable named like a type, and not a line within 120 columns. The fixture is linted in a copy with the
// configuration beside it, because ktlint reads the .editorconfig above each file.
func TestKtlintOnTheFixture(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	if err := os.CopyFS(dir, os.DirFS(filepath.Join("testdata", "ktlint"))); err != nil {
		t.Fatal(err)
	}
	config, err := os.ReadFile(filepath.Join("..", "android", ".editorconfig"))
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, ".editorconfig"), config, 0o600); err != nil {
		t.Fatal(err)
	}
	marks, err := driver.ReadMarks(dir, ".kt", kotlinWant)
	if err != nil {
		t.Fatal(err)
	}
	if len(marks) == 0 {
		t.Fatal("testdata/ktlint marks no finding")
	}
	// The report goes to its own file: ktlint logs to stdout too.
	report := filepath.Join(t.TempDir(), "ktlint.json")
	err = command.Run(t.Context(), command.Spec{Dir: dir}, "ktlint", "--reporter=json,output="+report, "--relative")
	if failed := (*command.Error)(nil); errors.As(err, &failed) && failed.ExitCode() == 1 {
		err = nil // ktlint exits 1 when it found a violation, as the marks expect
	}
	if err != nil {
		t.Fatalf("ktlint: %v (run the test through mise, which puts the pinned ktlint on PATH)", err)
	}
	out, err := os.ReadFile(report)
	if err != nil {
		t.Fatal(err)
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
		t.Fatalf("reading ktlint's report: %v\n%s", err, out)
	}
	var found []baselines.Finding
	for _, file := range files {
		for _, e := range file.Errors {
			found = append(found, baselines.Finding{
				Pos:     filepath.ToSlash(file.File) + ":" + strconv.Itoa(e.Line),
				Message: e.Message + " (" + e.Rule + ")",
			})
		}
	}
	for _, problem := range marks.Compare(found) {
		t.Error(problem)
	}
}
