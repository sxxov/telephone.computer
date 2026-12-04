package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"telephone.computer/tools/internal/fixture"
)

// makeFeature is a feature file at status, owned by core-engineer, with the four sections' headings.
func makeFeature(id, status string) string {
	return "---\nid: " + id + "\nkind: feature\nowner: core-engineer\nstatus: " + status + "\n---\n" + featureSkeleton
}

// planWithFeatures writes tickets as plan does, then the roles core-engineer and ios-engineer and each feature, by id
// with its file's text, and returns the checkout's root.
func planWithFeatures(t *testing.T, features map[string]string, tickets ...[]string) string {
	t.Helper()
	root := plan(t, tickets...)
	files := map[string]string{
		rolesDir + "/core-engineer.md": "---\nname: core-engineer\n---\n",
		rolesDir + "/ios-engineer.md":  "---\nname: ios-engineer\n---\n",
	}
	for id, src := range features {
		files[FeaturesDir+"/"+id+".md"] = src
	}
	fixture.Write(t, root, files)
	return root
}

func runJSON(t *testing.T, root string, args ...string) []map[string]any {
	t.Helper()
	var out bytes.Buffer
	if err := run(root, append(args, "-json"), today, &out); err != nil {
		t.Fatalf("%v: %v", args, err)
	}
	var rows []map[string]any
	if err := json.Unmarshal(out.Bytes(), &rows); err != nil {
		t.Fatalf("%v printed %s: %v", args, out.String(), err)
	}
	return rows
}

func runText(t *testing.T, root string, args ...string) string {
	t.Helper()
	var out bytes.Buffer
	if err := run(root, args, today, &out); err != nil {
		t.Fatalf("%v: %v", args, err)
	}
	return out.String()
}

// A plan with no feature files is a valid plan, and one with a feature at design needs none of the four sections yet.
func TestLoadTakesAPlanWithNoFeaturesOrAFeatureStillAtDesign(t *testing.T) {
	t.Parallel()
	if _, err := Load(plan(t, makeTicket("V2-01", todo, "10"))); err != nil {
		t.Errorf("Load with no features = %v", err)
	}
	root := planWithFeatures(t, map[string]string{
		"sending": "---\nid: sending\nkind: feature\nowner: core-engineer\nstatus: design\n---\n",
	}, makeTicket("V2-01", todo, "10"))
	if _, err := Load(root); err != nil {
		t.Errorf("Load with a feature at design = %v", err)
	}
	noted := strings.Replace(makeFeature("sending", featureBuilding), "## Design", "## Design (as built today)", 1)
	if _, err := Load(planWithFeatures(t, map[string]string{"sending": noted}, makeTicket("V2-01", todo, "10"))); err != nil {
		t.Errorf("Load with a heading that carries a note = %v", err)
	}
}

// Load refuses a feature file it cannot trust, naming what is wrong.
func TestLoadRefusesAFeatureItCannotTrust(t *testing.T) {
	t.Parallel()
	const head = "---\nid: sending\nkind: feature\nowner: core-engineer\n"
	for _, tc := range []struct{ name, src, want string }{
		{"an unknown key", head + "status: building\ntitle: Sending\n---\n" + featureSkeleton, `unknown key "title"`},
		{"an id that is not its file's name", strings.Replace(makeFeature("sending", featureBuilding), "id: sending", "id: search", 1), `id "search"`},
		{"an id that is a ticket's", strings.Replace(makeFeature("sending", featureBuilding), "id: sending", "id: V2-01", 1), `id "V2-01"`},
		{"a kind that is no feature's", strings.Replace(makeFeature("sending", featureBuilding), "kind: feature", "kind: ticket", 1), `kind "ticket"`},
		{"a status it lacks", head + "status: done\n---\n" + featureSkeleton, `status "done"`},
		{"an owner that is no role", strings.Replace(makeFeature("sending", featureBuilding), "core-engineer", "wizard", 1), `owner "wizard"`},
		{"no owner", "---\nid: sending\nkind: feature\nstatus: building\n---\n" + featureSkeleton, `owner ""`},
		{"a heading that only starts as a section's", head + "status: building\n---\n## Outcome\n\n## Designs\n\n## What is wrong\n\n## Slices\n", `no "## Design" heading`},
		{"a section's heading missing once built", head + "status: building\n---\n## Outcome\n\n## Design\n\n## Slices\n", `no "## What is wrong" heading`},
		{"no frontmatter", "## Outcome\n", "does not start with --- frontmatter"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			_, err := Load(planWithFeatures(t, map[string]string{"sending": tc.src}, makeTicket("V2-01", todo, "10")))
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Errorf("Load = %v, want an error with %q", err, tc.want)
			}
		})
	}
}

