// Package mise reads the tasks in mise.toml, for the recipes check and the task meta-tests: enough of TOML to see
// each task and what it runs. Every task is its own [tasks.<name>] table (a meta-test holds that), and a field the
// readers need sits on one line.
package mise

import (
	"regexp"
	"strings"
)

// Task is one task: the line of its [tasks.<name>] header, and its fields by key as raw TOML values, so that
// run = "go test" gives Fields["run"] == `"go test"`.
type Task struct {
	Line   int
	Fields map[string]string
}

// File is a mise.toml's tasks by name, and the lines of any bare [tasks] table, whose tasks these readers do not see.
type File struct {
	Tasks       map[string]Task
	TasksTables []int
}

var (
	header     = regexp.MustCompile(`^\[tasks\.(?:"([^"]+)"|([A-Za-z0-9_-]+))\]\s*(?:#.*)?$`)
	tasksTable = regexp.MustCompile(`^\[tasks\]\s*(?:#.*)?$`)
	field      = regexp.MustCompile(`^([A-Za-z0-9_-]+)\s*=\s*(.+)$`)
)

// Parse reads the tasks in a mise.toml's text.
func Parse(src []byte) File {
	file := File{Tasks: map[string]Task{}}
	var current map[string]string
	for i, raw := range strings.Split(string(src), "\n") {
		line := strings.TrimSpace(raw)
		if strings.HasPrefix(line, "[") {
			current = nil
			if m := header.FindStringSubmatch(line); m != nil {
				current = map[string]string{}
				file.Tasks[m[1]+m[2]] = Task{Line: i + 1, Fields: current}
			} else if tasksTable.MatchString(line) {
				file.TasksTables = append(file.TasksTables, i+1)
			}
			continue
		}
		if m := field.FindStringSubmatch(line); m != nil && current != nil {
			current[m[1]] = m[2]
		}
	}
	return file
}
