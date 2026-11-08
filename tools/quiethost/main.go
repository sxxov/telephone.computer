// Command quiethost fails, in one line, while the host's one-minute load average is over -max (4 by default). A jank
// harness timed on a busy host times the host's other work, not the app: an emulator's compositor and the app's threads
// wait for a core. test:android-jank runs it beside its builds, so it reads the load before their own work adds to it.
//
//	quiethost [-max 4] [-dry-run] [-yes]
package main

import (
	"flag"
	"fmt"
	"os"
)

func main() {
	limit := flag.Float64("max", 4, "the highest one-minute load average a measurement starts under")
	dryRun := flag.Bool("dry-run", false, "print the load and the limit, and refuse nothing")
	flag.Bool("yes", false, "accepted for the tools' common contract; this command never prompts")
	flag.Parse()
	load, err := loadAverage()
	if err != nil {
		fmt.Fprintln(os.Stderr, "quiethost:", err)
		os.Exit(2)
	}
	if *dryRun {
		fmt.Printf("quiethost: the host's load is %.2f; the limit is %.2f\n", load, *limit)
		return
	}
	if why := refusal(load, *limit); why != "" {
		fmt.Fprintln(os.Stderr, why)
		os.Exit(1)
	}
}
