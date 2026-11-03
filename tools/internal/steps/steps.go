// Package steps runs a heavy run's steps (the gate's, the nightly's) one after another in one tree, and reports each.
package steps

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"os/exec"
	"strings"
	"time"

	"telephone.computer/tools/internal/git"
	"telephone.computer/tools/internal/mise"
)

// Step is one thing a run does: a command, an in-process check, or a mise task that runs once its owner adds it.
type Step struct {
	Name string
	// Args is the command, run in the tree.
	Args []string
	// Task is a mise task to run instead. A task the tree does not define yet is skipped, and said so: its owner adds
	// it when the tier it runs is built. A tree whose tasks mise cannot list fails the step.
	Task string
	// Check runs in process instead, given the tree.
	Check func(tree string) error
}

// Result is how a step went.
type Result struct {
	Step    Step
	Err     error
	Skipped bool
	Took    time.Duration
}

// Run runs every step in order in tree, with env added to the environment, even after one fails, so a red run says
// everything that is wrong at once. A failed step's output goes to log; with verbose every step's does.
func Run(tree string, env []string, steps []Step, log io.Writer, verbose bool) []Result {
	results := make([]Result, 0, len(steps))
	for _, step := range steps {
		start := time.Now()
		var output bytes.Buffer
		result := Result{Step: step}
		switch {
		case step.Check != nil:
			result.Err = step.Check(tree)
		case step.Task != "":
			var tasks map[string]mise.Task
			if tasks, result.Err = mise.Tasks(context.Background(), tree, env); result.Err != nil {
				break
			}
			if _, ok := tasks[step.Task]; !ok {
				result.Skipped = true
				break
			}
			result.Err = command(tree, env, []string{"mise", "run", step.Task}, &output)
		default:
			result.Err = command(tree, env, step.Args, &output)
		}
		result.Took = time.Since(start).Round(100 * time.Millisecond)
		report(log, result, output.Bytes(), verbose)
		results = append(results, result)
	}
	return results
}

// Passed reports whether every step that ran passed.
func Passed(results []Result) bool {
	for _, result := range results {
		if result.Err != nil {
			return false
		}
	}
	return true
}

// Describe lists what steps would run, for -dry-run.
func Describe(steps []Step) string {
	var b strings.Builder
	for _, step := range steps {
		switch {
		case step.Check != nil:
			fmt.Fprintf(&b, "%s: in process\n", step.Name)
		case step.Task != "":
			fmt.Fprintf(&b, "%s: mise run %s, once the task exists\n", step.Name, step.Task)
		default:
			fmt.Fprintf(&b, "%s: %s\n", step.Name, strings.Join(step.Args, " "))
		}
	}
	return b.String()
}

// command runs args in tree. The tree is a repository of its own, so the git variables of whoever started the run do
// not reach it.
func command(tree string, env, args []string, output io.Writer) error {
	cmd := exec.Command(args[0], args[1:]...)
	cmd.Dir = tree
	cmd.Env = append(git.Environ(), env...)
	cmd.Stdout, cmd.Stderr = output, output
	return cmd.Run()
}

func report(log io.Writer, result Result, output []byte, verbose bool) {
	switch {
	case result.Skipped:
		_, _ = fmt.Fprintf(log, "  skipped  %s: no task %s yet\n", result.Step.Name, result.Step.Task)
	case result.Err != nil:
		_, _ = fmt.Fprintf(log, "  FAILED   %s (%s): %v\n", result.Step.Name, result.Took, result.Err)
	default:
		_, _ = fmt.Fprintf(log, "  ok       %s (%s)\n", result.Step.Name, result.Took)
	}
	if len(output) > 0 && (verbose || result.Err != nil) {
		_, _ = log.Write(output)
	}
}
