package main

import "telephone.computer/tools/internal/mise"

// Part is one share of a task's run that keeps a pass of its own, as each iOS package's tests do inside one xcodebuild
// test: a task that holds the part's sources, whose files key the part with the task's own, and the arguments the run
// adds to the command when the part has no pass, such as -only-testing:MediaTests.
type Part struct {
	Task mise.Task
	Args []string
	// Unkeyed is why the part has no key, such as a task mise could not read: it runs, and records nothing.
	Unkeyed error
}