// A ticket's feature must be one with a file: Load, new and set each refuse an unknown one, as they refuse an unknown
// need.
func TestATicketMayOnlyNameAFeatureThatExists(t *testing.T) {
	t.Parallel()
	root := planWithFeatures(t, map[string]string{"sending": makeFeature("sending", featureBuilding)},
		makeTicket("V2-01", todo, "10", "feature", "sending"))
	if _, err := Load(root); err != nil {
		t.Fatalf("Load = %v", err)
	}
	step := func(args ...string) error { return run(root, args, today, &bytes.Buffer{}) }
	for _, refused := range [][]string{
		{"new", "-sprint", "2", "-role", "core-engineer", "-feature", "search", "Find", "it"},
		{"set", "V2-01", "feature=search"},
	} {
		if err := step(refused...); !errors.Is(err, errRefused) || !strings.Contains(err.Error(), "feature search") {
			t.Errorf("%v = %v, want it refused for naming feature search", refused, err)
		}
	}
	if err := step("new", "-sprint", "2", "-role", "core-engineer", "-feature", "sending", "Send", "it"); err != nil {
		t.Fatal(err)
	}
	src, err := os.ReadFile(filepath.Join(root, Dir, "V2-02.md"))
	if err != nil || !strings.Contains(string(src), "role: core-engineer\nfeature: sending\n") {
		t.Errorf("V2-02.md = %q, %v, want it to name feature sending", src, err)
	}
	lost := strings.NewReplacer("id: V2-02", "id: V2-03", "feature: sending", "feature: lost").Replace(string(src))
	fixture.Write(t, root, map[string]string{Dir + "/V2-03.md": lost})
	if _, err := Load(root); err == nil || !strings.Contains(err.Error(), "names feature lost") {
		t.Errorf("Load over a ticket naming an unknown feature = %v", err)
	}
}

// `new feature` writes a feature at design owned by a role, with the four sections to fill in, whether -owner comes before
// its id or after, and refuses an owner that is no role, a bad or taken id, and a missing one.
func TestNewFeatureWritesASkeletonItsOwnerFillsIn(t *testing.T) {
	t.Parallel()
	root := planWithFeatures(t, map[string]string{"search": makeFeature("search", featureDesign)}, makeTicket("V2-01", todo, "10"))
	step := func(args ...string) error { return run(root, args, today, &bytes.Buffer{}) }
	for _, refused := range [][]string{
		{"new", "feature", "sending", "-owner", "wizard"},
		{"new", "feature", "sending"},
		{"new", "feature", "Sending", "-owner", "core-engineer"},
		{"new", "feature", "search", "-owner", "core-engineer"},
		{"new", "feature", "-owner", "core-engineer"},
	} {
		if err := step(refused...); !errors.Is(err, errRefused) {
			t.Errorf("%v = %v, want it refused", refused, err)
		}
	}
	for _, ok := range [][]string{
		{"new", "feature", "sending", "-owner", "core-engineer"}, {"new", "-owner", "ios-engineer", "feature", "history-ring"},
	} {
		if err := step(ok...); err != nil {
			t.Fatalf("%v: %v", ok, err)
		}
	}
	src, err := os.ReadFile(filepath.Join(root, FeaturesDir, "history-ring.md"))
	want := "---\nid: history-ring\nkind: feature\nowner: ios-engineer\nstatus: design\n---\n" + featureSkeleton
	if err != nil || string(src) != want {
		t.Errorf("history-ring.md = %q, %v, want %q", src, err, want)
	}
	if _, err := Load(root); err != nil {
		t.Errorf("Load after new feature = %v", err)
	}
}

