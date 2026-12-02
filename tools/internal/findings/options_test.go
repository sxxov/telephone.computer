package findings_test

import (
	"flag"
	"slices"
	"testing"

	"telephone.computer/tools/internal/findings"
	"telephone.computer/tools/internal/fixture"
)

func TestSharedFlagsUseTheMergeBaseAndKeepCommandArguments(t *testing.T) {
	t.Parallel()
	repo := fixture.NewRepo(t)
	fork := repo.Commit("Fork", nil)
	repo.RunGit("switch", "-c", "candidate")
	repo.Commit("Candidate", nil)
	repo.RunGit("switch", "main")
	repo.Commit("Main moved", nil)
	repo.RunGit("switch", "candidate")

	flags := flag.NewFlagSet("audit", flag.ContinueOnError)
	folder := flags.String("findings", "", "")
	opts, err := findings.ParseOptions(repo.Dir, flags, []string{
		"-base", "main", "-dry-run", "-verbose", "-shrink", "-yes", "-diff", "-findings", "reports", "./core/...",
	})
	want := findings.Options{DryRun: true, Verbose: true, Shrink: true, Yes: true, Diff: fork}
	if err != nil || opts != want {
		t.Fatalf("ParseOptions = %+v, %v, want %+v", opts, err, want)
	}
	if *folder != "reports" || !slices.Equal(flags.Args(), []string{"./core/..."}) {
		t.Fatalf("command arguments = %q, %v, want reports and ./core/...", *folder, flags.Args())
	}
}

func TestTheBaseIsOnlyResolvedForDiff(t *testing.T) {
	t.Parallel()
	flags := flag.NewFlagSet("audit", flag.ContinueOnError)
	opts, err := findings.ParseOptions(t.TempDir(), flags, []string{"-base", "missing"})
	if err != nil || opts != (findings.Options{}) {
		t.Fatalf("ParseOptions = %+v, %v, want defaults", opts, err)
	}
}
