package main

import (
	"testing"

	"telephone.computer/tools/internal/fixture"
)

func TestAContractOrMigrationNeedsIndependentReviewWithoutARiskLabel(t *testing.T) {
	t.Parallel()
	for _, file := range []string{"schema/core/v1/setup.proto", "core/store/0001_chat.sql", "server/store/tenant/0003_index.sql"} {
		if chooseReviewer(Ticket{}, []string{file}) == "" {
			t.Errorf("no review for %s", file)
		}
	}
}

// A branch that moves a file out of a custody folder changes custody as surely as one that edits it there, so the
// security engineer reviews it whatever the file's new name.
func TestAFileMovedOutOfCustodyGoesToTheSecurityReview(t *testing.T) {
	const moved = "package moved\n\nconst kept = 1\n"
	t.Parallel()
	for name, c := range map[string]struct {
		from, to string
		want     string
	}{
		"out of custody":  {"shared/sensitive/redact.go", "core/bridge/redact.go", securityReviewer},
		"into custody":    {"core/bridge/redact.go", "shared/sensitive/redact.go", securityReviewer},
		"outside custody": {"core/bridge/redact.go", "core/chats/redact.go", ""},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			r := fixture.NewRepo(t)
			r.Commit("main", map[string]string{c.from: moved})
			r.RunGit("checkout", "--quiet", "-b", "work")
			r.RunGit("rm", "--quiet", c.from)
			r.Commit("work", map[string]string{c.to: moved})
			changed, err := listChanged(r.Dir, "work")
			if err != nil {
				t.Fatal(err)
			}
			if got := chooseReviewer(Ticket{Fields: map[string]string{}}, changed); got != c.want {
				t.Errorf("a branch that moves %s to %s changes %q, reviewed by %q; want %q", c.from, c.to, changed,
					got, c.want)
			}
		})
	}
}
