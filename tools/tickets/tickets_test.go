package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"telephone.computer/tools/internal/fixture"
)

const today = "2026-11-11"

// plan writes tickets, each a list of key, value pairs with its id first, as the files of a checkout's plan, as a
// hand might, and returns the checkout's root.
func plan(t *testing.T, tickets ...[]string) string {
	t.Helper()
	return planIn(t, t.TempDir(), tickets...)
}

// planIn writes tickets as plan does, into the checkout at root, and returns root.
func planIn(t *testing.T, root string, tickets ...[]string) string {
	t.Helper()
	files := map[string]string{}
	for _, kv := range tickets {
		var b strings.Builder
		b.WriteString("---\n")
		for i := 0; i < len(kv); i += 2 {
			b.WriteString(kv[i] + ": " + kv[i+1] + "\n")
		}
		files[Dir+"/"+kv[1]+".md"] = b.String() + "---\n\n- **Goal.** A goal.\n"
	}
	fixture.Write(t, root, files)
	return root
}

// makeTicket returns a ticket's key, value pairs with its kind, a title and rank defaulted.
func makeTicket(id, status, rank string, more ...string) []string {
	return append([]string{"id", id, "title", "Do " + id, "kind", kindTicket, "sprint", id[1:2], "status", status,
		"rank", rank}, more...)
}

func listIDs(t *testing.T, root string, args ...string) []string {
	t.Helper()
	var out bytes.Buffer
	if err := run(root, append(args, "-json"), today, &out); err != nil {
		t.Fatalf("%v: %v", args, err)
	}
	var rows []map[string]string
	if err := json.Unmarshal(out.Bytes(), &rows); err != nil {
		t.Fatalf("%v printed %s: %v", args, out.String(), err)
	}
	var got []string
	for _, r := range rows {
		got = append(got, r["id"])
	}
	return got
}

// A ticket is ready when it is to do and each ticket or owner step its needs line names is closed; ready lists them
// in the plan's order, by rank.
func TestReadyListsTicketsToDoWhoseNeedsAreClosed(t *testing.T) {
	t.Parallel()
	root := plan(t,
		makeTicket("V2-01", done, "10"),
		makeTicket("V2-02", dropped, "20"),
		makeTicket("V2-03", todo, "50", "needs", "V2-01, V2-02"),
		makeTicket("V2-04", todo, "30", "needs", "V2-03"),
		makeTicket("V2-05", todo, "40", "needs", "V2-01 (sending the PR: O-2)"),
		makeTicket("V2-06", inProgress, "15"),
		makeTicket("V2-07", todo, "60"),
		[]string{"id", "O-2", "title", "Authorize the PRs", "kind", kindOwner, "status", open, "rank", "5"},
	)
	if got, want := listIDs(t, root, "ready"), []string{"V2-03", "V2-07"}; !slices.Equal(got, want) {
		t.Errorf("ready = %v, want %v", got, want)
	}
	if err := run(root, []string{"done", "O-2"}, today, &bytes.Buffer{}); err != nil {
		t.Fatal(err)
	}
	if got, want := listIDs(t, root, "ready"), []string{"V2-05", "V2-03", "V2-07"}; !slices.Equal(got, want) {
		t.Errorf("after O-2 is done, ready = %v, want %v", got, want)
	}
}

// Load refuses a plan with a file it cannot trust, naming what is wrong.
func TestLoadRefusesATicketItCannotTrust(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name   string
		ticket []string
		want   string
	}{
		{"an unknown key", makeTicket("V2-01", todo, "10", "owner", "me"), `unknown key "owner"`},
		{"a status its kind lacks", makeTicket("V2-01", open, "10"), `status "open"`},
		{"an owner status on a ticket", makeTicket("V2-01", "waiting on O-20", "10"), `status "waiting on O-20"`},
		{"an unknown risk", makeTicket("V2-01", todo, "10", "risk", "low"), `risk "low"`},
		{"a rank that is no number", makeTicket("V2-01", todo, "first"), `rank "first"`},
		{"a need with no file", makeTicket("V2-01", todo, "10", "needs", "V2-99"), "needs V2-99"},
		{"an owner step kept as a ticket", []string{"id", "O-3", "title", "x", "kind", kindTicket, "status", todo,
			"rank", "1"}, `kind "ticket"`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			_, err := Load(plan(t, tc.ticket))
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Errorf("Load = %v, want an error with %q", err, tc.want)
			}
		})
	}
}

