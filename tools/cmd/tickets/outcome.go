package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"telephone.computer/tools/internal/git"
	"telephone.computer/tools/internal/mise"
)

// outcome is one file under outcomesDir: a behaviour a person can watch, the tickets it reaches and the probes and
// tasks that prove it. Order ranks it against the others, so a ticket several reach is carried by the first.
type outcome struct {
	Order       int               `json:"order"`
	Goal        string            `json:"goal"`
	Accept      []string          `json:"accept"`
	Constraints []string          `json:"constraints"`
	Roots       []string          `json:"roots"`
	Require     map[string]string `json:"require"`
	Reject      map[string]string `json:"reject,omitempty"`
	Tasks       []string          `json:"tasks"`
}

type outcomeBrief struct {
	outcome
	Commit   string       `json:"commit"`
	Frontier []dependency `json:"frontier"`
	Missing  []string     `json:"missing"`
}

type dependency struct {
	ID      string `json:"id"`
	Status  string `json:"status"`
	Ready   bool   `json:"ready"`
	Title   string `json:"title"`
	Feature string `json:"feature,omitempty"`
	Branch  string `json:"branch,omitempty"`
	Handoff string `json:"handoff,omitempty"`
}

// outcomesDir is the folder, under a checkout's root, that holds one JSON file per outcome, named by the outcome.
const outcomesDir = "plan/outcomes"

// namedOutcome is an outcome with the name its file gives it.
type namedOutcome struct {
	Name string
	outcome
}

// outcomeSummary is one outcome's line in the listing: the tickets its roots reach, by status, and the parked work it
// is the first in order to reach.
type outcomeSummary struct {
	Name    string       `json:"name"`
	Order   int          `json:"order"`
	Goal    string       `json:"goal"`
	Open    int          `json:"open"`
	Blocked int          `json:"blocked"`
	Ready   int          `json:"ready"`
	Parked  []dependency `json:"parked"`
}

// outcomeListing is every outcome in order, then each open ticket none of them reaches.
type outcomeListing struct {
	Outcomes  []outcomeSummary `json:"outcomes"`
	Unclaimed []dependency     `json:"unclaimed"`
}

func findHandoffPath(id string) string {
	return filepath.Join("docs/scratch/dispatch/handoff", id+".handoff.md")
}

// listClosure returns the open tickets roots reach through their needs, stopping at closed ones, in the plan's order.
func (plan *Plan) listClosure(roots []string) ([]Ticket, error) {
	visiting, visited := map[string]bool{}, map[string]bool{}
	var visit func(string) error
	visit = func(id string) error {
		if visiting[id] {
			return fmt.Errorf("%w: dependency cycle at %s", errRefused, id)
		}
		ticket, err := plan.Find(id)
		if err != nil || visited[id] || ticket.isClosed() {
			return err
		}
		visiting[id] = true
		for _, need := range ticket.listNeeds() {
			if err := visit(need); err != nil {
				return err
			}
		}
		visiting[id], visited[id] = false, true
		return nil
	}
	for _, root := range roots {
		if err := visit(root); err != nil {
			return nil, err
		}
	}
	return plan.Sort(func(ticket Ticket) bool { return visited[ticket.readID()] }), nil
}

// isParked reports whether someone has started ticket: it is in progress or in review, or keeps a branch.
func (t Ticket) isParked() bool {
	return t.readStatus() == inProgress || t.readStatus() == reviewMe || t.Fields["branch"] != ""
}

func (plan *Plan) findFrontier(roots []string) ([]dependency, error) {
	closure, err := plan.listClosure(roots)
	if err != nil {
		return nil, err
	}
	frontier := []dependency{}
	for _, ticket := range closure {
		if plan.IsReady(ticket) || ticket.readStatus() != todo || ticket.Fields["branch"] != "" {
			item, err := plan.describeDependency(ticket)
			if err != nil {
				return nil, err
			}
			frontier = append(frontier, item)
		}
	}
	return frontier, nil
}

