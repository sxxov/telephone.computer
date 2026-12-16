package tasks_test

import (
	"slices"
	"strings"
	"testing"

	"telephone.computer/tools/internal/mise"
)

// checkRulesComeFirst: in check's graph, every task that runs a heavy job (tools/cmd/heavy) waits, through its
// wait_for and depends and theirs, for every check task that runs none, so a commit that fails a static rule starts
// no Simulator, Gradle or go test run. mise stops scheduling at the first failure, so a waiting task never starts.
func checkRulesComeFirst(graph []string, tr tree) []problem {
	tasks := tr.tasks
	heavy := func(name string) bool { return slices.ContainsFunc(listRunWords(tr, tasks[name]), isHeavyWrapper) }
	var rules []string
	for _, name := range graph {
		if strings.HasPrefix(name, "check:") && !heavy(name) {
			rules = append(rules, name)
		}
	}
	var found []problem
	for _, name := range graph {
		if !heavy(name) {
			continue
		}
		waited := map[string]bool{}
		var follow func(string)
		follow = func(at string) {
			for _, next := range slices.Concat(tasks[at].WaitFor, tasks[at].Depends) {
				if !waited[next] {
					waited[next] = true
					follow(next)
				}
			}
		}
		follow(name)
		var missing []string
		for _, rule := range rules {
			if !waited[rule] {
				missing = append(missing, rule)
			}
		}
		if len(missing) > 0 {
			found = append(found, problem{name, "runs a heavy job without waiting for the static rules (extends = " +
				"\"after-rules\"): " + strings.Join(missing, ", ")})
		}
	}
	return found
}

func isHeavyWrapper(word string) bool { return strings.HasSuffix(word, "/tools/cmd/heavy") }

func TestTheStaticRulesComeFirst(t *testing.T) {
	tr := readRepository(t)
	graph, err := mise.ListGraph(t.Context(), tr.root, nil, "check")
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range checkRulesComeFirst(graph, tr) {
		t.Errorf("task %s %s", p.task, p.msg)
	}
}