// A feature's status and owner are set; a feature left at design without its sections cannot be built, and no other verb
// acts on a feature.
func TestASetFeatureIsCheckedAsItsFileIs(t *testing.T) {
	t.Parallel()
	root := planWithFeatures(t, map[string]string{
		"sending": makeFeature("sending", featureDesign),
		"search":  "---\nid: search\nkind: feature\nowner: core-engineer\nstatus: design\n---\n",
	}, makeTicket("V2-01", todo, "10"))
	step := func(args ...string) error { return run(root, args, today, &bytes.Buffer{}) }
	for _, refused := range [][]string{
		{"set", "search", "status=building"}, {"set", "sending", "status=finished"}, {"set", "sending", "owner=wizard"},
		{"set", "sending", "id=other"}, {"set", "sending", "title=Sending"}, {"start", "sending"}, {"done", "sending", "abc123"},
		{"review-me", "sending", "-branch", "b"},
	} {
		if err := step(refused...); !errors.Is(err, errRefused) {
			t.Errorf("%v = %v, want it refused", refused, err)
		}
	}
	if err := step("set", "sending", "status=building", "owner=ios-engineer"); err != nil {
		t.Fatal(err)
	}
	if err := step("set", "search", "status=design", "owner=ios-engineer"); err != nil {
		t.Fatal(err)
	}
	p, err := Load(root)
	if err != nil {
		t.Fatal(err)
	}
	if f := p.features["sending"]; f.readStatus() != featureBuilding || f.readOwner() != "ios-engineer" {
		t.Errorf("sending = %v, want it building, owned by ios-engineer", f.Fields)
	}
}

// List groups the open tickets under their feature and puts those naming none after; -all keeps closed features, and a
// filter keeps the features that have a ticket it passes. The JSON carries features, with each one's tickets, ahead of the
// tickets' rows.
func TestListGroupsTicketsUnderTheirFeature(t *testing.T) {
	t.Parallel()
	root := planWithFeatures(t, map[string]string{
		"sending": makeFeature("sending", featureBuilding),
		"search":  makeFeature("search", featureDesign),
		"linking": makeFeature("linking", featureClosed),
	},
		makeTicket("V2-01", todo, "10", "feature", "sending", "role", "core-engineer"),
		makeTicket("V2-02", todo, "20"),
		makeTicket("V2-03", done, "30", "feature", "sending"),
		makeTicket("V2-04", inProgress, "40", "feature", "sending", "role", "ios-engineer"),
		makeTicket("V2-05", done, "50", "feature", "linking"),
	)
	text := runText(t, root, "list")
	heads := []string{"## linking", "## search (owner core-engineer, design)",
		"## sending (owner core-engineer, building)", "## No feature"}
	var at []int
	for _, h := range heads {
		at = append(at, strings.Index(text, h))
	}
	if at[0] != -1 || at[1] < 0 || at[2] < at[1] || at[3] < at[2] {
		t.Errorf("list's groups are out of order or wrong (indexes %v) in\n%s", at, text)
	}
	if sending := text[at[2]:at[3]]; !strings.Contains(sending, "V2-01") || !strings.Contains(sending, "V2-04") ||
		strings.Contains(sending, "V2-03") || strings.Contains(sending, "V2-02") {
		t.Errorf("sending's group is\n%s", sending)
	}
	if !strings.Contains(text[at[3]:], "V2-02") {
		t.Errorf("the ticket naming no feature is not after the groups:\n%s", text)
	}
	if all := runText(t, root, "list", "-all"); !strings.Contains(all, "## linking") || !strings.Contains(all, "V2-05") {
		t.Errorf("list -all leaves out the closed feature:\n%s", all)
	}
	filtered := runText(t, root, "list", "-role", "ios-engineer")
	if !strings.Contains(filtered, "## sending") || strings.Contains(filtered, "## search") || strings.Contains(filtered, "No feature") {
		t.Errorf("list -role ios-engineer is\n%s", filtered)
	}
	if got := runText(t, root, "list", "-feature", "sending"); strings.Contains(got, "V2-02") || !strings.Contains(got, "V2-04") {
		t.Errorf("list -feature sending is\n%s", got)
	}
	rows := runJSON(t, root, "list")
	var ids []string
	for _, r := range rows {
		ids = append(ids, r["id"].(string))
	}
	if want := []string{"search", "sending", "V2-01", "V2-02", "V2-04"}; !slices.Equal(ids, want) {
		t.Errorf("list -json = %v, want %v", ids, want)
	}
	if row := rows[1]; row["kind"] != "feature" || row["owner"] != "core-engineer" || row["status"] != "building" ||
		!slices.Equal(listStrings(row["tickets"]), []string{"V2-01", "V2-03", "V2-04"}) {
		t.Errorf("sending's row = %v", row)
	}
	if got, ok := rows[0]["tickets"].([]any); !ok || len(got) != 0 {
		t.Errorf("search's tickets = %#v, want an empty list", rows[0]["tickets"])
	}
}

