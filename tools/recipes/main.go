// Command recipes checks the recipes in .claude/skills and agents.md, so neither can go stale. Each recipe has the
// add-recipe format and at most 60 lines. Every path, symbol, mise task and recipe either file names exists, or is
// listed under agents.md's "Not built yet", and an item listed there fails once it exists. Run from the repository
// root by `mise run check:recipes`. Exit status: 0 clean, 1 problems found, 2 the check could not run.
package main

import (
	"flag"
	"fmt"
	"os"
	"sort"
)

func main() {
	root := flag.String("root", ".", "the repository root")
	verbose := flag.Bool("verbose", false, "also print the pending names")
	flag.Parse()
	c, err := check(os.DirFS(*root))
	if err != nil {
		fmt.Fprintln(os.Stderr, "recipes:", err)
		os.Exit(2)
	}
	if *verbose {
		var lines []string
		for _, n := range c.pending {
			lines = append(lines, fmt.Sprintf("%s:%d: pending: %s", agentsFile, n.line, n))
		}
		sort.Strings(lines)
		for _, l := range lines {
			fmt.Println(l)
		}
	}
	for _, p := range c.problems {
		fmt.Fprintln(os.Stderr, p)
	}
	fmt.Printf("recipes: %d names resolved, %d pending, %d problems\n", c.resolved, len(c.pending), len(c.problems))
	if len(c.problems) > 0 {
		os.Exit(1)
	}
}
