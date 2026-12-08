package tasks_test

import (
	"slices"
	"strings"
	"testing"

	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/mise"
)

// devKeyVariable is the variable an app's build takes the local dev server's sign-in key from, which the app hands
// the core's Start; devKeyPass is the one word a task passes it with, on a run line: devKeyFile's value, the key
// dev:server offers the dev provider with.
const (
	devKeyVariable = "TELEPHONE_DEV_SIGN_IN_KEY"
	devKeyFile     = "server/.dev/dev-sign-in-key"
	devKeyPass     = devKeyVariable + "=$(cat<" + devKeyFile + ")"
)

// checkDevKeyStaysLocal: no build but a dev:* task's holds a dev sign-in key, and that build holds the local dev
// server's alone. A build that held staging's DEV_SIGN_IN_KEY could sign in there as any dev account, wherever it
// travelled. [env] sets devKeyVariable empty, so a key in a shell's environment never reaches a build; no task's env
// table sets it, where it would outlast the one command that builds; and a run line names it only in a dev:* task, as
// devKeyPass alone, read when the command runs, since mise renders a template at load, before dev:* makes the file. It
// sets the command's environment, never an argument: tools/cmd/heavy shows a slot holder's arguments to every job
// waiting for a slot, other builders' logs among them.
// A report never quotes the value it found, which may be a key. env is [env] as mise renders it (mise.ReadEnv); vars is [vars] (mise.ReadVars), whose references a task's env and
// run lines are read with filled in (checkVarsFilledIn). A problem with [env] names no task.
func checkDevKeyStaysLocal(env, vars map[string]string, tasks map[string]mise.Task) []problem {
	var found []problem
	if key, ok := env[devKeyVariable]; !ok || key != "" {
		found = append(found, problem{"", "[env] leaves " + devKeyVariable + " unset or sets it to a key: set it " +
			"empty, so a key in a shell's environment reaches no build"})
	}
	for name, task := range tasks {
		for _, entry := range task.Env {
			if strings.HasPrefix(renderTemplate(entry, varsReference, vars), devKeyVariable+"=") {
				found = append(found, problem{name, "sets " + devKeyVariable + " in its env table: a dev:* task " +
					"passes it on a run line alone, as " + devKeyPass})
			}
		}
		for _, script := range listScripts(task) {
			cmds, _ := splitShellCommands(renderTemplate(script, varsReference, vars))
			for _, cmd := range cmds {
				words := strings.Fields(cmd)
				program := slices.IndexFunc(words, func(word string) bool { return !strings.Contains(word, "=") })
				for i, word := range words {
					switch {
					case !strings.Contains(word, devKeyVariable):
					case !strings.HasPrefix(name, "dev:"):
						found = append(found, problem{name, "passes " + devKeyVariable + " to a build: only a dev:* " +
							"task holds a dev sign-in key, the local dev server's"})
					case word != devKeyPass:
						found = append(found, problem{name, "passes " + devKeyVariable + " another way than " +
							devKeyPass + ": a dev task passes " + devKeyFile + "'s alone"})
					case program >= 0 && i > program:
						found = append(found, problem{name, "passes " + devKeyVariable + " as an argument, which " +
							"tools/cmd/heavy shows every job waiting for a slot: set it before the command"})
					}
				}
			}
		}
	}
	return found
}

// No build but a dev:* task's holds a dev sign-in key, and that one holds the local dev server's (checkDevKeyStaysLocal);
// each app takes it from its variable alone, as checkAppsTakeTheirInputs holds in
// TestEveryBuildTalksToTheServerOverTLSButTheDevTasks. It reads mise.toml's [env], [vars] and tasks through mise.
func TestOnlyADevBuildHoldsTheLocalDevKey(t *testing.T) {
	all := loadTasks(t)
	env, err := mise.ReadEnv(t.Context(), fixture.FindRepositoryRoot(t), nil)
	if err != nil {
		t.Fatal(err)
	}
	vars, err := mise.ReadVars(t.Context(), fixture.FindRepositoryRoot(t), nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range checkDevKeyStaysLocal(env, vars, all) {
		t.Errorf("mise.toml: task %q %s", p.task, p.msg)
	}
}
