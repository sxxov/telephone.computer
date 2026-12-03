// Command recipes checks the recipes in .claude/skills, agents.md and the role files in .claude/agents, so none can
// go stale. Each recipe has the add-recipe format. Every path, symbol, mise task and recipe they
// name exists, or is listed among agents.md's unbuilt items (an item listed there fails once it exists); a role
// file may also name any role's unbuilt territory, listed under its "You own", and lists its tools in its frontmatter
// (only the delivery lead keeps every tool). Run from the repository root by
// `mise run check:recipes`. Exit status: 0 clean, 1 problems found, 2 the check could not run.
package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"sort"

	"telephone.computer/tools/internal/mise"
)

func main() {
	root := flag.String("root", ".", "the repository root")
	verbose := flag.Bool("verbose", false, "also print the pending names and the unbuilt territory")
	flag.Parse()
	tasks, err := mise.ListTasks(context.Background(), *root, nil)
	if err != nil {
		fmt.Fprintln(os.Stderr, "recipes:", err)
		os.Exit(2)
	}
	c, err := checkRepository(os.DirFS(*root), tasks)
	if err != nil {
		fmt.Fprintln(os.Stderr, "recipes:", err)
		os.Exit(2)
	}
	if *verbose {
		var lines []string
		for _, n := range c.pending {
			lines = append(lines, fmt.Sprintf("%s:%d: pending: %s", agentsFile, n.line, n))
		}
		for n := range c.unbuilt {
			lines = append(lines, "territory not built yet: "+n)
		}
		sort.Strings(lines)
		for _, l := range lines {
			fmt.Println(l)
		}
	}
	for _, p := range c.problems {
		fmt.Fprintln(os.Stderr, p)
	}
	fmt.Printf("recipes: %d names resolved, %d pending, %d unbuilt territory, %d problems\n",
		c.resolved, len(c.pending), len(c.unbuilt), len(c.problems))
	if len(c.problems) > 0 {
		os.Exit(1)
	}
}

const (
	agentsFile = "agents.md"
	rolesDir   = ".claude/agents"
	notBuilt   = "## Not built yet"
)

const skillsDir = ".claude/skills"
