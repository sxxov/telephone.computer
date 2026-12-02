// Command links fails when a relative Markdown link in a tracked .md file points at nothing. It stats each target and
// reads no file but the Markdown it checks; anchors are not checked, since a heading is prose.
//
//	links [-dry-run] [-verbose] [-yes]
package main

import (
	"flag"
	"fmt"
	"os"
)

func main() {
	dryRun := flag.Bool("dry-run", false, "list the files that would be checked, and check nothing")
	verbose := flag.Bool("verbose", false, "print every link checked")
	flag.Bool("yes", false, "accepted for the tools' common contract; this command never prompts")
	flag.Parse()
	files, err := listMarkdown(".")
	if err != nil {
		fmt.Fprintln(os.Stderr, "links:", err)
		os.Exit(2)
	}
	if *dryRun {
		for _, file := range files {
			fmt.Println(file)
		}
		return
	}
	os.Exit(run(".", files, *verbose, os.Stdout, os.Stderr))
}