// describeDependency returns ticket as a brief names it, with its hand-off file when the dispatcher left one.
func (plan *Plan) describeDependency(ticket Ticket) (dependency, error) {
	item := dependency{ID: ticket.readID(), Status: ticket.readStatus(), Ready: plan.IsReady(ticket), Title: ticket.Fields["title"],
		Feature: ticket.Fields["feature"], Branch: ticket.Fields["branch"]}
	handoff := filepath.Join(plan.root, findHandoffPath(item.ID))
	if _, err := os.Stat(handoff); err == nil {
		item.Handoff = handoff
	} else if !errors.Is(err, os.ErrNotExist) {
		return dependency{}, err
	}
	return item, nil
}

// loadOutcomes reads every outcome file under tree's outcomesDir, in order, refusing one that is incomplete or shares
// its order with another.
func loadOutcomes(tree string) ([]namedOutcome, error) {
	files, err := filepath.Glob(filepath.Join(tree, outcomesDir, "*.json"))
	if err != nil {
		return nil, err
	}
	var outcomes []namedOutcome
	orders := map[int]string{}
	for _, file := range files {
		data, err := os.ReadFile(file)
		if err != nil {
			return nil, err
		}
		item := namedOutcome{Name: strings.TrimSuffix(filepath.Base(file), ".json")}
		if err := json.Unmarshal(data, &item.outcome); err != nil {
			return nil, fmt.Errorf("%w: outcome %s: %w", errRefused, item.Name, err)
		}
		if item.Order < 1 || item.Goal == "" || len(item.Roots) == 0 || len(item.Accept) == 0 || len(item.Require) == 0 ||
			len(item.Tasks) == 0 {
			return nil, fmt.Errorf("%w: incomplete outcome %s", errRefused, item.Name)
		}
		if other, taken := orders[item.Order]; taken {
			return nil, fmt.Errorf("%w: outcomes %s and %s share order %d", errRefused, other, item.Name, item.Order)
		}
		orders[item.Order] = item.Name
		outcomes = append(outcomes, item)
	}
	slices.SortFunc(outcomes, func(a, b namedOutcome) int { return a.Order - b.Order })
	return outcomes, nil
}

func (brief *outcomeBrief) checkFiles(tree string, probes map[string]string, required bool) error {
	for _, file := range slices.Sorted(maps.Keys(probes)) {
		needle := probes[file]
		if !filepath.IsLocal(file) || needle == "" {
			return fmt.Errorf("%w: bad prerequisite %q", errRefused, file)
		}
		text, err := os.ReadFile(filepath.Join(tree, file))
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
		switch {
		case err != nil:
			brief.Missing = append(brief.Missing, file)
		case required && !strings.Contains(string(text), needle):
			brief.Missing = append(brief.Missing, file+": "+needle)
		case !required && strings.Contains(string(text), needle):
			brief.Missing = append(brief.Missing, file+": still contains "+needle)
		}
	}
	return nil
}

func (brief *outcomeBrief) checkProofInputs(tree string) error {
	brief.Missing = []string{}
	if err := brief.checkFiles(tree, brief.Require, true); err != nil {
		return err
	}
	if err := brief.checkFiles(tree, brief.Reject, false); err != nil {
		return err
	}
	tasks, err := mise.ListTasks(context.Background(), tree, nil)
	if err != nil {
		return err
	}
	for _, task := range brief.Tasks {
		if _, found := tasks[task]; !found {
			brief.Missing = append(brief.Missing, task)
		}
	}
	return nil
}

// reportOutcome writes the brief of the outcome args names, or with no name, the listing of every outcome.
func (plan *Plan) reportOutcome(tree string, args []string, asJSON bool, out io.Writer) error {
	outcomes, err := loadOutcomes(tree)
	if err != nil {
		return err
	}
	if len(args) == 0 {
		return plan.reportOutcomes(outcomes, asJSON, out)
	}
	names := make([]string, len(outcomes))
	for i, item := range outcomes {
		names[i] = item.Name
	}
	found := slices.Index(names, args[0])
	if len(args) != 1 || found < 0 {
		return fmt.Errorf("%w: outcome takes no name or one of %s", errRefused, strings.Join(names, ", "))
	}
	commit, err := git.ReadCleanCommit(tree)
	if err != nil {
		return err
	}
	brief := outcomeBrief{outcome: outcomes[found].outcome, Commit: commit}
	if brief.Frontier, err = plan.findFrontier(brief.Roots); err != nil {
		return err
	}
	if err := brief.checkProofInputs(tree); err != nil {
		return err
	}
	if asJSON {
		return writeJSON(out, brief)
	}
	_, err = io.WriteString(out, brief.formatBrief())
	return err
}

