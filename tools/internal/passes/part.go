package passes

import (
	"fmt"
	"strings"
)

// PartFlag is one -part flag of tools/cmd/reuse as written, task=arg,arg: a share of a task's run that keeps a pass
// of its own. Name is the task holding the share's sources, and Args the arguments the run adds for it. reuse reads it
// to key and run a part, and the task rules (tools/lint/tasks) to hold each part's sources to what it reads.
type PartFlag struct {
	Name string
	Args []string
}

// ParsePartFlag reads one -part flag's value, refusing one with no task or no arguments.
func ParsePartFlag(value string) (PartFlag, error) {
	name, args, ok := strings.Cut(value, "=")
	if !ok || name == "" || args == "" {
		return PartFlag{}, fmt.Errorf("-part %q: write task=arg[,arg...], the task holding the part's sources and "+
			"the arguments its run adds", value)
	}
	return PartFlag{Name: name, Args: strings.Split(args, ",")}, nil
}
