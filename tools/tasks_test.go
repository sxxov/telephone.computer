package tools_test

import (
	"bufio"
	"os"
	"regexp"
	"strings"
	"testing"
)

var (
	section = regexp.MustCompile(`^\[tasks\.(?:"([^"]+)"|([\w:-]+))\]$`)
	field   = regexp.MustCompile(`^(run|depends) = (.+)$`)
)

// tasks reads mise.toml's tasks as name -> field -> raw value, enough to see what each task runs.
func tasks(t *testing.T) map[string]map[string]string {
	t.Helper()
	file, err := os.Open("../mise.toml")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = file.Close() })
	all := map[string]map[string]string{}
	var current map[string]string
	scanner := bufio.NewScanner(file)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if m := section.FindStringSubmatch(line); m != nil {
			current = map[string]string{}
			all[m[1]+m[2]] = current
			continue
		}
		if strings.HasPrefix(line, "[") {
			current = nil
		}
		if m := field.FindStringSubmatch(line); m != nil && current != nil {
			current[m[1]] = m[2]
		}
	}
	if err := scanner.Err(); err != nil {
		t.Fatal(err)
	}
	return all
}

// Every tool that guards a merge is switched on: mise run check runs every check:* task, each task below runs its
// tool, and the gate, the nightly and the audit are tasks.
func TestEveryCheckIsSwitchedOn(t *testing.T) {
	all := tasks(t)
	if got := all["check"]["depends"]; got != `["check:*"]` {
		t.Errorf("check depends on %s; want every check:* task", got)
	}
	for name, run := range map[string]string{
		"check:fmt":          `"go run ./tools/cmd/work golangci-lint fmt --diff {modules}"`,
		"check:lint":         `"go run ./tools/cmd/work golangci-lint run {patterns}"`,
		"check:vet":          `"go vet work"`,
		"check:test":         `"go test work"`,
		"check:analyzers":    `"go run ./tools/cmd/analyze"`,
		"check:analyzers-v1": `"go run ./tools/cmd/analyze -v1"`,
		"check:audit":        `"go run ./tools/cmd/audit"`,
		"check:links":        `"go run ./tools/links"`,
		"check:tidy":         `"go run ./tools/tidy -check"`,
		"tidy":               `"go run ./tools/tidy"`,
		"audit":              `"go run ./tools/cmd/audit"`,
		"gate":               `"go run ./tools/gate"`,
		"nightly":            `"go run ./tools/nightly"`,
	} {
		if got := all[name]["run"]; got != run {
			t.Errorf("task %s runs %s; want %s", name, got, run)
		}
	}
}

// No task repeats go.work's module list: the Go checks read go.work (tools/workspace). A task about one module, such
// as the server's licences, may name it.
func TestNoTaskListsTheModules(t *testing.T) {
	module := regexp.MustCompile(`^(\./)?(core|server|shared|tools)(/\.\.\.)?$`)
	for name, fields := range tasks(t) {
		named := 0
		for _, word := range strings.Fields(strings.Trim(fields["run"], `"`)) {
			if module.MatchString(word) {
				named++
			}
		}
		if named > 1 {
			t.Errorf("task %s lists the modules itself: %s", name, fields["run"])
		}
	}
}
