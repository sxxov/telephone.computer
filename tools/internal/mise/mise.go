// Package mise lists a repository's tasks as mise itself reads them (mise tasks ls --json), and what a task brings in
// (mise tasks deps), so that the recipes check, the task meta-tests and the heavy runs' steps share one reader of
// mise.toml, and it is mise's.
package mise

import (
	"context"
	"encoding/json"
	"fmt"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"telephone.computer/tools/internal/command"
)

// Task is one task as mise reads it. File is set for a task that runs a file, whether mise.toml names it or it sits
// in a task folder. Env is each entry of the task's env table as KEY=value, its templates unrendered, as mise.toml
// writes them.
type Task struct {
	Name        string    `json:"name"`
	Description string    `json:"description"`
	Source      string    `json:"source"`
	Depends     []string  `json:"depends"`
	Run         []Command `json:"run"`
	File        string    `json:"file"`
	Hide        bool      `json:"hide"`
	Env         []string  `json:"env"`
	// Dir is the folder the task runs in, which its relative sources name files from.
	Dir     string   `json:"dir"`
	WaitFor []string `json:"wait_for"`
	// Sources are the globs of the files the task reads, a template among them rendered, as ResolveSources reads them.
	Sources []string `json:"sources"`
	Outputs Outputs  `json:"outputs"`
}

// Outputs are a task's outputs: the globs it lists, or Auto, the stamp mise writes after each run of a task with
// sources and no outputs, which skips the next run while no source is newer than it.
type Outputs struct {
	Globs []string
	Auto  bool
}

// UnmarshalJSON reads outputs as mise lists them: a list of globs, or {"auto": true}.
func (o *Outputs) UnmarshalJSON(data []byte) error {
	if json.Unmarshal(data, &o.Globs) == nil {
		return nil
	}
	var stamp struct {
		Auto bool `json:"auto"`
	}
	if err := json.Unmarshal(data, &stamp); err != nil {
		return fmt.Errorf("outputs that are neither globs nor a stamp: %s", data)
	}
	o.Auto = stamp.Auto
	return nil
}

// Command is one entry of a task's run: a shell script, or the other tasks it runs.
type Command struct {
	Script string
	Tasks  []string
}

// UnmarshalJSON reads a run entry as mise lists it: a string, or {"task": name} or {"tasks": [names]}.
func (c *Command) UnmarshalJSON(data []byte) error {
	if json.Unmarshal(data, &c.Script) == nil {
		return nil
	}
	var ref struct {
		Task  string   `json:"task"`
		Tasks []string `json:"tasks"`
	}
	if err := json.Unmarshal(data, &ref); err != nil {
		return fmt.Errorf("a run entry that is neither a script nor a task: %s", data)
	}
	if ref.Task != "" {
		c.Tasks = append(c.Tasks, ref.Task)
	}
	c.Tasks = append(c.Tasks, ref.Tasks...)
	return nil
}

// MakeIsolated returns the environment that makes mise in dir read dir's configuration alone and trust it, for a tree
// checked out elsewhere, such as the gate's, or a test's fixture.
func MakeIsolated(dir string) []string {
	return []string{"MISE_CEILING_PATHS=" + filepath.Dir(dir), "MISE_TRUSTED_CONFIG_PATHS=" + dir}
}

// ListTasks returns the tasks dir defines, hidden ones included, by name: those mise reads from dir's own configuration
// and task folders, never a parent directory's or the global configuration. env is added to the environment. go test
// keys a cached result on no file mise reads: a test of a repository's tasks calls fixture.FindOutside for its
// mise.toml.
func ListTasks(ctx context.Context, dir string, env []string) (map[string]Task, error) {
	out, err := command.CaptureOutput(ctx, command.Spec{Dir: dir, Env: env}, "mise", "tasks", "ls", "--json", "--hidden", "--no-global")
	if err != nil {
		return nil, fmt.Errorf("in %s: %w", dir, err)
	}
	var all []Task
	if err := json.Unmarshal(out, &all); err != nil {
		return nil, fmt.Errorf("mise tasks ls in %s: %w", dir, err)
	}
	root := ResolvePath(dir)
	tasks := make(map[string]Task, len(all))
	for _, task := range all {
		if rel, err := filepath.Rel(root, ResolvePath(task.Source)); err == nil && filepath.IsLocal(rel) {
			tasks[task.Name] = task
		}
	}
	return tasks, nil
}

