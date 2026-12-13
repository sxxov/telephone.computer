package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"telephone.computer/tools/internal/fixture"
)

func TestOutcomeNamesOnlyItsFrontierAndChecksTheCheckout(t *testing.T) {
	t.Parallel()
	repo := fixture.NewRepo(t)
	commit := repo.Commit("app", map[string]string{
		"plan/outcomes/chats.json": `{"order":1, "goal":"Open a chat", "accept":["Back returns"],
			"constraints":["Generated routes"], "roots":["V2-01","V2-02"],
			"require":{"app":"OpenChat", "build":"replay"},"reject":{"build":"release"},"tasks":["test:missing-journey"]}`,
		"app": "OpenChat", "build": "release",
	})
	root := plan(t, makeTicket("V2-01", todo, "1", "needs", "V2-03, V2-04"),
		makeTicket("V2-02", todo, "2", "needs", "V2-03, O-1"),
		makeTicket("V2-03", blocked, "3", "branch", "saved"), makeTicket("V2-04", todo, "4"),
		makeTicket("V2-05", todo, "5"),
		[]string{"id", "O-1", "kind", kindOwner, "title", "Pair phone", "status", open, "rank", "6"})
	fixture.Write(t, root, map[string]string{findHandoffPath("V2-03"): "Prior work"})
	loaded, err := Load(root)
	if err != nil {
		t.Fatal(err)
	}
	var out bytes.Buffer
	if err := loaded.reportOutcome(repo.Dir, []string{"chats"}, true, &out); err != nil {
		t.Fatal(err)
	}
	var brief outcomeBrief
	if err := json.Unmarshal(out.Bytes(), &brief); err != nil {
		t.Fatal(err)
	}
	if brief.Commit != commit || len(brief.Frontier) != 3 || brief.Frontier[0].Branch != "saved" ||
		brief.Frontier[0].Handoff == "" || brief.Frontier[1].ID != "V2-04" || brief.Frontier[2].ID != "O-1" ||
		len(brief.Missing) != 3 || !strings.Contains(brief.Missing[0], "replay") || !strings.Contains(brief.Missing[1], "release") ||
		brief.Missing[2] != "test:missing-journey" {
		t.Fatalf("wrong revision, frontier or evidence gaps: %s", out.String())
	}
}

// writeOutcome returns an outcome file's text with the fields loadOutcomes needs, ranked order and reaching roots.
func writeOutcome(order, goal string, roots ...string) string {
	return `{"order":` + order + `, "goal":"` + goal + `", "accept":["Watch it"], "roots":["` + strings.Join(roots, `","`) +
		`"], "require":{"app":"Run"}, "tasks":["check"]}`
}

func TestTheListingCountsEachOutcomeInOrderAndNamesWhatNoneClaims(t *testing.T) {
	t.Parallel()
	root := plan(t, makeTicket("V2-01", todo, "1", "needs", "V2-03"),
		makeTicket("V2-02", blocked, "2", "needs", "V2-03, V2-04"),
		makeTicket("V2-03", reviewMe, "3", "branch", "shared"),
		makeTicket("V2-04", done, "4", "needs", "V2-05"), makeTicket("V2-05", todo, "5"),
		makeTicket("V2-06", dropped, "6"), makeTicket("V2-07", done, "7"),
		[]string{"id", "O-1", "kind", kindOwner, "title", "Pair phone", "status", open, "rank", "8"})
	fixture.Write(t, root, map[string]string{
		outcomesDir + "/alpha.json": writeOutcome("2", "Later", "V2-02"),
		outcomesDir + "/zulu.json":  writeOutcome("1", "First", "V2-01", "V2-07"),
	})
	loaded, err := Load(root)
	if err != nil {
		t.Fatal(err)
	}
	var out bytes.Buffer
	if err := loaded.reportOutcome(root, nil, true, &out); err != nil {
		t.Fatal(err)
	}
	var listing outcomeListing
	if err := json.Unmarshal(out.Bytes(), &listing); err != nil {
		t.Fatal(err)
	}
	if len(listing.Outcomes) != 2 || listing.Outcomes[0].Name != "zulu" || listing.Outcomes[1].Name != "alpha" {
		t.Fatalf("outcomes out of order: %s", out.String())
	}
	first, later := listing.Outcomes[0], listing.Outcomes[1]
	if first.Open != 2 || first.Blocked != 0 || first.Ready != 0 || len(first.Parked) != 1 || first.Parked[0].Branch != "shared" ||
		later.Open != 2 || later.Blocked != 1 || later.Ready != 0 || len(later.Parked) != 0 {
		t.Fatalf("a shared ticket is not counted in both, or its branch not parked with the first: %s", out.String())
	}
	if len(listing.Unclaimed) != 2 || listing.Unclaimed[0].ID != "V2-05" || listing.Unclaimed[1].ID != "O-1" {
		t.Fatalf("unclaimed is not the open ticket behind a done one and the unneeded owner step: %s", out.String())
	}
}

func TestOutcomesMustEachTakeTheirOwnOrder(t *testing.T) {
	t.Parallel()
	root := plan(t, makeTicket("V2-01", todo, "1"))
	for name, files := range map[string]map[string]string{
		"shared":  {outcomesDir + "/a.json": writeOutcome("1", "A", "V2-01"), outcomesDir + "/b.json": writeOutcome("1", "B", "V2-01")},
		"missing": {outcomesDir + "/a.json": writeOutcome("0", "A", "V2-01")},
	} {
		tree := t.TempDir()
		fixture.Write(t, tree, files)
		loaded, err := Load(root)
		if err != nil {
			t.Fatal(err)
		}
		if err := loaded.reportOutcome(tree, nil, false, &bytes.Buffer{}); !errors.Is(err, errRefused) {
			t.Fatalf("%s order: want refusal, got %v", name, err)
		}
	}
}

func TestParkedWorkIsVisibleBeforeItsDependenciesClose(t *testing.T) {
	t.Parallel()
	loaded, err := Load(plan(t, makeTicket("V2-01", todo, "1", "needs", "V2-02", "branch", "parked"),
		makeTicket("V2-02", todo, "2")))
	if err != nil {
		t.Fatal(err)
	}
	items, err := loaded.findFrontier([]string{"V2-01"})
	if err != nil || len(items) != 2 || items[0].Branch != "parked" || items[0].Ready || !items[1].Ready {
		t.Fatalf("parked work is not ready: %+v, %v", items, err)
	}
}

func TestAnOutcomeCannotSilentlyLoseAPrerequisite(t *testing.T) {
	t.Parallel()
	loaded, err := Load(plan(t, makeTicket("V2-01", todo, "1", "needs", "V2-02"),
		makeTicket("V2-02", todo, "2", "needs", "V2-01")))
	if err != nil {
		t.Fatal(err)
	}
	for _, root := range []string{"V2-01", "V2-99"} {
		if _, err := loaded.findFrontier([]string{root}); !errors.Is(err, errRefused) {
			t.Fatalf("%s: want refusal, got %v", root, err)
		}
	}
}
