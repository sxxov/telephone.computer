package findings

import (
	"flag"

	"telephone.computer/tools/internal/git"
)

// Options are the flags every baselined check takes.
type Options struct {
	DryRun, Verbose, Shrink, Yes bool
	// Diff, when set, prints how the findings changed since that commit's baseline instead of judging them.
	Diff string
}

// ParseOptions registers the baseline flags alongside the command's flags. A diff uses the shared history with
// the named branch so new commits on that branch cannot change the comparison.
func ParseOptions(root string, flags *flag.FlagSet, args []string) (Options, error) {
	var opts Options
	diff := flags.Bool("diff", false, "print how each rule moved since the merge base with -base, and judge nothing")
	base := flags.String("base", "main", "the branch -diff compares with, through its merge base")
	flags.BoolVar(&opts.DryRun, "dry-run", false, "print the rules, patterns, and baseline path without judging")
	flags.BoolVar(&opts.Verbose, "verbose", false, "also print the findings the baseline holds")
	flags.BoolVar(&opts.Shrink, "shrink", false, "lower stale baseline entries to what is found (writes only with -yes)")
	flags.BoolVar(&opts.Yes, "yes", false, "write the shrunk baseline")
	if err := flags.Parse(args); err != nil {
		return opts, err
	}
	if *diff {
		mergeBase, err := git.ResolveMergeBase(root, *base)
		if err != nil {
			return opts, err
		}
		opts.Diff = mergeBase
	}
	return opts, nil
}