// A ticket goes from new through a drive to done by the verbs, each of which refuses a step missing what it needs.
func TestTheVerbsTakeATicketThroughADrive(t *testing.T) {
	t.Parallel()
	root := plan(t, makeTicket("V2-09", done, "10"), makeTicket("V3-01", todo, "20"),
		[]string{"id", "O-21", "title", "Sentry", "kind", kindOwner, "status", open, "rank", "1"})
	step := func(args ...string) error { return run(root, args, today, &bytes.Buffer{}) }
	if err := step("new", "-sprint", "2", "-role", "tooling-engineer", "-needs", "V2-09", "-risk", "high",
		"Keep", "tickets", "in", "files"); err != nil {
		t.Fatal(err)
	}
	if err := step("new", "-kind", "owner", "-needed-by", "V2-10", "Add an uptime check"); err != nil {
		t.Fatal(err)
	}
	for _, refused := range [][]string{{"set", "V2-10", "id=V2-09"}, {"review-me", "V2-10"}, {"done", "V2-10"},
		{"start", "V2-99"}, {"set", "V2-10", "status=waiting"}, {"set", "V2-10", "colour=red"}, {"fly", "V2-10"}} {
		if err := step(refused...); !errors.Is(err, errRefused) {
			t.Errorf("%v = %v, want it refused", refused, err)
		}
	}
	if err := step("fly"); err == nil || !strings.Contains(err.Error(), `unknown verb "fly"`) {
		t.Errorf("fly = %v, want an unknown verb", err)
	}
	for _, ok := range [][]string{{"start", "V2-10", "-branch", "tickets-cli"}, {"review-me", "V2-10"},
		{"verdict", "V2-10", "reviews/tickets-cli.verdict"}, {"done", "V2-10", "50ed6c2d7"}} {
		if err := step(ok...); err != nil {
			t.Fatalf("%v: %v", ok, err)
		}
	}
	// Closing a closed ticket again, a day later, keeps the day it closed.
	if err := run(root, []string{"done", "V2-10", "50ed6c2d7"}, "2026-11-12", &bytes.Buffer{}); err != nil {
		t.Fatal(err)
	}
	src, err := os.ReadFile(filepath.Join(root, Dir, "V2-10.md"))
	if err != nil {
		t.Fatal(err)
	}
	want := "---\nid: V2-10\ntitle: Keep tickets in files\nkind: ticket\nsprint: 2\nrole: tooling-engineer\n" +
		"needs: V2-09\nrisk: high\nstatus: done\nrank: 30\nbranch: tickets-cli\n" +
		"verdict: reviews/tickets-cli.verdict\nopened: 2026-11-11\nclosed: 2026-11-11\ncommit: 50ed6c2d7\n---\n" +
		"\n- **Goal.** \n- **Notes.** \n- **Done when.** \n"
	if string(src) != want {
		t.Errorf("V2-10.md is\n%s\nwant\n%s", src, want)
	}
	if _, err := os.Stat(filepath.Join(root, Dir, "O-22.md")); err != nil {
		t.Errorf("the new owner step is not O-22: %v", err)
	}
}

// The drive's review queue puts high-risk tickets first, then keeps the plan's order.
func TestDriveQueuesHighRiskFirst(t *testing.T) {
	t.Parallel()
	root := plan(t,
		makeTicket("V2-01", reviewMe, "10"),
		makeTicket("V2-02", reviewMe, "20", "risk", riskHigh),
		makeTicket("V2-03", reviewMe, "5"),
		makeTicket("V2-04", inProgress, "1"),
	)
	var out bytes.Buffer
	if err := run(root, []string{"drive", "-json"}, today, &out); err != nil {
		t.Fatal(err)
	}
	var doc map[string][]map[string]string
	if err := json.Unmarshal(out.Bytes(), &doc); err != nil {
		t.Fatal(err)
	}
	var queue []string
	for _, r := range doc["Review queue"] {
		queue = append(queue, r["id"])
	}
	if want := []string{"V2-02", "V2-03", "V2-01"}; !slices.Equal(queue, want) {
		t.Errorf("review queue = %v, want %v", queue, want)
	}
}

