package rules

import "flag"

// Options are the flags every check takes.
type Options struct {
	DryRun, Verbose bool
}

// Register adds the options' flags to flags, beside the command's own.
func (o *Options) Register(flags *flag.FlagSet) {
	flags.BoolVar(&o.DryRun, "dry-run", false, "print the rules, patterns and builds, and judge nothing")
	flags.BoolVar(&o.Verbose, "verbose", false, "print the rules, patterns and builds before judging them")
}
