package instrument

import "testing"

const (
	id     = "computer.telephone.benchmark"
	listed = "instrumentation:computer.telephone.benchmark/androidx.test.runner.AndroidJUnitRunner " +
		"(target=computer.telephone.benchmark)\n"
)

// The instrumentation am instrument runs is the one the device lists for the package, alone.
func TestTheRunnerIsThePackagesAlone(t *testing.T) {
	t.Parallel()
	if got, why := FindRunner(listed, id); got != id+"/androidx.test.runner.AndroidJUnitRunner" || why != "" {
		t.Errorf("FindRunner = %q, %q", got, why)
	}
	for _, listed := range []string{"", "instrumentation:computer.telephone.benchmarks/x.Runner (target=a)\n",
		listed + "instrumentation:computer.telephone.benchmark/other.Runner (target=b)\n"} {
		if got, why := FindRunner(listed, id); why == "" {
			t.Errorf("FindRunner(%q) = %q; want a refusal", listed, got)
		}
	}
}
