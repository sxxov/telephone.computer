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

type outcome struct {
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

func findHandoffPath(id string) string {
	return filepath.Join("docs/scratch/dispatch/handoff", id+".handoff.md")
}

func (plan *Plan) findFrontier(roots []string) ([]dependency, error) {
	visiting, visited, keep := map[string]bool{}, map[string]bool{}, map[string]bool{}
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
		keep[id] = plan.IsReady(ticket) || ticket.readStatus() != todo || ticket.Fields["branch"] != ""
		return nil
	}
	for _, root := range roots {
		if err := visit(root); err != nil {
			return nil, err
		}
	}
	frontier := []dependency{}
	for _, ticket := range plan.Sort(func(ticket Ticket) bool { return keep[ticket.readID()] }) {
		item := dependency{ID: ticket.readID(), Status: ticket.readStatus(), Ready: plan.IsReady(ticket), Title: ticket.Fields["title"],
			Feature: ticket.Fields["feature"], Branch: ticket.Fields["branch"]}
		handoff := filepath.Join(plan.root, findHandoffPath(item.ID))
		if _, err := os.Stat(handoff); err == nil {
			item.Handoff = handoff
		} else if !errors.Is(err, os.ErrNotExist) {
			return nil, err
		}
		frontier = append(frontier, item)
	}
	return frontier, nil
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

func (plan *Plan) reportOutcome(tree string, args []string, asJSON bool, out io.Writer) error {
	if len(args) != 1 || (args[0] != "messenger" && args[0] != "memory") {
		return fmt.Errorf("%w: outcome needs messenger or memory", errRefused)
	}
	commit, err := git.ReadCleanCommit(tree)
	if err != nil {
		return err
	}
	data, err := os.ReadFile(filepath.Join(tree, "plan/outcomes", args[0]+".json"))
	if err != nil {
		return err
	}
	brief := outcomeBrief{Commit: commit}
	if err := json.Unmarshal(data, &brief.outcome); err != nil {
		return err
	}
	if brief.Goal == "" || len(brief.Roots) == 0 || len(brief.Accept) == 0 || len(brief.Require) == 0 || len(brief.Tasks) == 0 {
		return fmt.Errorf("%w: incomplete outcome %s", errRefused, args[0])
	}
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
