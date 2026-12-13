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
		"plan/outcomes/messenger.json": `{"goal":"Open a chat", "accept":["Back returns"],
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
	if err := loaded.reportOutcome(repo.Dir, []string{"messenger"}, true, &out); err != nil {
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
