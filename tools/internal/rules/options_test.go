package rules_test

import (
	"flag"
	"slices"
	"testing"

	"telephone.computer/tools/internal/rules"
)

func TestOptionsKeepCommandArguments(t *testing.T) {
	t.Parallel()
	flags := flag.NewFlagSet("audit", flag.ContinueOnError)
	folder := flags.String("findings", "", "")
	var opts rules.Options
	opts.Register(flags)
	if err := flags.Parse([]string{"-dry-run", "-verbose", "-findings", "reports", "./core/..."}); err != nil {
		t.Fatal(err)
	}
	if want := (rules.Options{DryRun: true, Verbose: true}); opts != want {
		t.Fatalf("options = %+v, want %+v", opts, want)
	}
	if *folder != "reports" || !slices.Equal(flags.Args(), []string{"./core/..."}) {
		t.Fatalf("command arguments = %q, %v, want reports and ./core/...", *folder, flags.Args())
	}
}