// The drive names each queued branch's one reviewer from the files it changes since main: the security engineer for a
// custody file or a ticket whose with line asks for that review, the conformance reviewer for another high-risk
// ticket or a go.sum, and none for the rest, a with line that only consults the security engineer included.
func TestDriveNamesEachBranchsReviewer(t *testing.T) {
	t.Parallel()
	repo := fixture.NewRepo(t)
	repo.Commit("main", map[string]string{"core/bridge/intent.go": "package bridge\n"})
	for branch, file := range map[string]string{
		"custody": "server/llm/llm.go", "erasure": "core/store/erase.go", "plain": "core/bridge/intent.go",
		"bump": "core/go.sum",
	} {
		repo.RunGit("switch", "--quiet", "--create", branch, "main")
		repo.Commit(branch, map[string]string{file: "package changed\n"})
	}
	repo.RunGit("switch", "--quiet", "main")
	planIn(t, repo.Dir,
		makeTicket("V2-01", reviewMe, "10", "branch", "custody"),
		makeTicket("V2-02", reviewMe, "20", "branch", "erasure"),
		makeTicket("V2-03", reviewMe, "30", "branch", "plain", "with", "chief-architect, security-engineer (blocking)"),
		makeTicket("V2-04", reviewMe, "40", "branch", "plain", "risk", riskHigh),
		makeTicket("V2-05", reviewMe, "50", "branch", "plain"),
		makeTicket("V2-06", reviewMe, "60", "branch", "plain", "with", "security-engineer"),
		makeTicket("V2-07", reviewMe, "70", "branch", "bump"),
	)
	var out bytes.Buffer
	if err := run(repo.Dir, []string{"drive", "-json"}, today, &out); err != nil {
		t.Fatal(err)
	}
	var doc map[string][]map[string]string
	if err := json.Unmarshal(out.Bytes(), &doc); err != nil {
		t.Fatal(err)
	}
	got := map[string]string{}
	for _, r := range doc["Review queue"] {
		got[r["id"]] = r["review"]
	}
	want := map[string]string{
		"V2-01": securityReviewer, "V2-02": securityReviewer, "V2-03": securityReviewer,
		"V2-04": conformanceReviewer, "V2-05": "", "V2-06": "", "V2-07": conformanceReviewer,
	}
	if !maps.Equal(got, want) {
		t.Errorf("reviewers = %v, want %v", got, want)
	}
	out.Reset()
	if err := run(repo.Dir, []string{"drive"}, today, &out); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(out.String(), "| plain | none: a green gate |") {
		t.Errorf("the drive's table names no reviewer for V2-05:\n%s", out.String())
	}
}

// A queued branch the repository does not hold stops the drive, naming its ticket.
func TestDriveRefusesABranchItCannotDiff(t *testing.T) {
	t.Parallel()
	repo := fixture.NewRepo(t)
	repo.Commit("main", nil)
	planIn(t, repo.Dir, makeTicket("V2-01", reviewMe, "10", "branch", "gone"))
	err := run(repo.Dir, []string{"drive"}, today, io.Discard)
	if err == nil || !strings.Contains(err.Error(), "V2-01") {
		t.Errorf("drive over a missing branch = %v, want an error naming V2-01", err)
	}
}

// Progress counts each gate's tickets by status, a ticket on two gates in both, and leaves dropped tickets out of the
// total; a sprint also counts the tickets opened after its first day.
func TestProgressCountsByGateAndSprint(t *testing.T) {
	t.Parallel()
	root := plan(t,
		makeTicket("V2-01", done, "10", "gate", "G1", "opened", "2026-11-02"),
		makeTicket("V2-02", todo, "20", "gate", "G1", "opened", "2026-11-02"),
		makeTicket("V2-03", dropped, "30", "gate", "G1", "opened", "2026-11-04"),
		makeTicket("V2-04", inProgress, "40", "gate", "G2a, G3", "opened", "2026-11-05"),
	)
	var out bytes.Buffer
	if err := run(root, []string{"progress", "-json"}, today, &out); err != nil {
		t.Fatal(err)
	}
	var doc struct{ Gates, Sprints []tally }
	if err := json.Unmarshal(out.Bytes(), &doc); err != nil {
		t.Fatal(err)
	}
	wantGates := []tally{
		{Group: "G1", Total: 2, Done: 1, Todo: 1, Dropped: 1},
		{Group: "G2a", Total: 1, InProgress: 1},
		{Group: "G3", Total: 1, InProgress: 1},
	}
	if !slices.Equal(doc.Gates, wantGates) {
		t.Errorf("gates = %+v, want %+v", doc.Gates, wantGates)
	}
	if want := []tally{{Group: "Sprint 2", Total: 3, Done: 1, Todo: 1, InProgress: 1, Dropped: 1, OpenedLater: 1}}; !slices.Equal(doc.Sprints, want) {
		t.Errorf("sprints = %+v, want %+v", doc.Sprints, want)
	}
}