func listStrings(v any) []string {
	var out []string
	for _, e := range v.([]any) {
		out = append(out, e.(string))
	}
	return out
}

// Ready lists a feature at design, which needs its owner's first session, ahead of the tickets that can start, and
// -role narrows the features to its owner; with none at design it is the table of tickets it was.
func TestReadyListsAFeatureAtDesign(t *testing.T) {
	t.Parallel()
	root := planWithFeatures(t, map[string]string{
		"search":  makeFeature("search", featureDesign),
		"sending": makeFeature("sending", featureBuilding),
	}, makeTicket("V2-01", todo, "10", "role", "core-engineer"), makeTicket("V2-02", todo, "20", "role", "ios-engineer"))
	text := runText(t, root, "ready")
	if !strings.Contains(text, "## Features to design (1)") || !strings.Contains(text, "| search | core-engineer | design | 0 open of 0 |") ||
		strings.Contains(text, "sending") || !strings.Contains(text[strings.Index(text, "## Tickets"):], "V2-02") {
		t.Errorf("ready is\n%s", text)
	}
	var ids []string
	for _, r := range runJSON(t, root, "ready") {
		ids = append(ids, r["id"].(string))
	}
	if want := []string{"search", "V2-01", "V2-02"}; !slices.Equal(ids, want) {
		t.Errorf("ready -json = %v, want %v", ids, want)
	}
	ids = nil
	for _, r := range runJSON(t, root, "ready", "-role", "ios-engineer") {
		ids = append(ids, r["id"].(string))
	}
	if want := []string{"V2-02"}; !slices.Equal(ids, want) {
		t.Errorf("ready -role ios-engineer -json = %v, want %v", ids, want)
	}
	if err := run(root, []string{"set", "search", "status=building"}, today, &bytes.Buffer{}); err != nil {
		t.Fatal(err)
	}
	if text := runText(t, root, "ready"); strings.Contains(text, "##") || !strings.Contains(text, "V2-01") {
		t.Errorf("ready with no feature at design is\n%s", text)
	}
}

// Show gives a feature's frontmatter and its tickets by status; its JSON adds the body and the ids of the tickets.
func TestShowGivesAFeatureAndItsTicketsByStatus(t *testing.T) {
	t.Parallel()
	root := planWithFeatures(t, map[string]string{"sending": makeFeature("sending", featureBuilding)},
		makeTicket("V2-01", done, "10", "feature", "sending"), makeTicket("V2-02", todo, "20", "feature", "sending"),
		makeTicket("V2-03", todo, "30"))
	text := runText(t, root, "show", "sending")
	if !strings.HasPrefix(text, "plan/features/sending.md\n---\nid: sending\nkind: feature\nowner: core-engineer\nstatus: building\n---\n") ||
		!strings.Contains(text, "## todo (1)") || strings.Index(text, "## todo (1)") > strings.Index(text, "## done (1)") ||
		strings.Contains(text, "V2-03") || strings.Contains(text, "## Outcome") {
		t.Errorf("show sending is\n%s", text)
	}
	var doc struct {
		Fields  map[string]string
		Body    string
		Tickets []string
	}
	if err := json.Unmarshal([]byte(runText(t, root, "show", "sending", "-json")), &doc); err != nil {
		t.Fatal(err)
	}
	if doc.Fields["owner"] != "core-engineer" || doc.Body != featureSkeleton || !slices.Equal(doc.Tickets, []string{"V2-01", "V2-02"}) {
		t.Errorf("show sending -json = %+v", doc)
	}
}
