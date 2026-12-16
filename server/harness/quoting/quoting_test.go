package quoting

import (
	"errors"
	"slices"
	"strings"
	"testing"

	"telephone.computer/shared/harness/sink"
)

// A call of the expected kind is recorded and fails quoting its binds; a call of another kind fails the test too.
func TestEachCallFailsQuotingItsBinds(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		expects Call
		bound   int
		want    string // what the test fails with, or "" when it passes
	}{
		"expected": {expects: Exec, bound: 1},
		"another":  {expects: Query, want: "a call of kind 1, want only kind 0"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			test := &sink.T{TB: t}
			db := New(test, tc.expects)
			_, err := db.ExecContext(t.Context(), "INSERT", "m1", sink.Sentinel)
			if !errors.Is(err, ErrRefused) || !strings.Contains(err.Error(), sink.Sentinel) {
				t.Errorf("the call failed with %v; want ErrRefused, quoting its binds", err)
			}
			if got := db.ListBound(); len(got) != tc.bound ||
				tc.bound == 1 && !slices.Equal(got[0], []any{"m1", sink.Sentinel}) {
				t.Errorf("recorded %d calls; want %d, of the binds", len(got), tc.bound)
			}
			got := test.End()
			if tc.want == "" && len(got) != 0 || tc.want != "" && (len(got) != 1 || !strings.Contains(got[0], tc.want)) {
				t.Errorf("failed with %q; want %q", got, tc.want)
			}
		})
	}
}