// ReadTask returns the task name as mise reads it in dir (mise tasks info --json), from whichever configuration
// defines it. env is added to the environment, as for ListTasks.
func ReadTask(ctx context.Context, dir string, env []string, name string) (Task, error) {
	out, err := command.CaptureOutput(ctx, command.Spec{Dir: dir, Env: env}, "mise", "tasks", "info", "--json", name)
	if err != nil {
		return Task{}, fmt.Errorf("in %s: %w", dir, err)
	}
	var task Task
	if err := json.Unmarshal(out, &task); err != nil {
		return Task{}, fmt.Errorf("mise tasks info %s in %s: %w", name, dir, err)
	}
	return task, nil
}

// ReadEnv returns the environment dir's configuration sets, [env] among it, by name, as mise renders it (mise env
// --json): what every task's environment starts from, before the task's own env table. env is added to the environment,
// as for ListTasks. Unlike ListTasks, mise env reads parent and global configuration too, so a mise.local.toml or a
// MISE_ENV profile is part of what it returns. As for ListTasks, go test keys a cached result on no file mise reads.
func ReadEnv(ctx context.Context, dir string, env []string) (map[string]string, error) {
	return readListed(ctx, dir, env, "env")
}

// ReadSetting returns the value file, a configuration file in dir, gives key, such as env.NAME, as file alone holds it
// (mise config get -f): whatever a mise.local.toml, a MISE_ENV profile or a parent's configuration sets beside it, and
// unrendered, a string's text as written and any other value as TOML. A file or a key it lacks fails. env is added to
// the environment, as for ListTasks.
func ReadSetting(ctx context.Context, dir string, env []string, file, key string) (string, error) {
	out, err := command.CaptureOutput(ctx, command.Spec{Dir: dir, Env: env}, "mise", "config", "get", "-f", file, key)
	if err != nil {
		return "", fmt.Errorf("in %s: %w", dir, err)
	}
	return strings.TrimRight(string(out), "\n"), nil
}

// ReadVars returns the vars dir's configuration sets, [vars] among them, by name, as mise renders them (mise vars
// --json): what a task's {{vars.NAME}} stands for, a var naming an earlier one included. mise renders them before
// [env], so a var names no env entry. env is added to the environment, and mise reads what it reads for ReadEnv.
func ReadVars(ctx context.Context, dir string, env []string) (map[string]string, error) {
	return readListed(ctx, dir, env, "vars")
}

// readListed returns what mise's sub prints in dir with --json, an object of strings by name. env is added to the
// environment.
func readListed(ctx context.Context, dir string, env []string, sub string) (map[string]string, error) {
	out, err := command.CaptureOutput(ctx, command.Spec{Dir: dir, Env: env}, "mise", sub, "--json")
	if err != nil {
		return nil, fmt.Errorf("in %s: %w", dir, err)
	}
	var named map[string]string
	if err := json.Unmarshal(out, &named); err != nil {
		return nil, fmt.Errorf("mise %s in %s: %w", sub, dir, err)
	}
	return named, nil
}

// labelPattern matches a task's node in mise tasks deps --dot: `    3 [ label = "check:android"]`.
var labelPattern = regexp.MustCompile(`(?m)^\s*\d+ \[ label = "(.*)"\]$`)

// ListGraph returns the tasks in task's graph as mise tasks deps --dot draws it: task, and every task its depends
// reach, hidden ones included, with each glob expanded as mise run expands it. A task that a run entry names runs too,
// but mise draws no edge to it. env is added to the environment, as for ListTasks.
func ListGraph(ctx context.Context, dir string, env []string, task string) ([]string, error) {
	out, err := command.CaptureOutput(ctx, command.Spec{Dir: dir, Env: env}, "mise", "tasks", "deps", "--dot", task)
	if err != nil {
		return nil, fmt.Errorf("in %s: %w", dir, err)
	}
	var names []string
	for _, m := range labelPattern.FindAllSubmatch(out, -1) {
		names = append(names, string(m[1]))
	}
	if !slices.Contains(names, task) {
		return nil, fmt.Errorf("mise tasks deps --dot %s in %s draws no %s node: %s", task, dir, task, out)
	}
	return names, nil
}

// ResolvePath returns path made absolute with its symlinks resolved, as mise names a source, so two names of one file
// compare equal. A path not made yet resolves as its longest existing folder does.
func ResolvePath(path string) string {
	abs, err := filepath.Abs(path)
	if err != nil {
		return path
	}
	if real, err := filepath.EvalSymlinks(abs); err == nil {
		return real
	}
	if parent := filepath.Dir(abs); parent != abs {
		return filepath.Join(ResolvePath(parent), filepath.Base(abs))
	}
	return abs
}