// reportOutcomes lists outcomes, already in order, with the tickets each reaches, then every open ticket none reaches.
func (plan *Plan) reportOutcomes(outcomes []namedOutcome, asJSON bool, out io.Writer) error {
	listing := outcomeListing{Outcomes: []outcomeSummary{}, Unclaimed: []dependency{}}
	claimed := map[string]bool{}
	for _, item := range outcomes {
		closure, err := plan.listClosure(item.Roots)
		if err != nil {
			return err
		}
		summary := outcomeSummary{Name: item.Name, Order: item.Order, Goal: item.Goal, Open: len(closure), Parked: []dependency{}}
		for _, ticket := range closure {
			if ticket.readStatus() == blocked {
				summary.Blocked++
			}
			if plan.IsReady(ticket) {
				summary.Ready++
			}
			if ticket.isParked() && !claimed[ticket.readID()] {
				parked, err := plan.describeDependency(ticket)
				if err != nil {
					return err
				}
				summary.Parked = append(summary.Parked, parked)
			}
		}
		for _, ticket := range closure {
			claimed[ticket.readID()] = true
		}
		listing.Outcomes = append(listing.Outcomes, summary)
	}
	for _, ticket := range plan.Sort(func(ticket Ticket) bool { return !ticket.isClosed() && !claimed[ticket.readID()] }) {
		unclaimed, err := plan.describeDependency(ticket)
		if err != nil {
			return err
		}
		listing.Unclaimed = append(listing.Unclaimed, unclaimed)
	}
	if asJSON {
		return writeJSON(out, listing)
	}
	_, err := io.WriteString(out, listing.formatListing())
	return err
}

func (listing outcomeListing) formatListing() string {
	var out strings.Builder
	for _, item := range listing.Outcomes {
		_, _ = fmt.Fprintf(&out, "%d %s: %s\n  open=%d blocked=%d ready=%d\n", item.Order, item.Name, item.Goal, item.Open,
			item.Blocked, item.Ready)
		for _, parked := range item.Parked {
			_, _ = fmt.Fprintf(&out, "  parked %s %s %s %s\n", parked.Status, parked.ID, parked.Branch, parked.Handoff)
		}
	}
	_, _ = fmt.Fprintf(&out, "Unclaimed: %d\n", len(listing.Unclaimed))
	for _, item := range listing.Unclaimed {
		_, _ = fmt.Fprintf(&out, "%s %s %s %s\n", item.Status, item.ID, item.Title, item.Feature)
	}
	return out.String()
}

func (brief outcomeBrief) formatBrief() string {
	var out strings.Builder
	_, _ = fmt.Fprintf(&out, "%s @ %s\nReferences: %s\n", brief.Goal, brief.Commit, strings.Join(brief.Roots, ", "))
	for _, test := range brief.Accept {
		_, _ = fmt.Fprintln(&out, "Prove:", test)
	}
	for _, rule := range brief.Constraints {
		_, _ = fmt.Fprintln(&out, "Keep:", rule)
	}
	for _, file := range slices.Sorted(maps.Keys(brief.Require)) {
		_, _ = fmt.Fprintln(&out, "Inspect:", file, brief.Require[file])
	}
	for _, task := range brief.Tasks {
		_, _ = fmt.Fprintln(&out, "Test: mise run", task)
	}
	for _, item := range brief.Frontier {
		_, _ = fmt.Fprintf(&out, "%s %s ready=%t %s %s %s %s\n", item.Status, item.ID, item.Ready, item.Title, item.Feature, item.Branch, item.Handoff)
	}
	for _, missing := range brief.Missing {
		_, _ = fmt.Fprintln(&out, "Missing:", missing)
	}
	out.WriteString("Preflight only. Resolve open prerequisites before assigning proof; never backfill.\n")
	return out.String()
}
