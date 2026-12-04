package main

import (
	"cmp"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"telephone.computer/tools/internal/frontmatter"
	"telephone.computer/tools/internal/tickets/id"
)

// Dir is the folder, under a checkout's root, that holds one file per ticket and owner step, named by its id.
const Dir = "plan/tickets"

// keys are a ticket's frontmatter keys, in the order its file lists them.
var keys = []string{
	"id", "title", "kind", "sprint", "role", "feature", "with", "needs", "gate", "risk", "status", "rank", "branch", "verdict",
	"needed-by", "when", "opened", "closed", "commit",
}

// The kinds of ticket: work for a role, the work that passes a gate, and a step only the owner can take.
const (
	kindTicket = "ticket"
	kindGate   = "gate"
	kindOwner  = "owner"
)

// A ticket's statuses. An owner step is open or done; any other ticket moves through the rest.
const (
	todo       = "todo"
	inProgress = "in-progress"
	reviewMe   = "review-me"
	blocked    = "blocked"
	done       = "done"
	dropped    = "dropped"
	open       = "open"
)

// statuses lists the statuses each kind may have.
var statuses = map[string][]string{
	kindTicket: {todo, inProgress, reviewMe, blocked, done, dropped},
	kindGate:   {todo, inProgress, reviewMe, blocked, done, dropped},
	kindOwner:  {open, done},
}

// riskHigh marks a change that locks later design: its dependents wait until it has passed review.
const riskHigh = "high"

// idPattern finds the ids a needs line names among other words.
var idPattern = regexp.MustCompile(id.Pattern)

// Ticket is one file under Dir: its frontmatter fields by key, and the Markdown after them.
type Ticket struct {
	Fields map[string]string
	Body   string
}

func (t Ticket) readID() string     { return t.Fields["id"] }
func (t Ticket) readStatus() string { return t.Fields["status"] }

// isClosed reports whether the ticket is finished with: done, or dropped. A need on it is met.
func (t Ticket) isClosed() bool { return t.readStatus() == done || t.readStatus() == dropped }

// readRank returns the ticket's place in the plan's order; Load has checked it is a number.
func (t Ticket) readRank() int {
	n, _ := strconv.Atoi(t.Fields["rank"])
	return n
}

// listNeeds lists the ids the ticket's needs line names, in order.
func (t Ticket) listNeeds() []string {
	var ids []string
	for _, m := range idPattern.FindAllStringSubmatch(t.Fields["needs"], -1) {
		ids = append(ids, m[1])
	}
	return ids
}

// listGates lists the gates the ticket counts towards: its gate line, split at commas.
func (t Ticket) listGates() []string {
	var gates []string
	for g := range strings.SplitSeq(t.Fields["gate"], ",") {
		if g = strings.TrimSpace(g); g != "" {
			gates = append(gates, g)
		}
	}
	return gates
}

// Plan is every ticket under a checkout's Dir, by id, and every feature under its FeaturesDir.
type Plan struct {
	root     string
	dir      string
	tickets  map[string]Ticket
	features map[string]Feature
}

// Load reads every ticket under root's Dir and every feature under its FeaturesDir, and checks each: known keys only,
// its id its file's name, a kind and a status that kind may have, a numbered rank, needs that name tickets which
// exist, and a feature that names a feature file.
func Load(root string) (*Plan, error) {
	p := &Plan{root: root, dir: filepath.Join(root, Dir), tickets: map[string]Ticket{}, features: map[string]Feature{}}
	if err := p.loadFeatures(); err != nil {
		return nil, err
	}
	files, err := filepath.Glob(filepath.Join(p.dir, "*.md"))
	if err != nil {
		return nil, err
	}
	if len(files) == 0 {
		return nil, fmt.Errorf("no tickets in %s", p.dir)
	}
	for _, file := range files {
		src, err := os.ReadFile(file)
		if err != nil {
			return nil, err
		}
		t, err := parseTicket(strings.TrimSuffix(filepath.Base(file), ".md"), string(src))
		if err != nil {
			return nil, fmt.Errorf("%s: %w", file, err)
		}
		p.tickets[t.readID()] = t
	}
	for _, t := range p.tickets {
		for _, need := range t.listNeeds() {
			if _, ok := p.tickets[need]; !ok {
				return nil, fmt.Errorf("%s needs %s, which has no file in %s", t.readID(), need, p.dir)
			}
		}
		if err := p.checkFeatureNamed(t); err != nil {
			return nil, err
		}
	}
	return p, nil
}

// parseTicket reads one ticket's file, named name, and checks it as Load says.
func parseTicket(name, src string) (Ticket, error) {
	fields, body, ok := frontmatter.Parse(src)
	if !ok {
		return Ticket{}, errors.New("does not start with --- frontmatter")
	}
	t := Ticket{Fields: fields, Body: body}
	return t, t.checkTicket(name)
}

// checkTicket is parseTicket's check of a ticket, for one whose file is named name.
func (t Ticket) checkTicket(name string) error {
	for k := range t.Fields {
		if !slices.Contains(keys, k) {
			return fmt.Errorf("unknown key %q; a ticket's keys are %s", k, strings.Join(keys, ", "))
		}
	}
	if t.readID() != name || idPattern.FindString(t.readID()) != t.readID() {
		return fmt.Errorf("id %q is not its file's name %q, or not V<sprint>-<n> or O-<n>", t.readID(), name)
	}
	kind := t.Fields["kind"]
	if _, ok := statuses[kind]; !ok || (kind == kindOwner) != strings.HasPrefix(t.readID(), "O-") {
		return fmt.Errorf("kind %q: an O- id is an owner step, any other a ticket or a gate", kind)
	}
	if !slices.Contains(statuses[kind], t.readStatus()) {
		return fmt.Errorf("status %q; a %s's are %s", t.readStatus(), kind, strings.Join(statuses[kind], ", "))
	}
	if r := t.Fields["risk"]; r != "" && r != riskHigh {
		return fmt.Errorf("risk %q; it is %q or left out", r, riskHigh)
	}
	if t.Fields["title"] == "" {
		return errors.New("has no title")
	}
	if _, err := strconv.Atoi(t.Fields["rank"]); err != nil {
		return fmt.Errorf("rank %q is not a number", t.Fields["rank"])
	}
	return nil
}

// Find returns the ticket id names.
func (p *Plan) Find(id string) (Ticket, error) {
	t, ok := p.tickets[id]
	if !ok {
		return Ticket{}, fmt.Errorf("%w: no ticket or feature %s in %s", errRefused, id, p.dir)
	}
	return t, nil
}

// Save checks t and writes its file, replacing the old one at once, so a reader never sees half a ticket.
func (p *Plan) Save(t Ticket) error {
	if err := t.checkTicket(t.readID()); err != nil {
		return fmt.Errorf("%w: %s: %w", errRefused, t.readID(), err)
	}
	for _, need := range t.listNeeds() {
		if _, ok := p.tickets[need]; !ok && need != t.readID() {
			return fmt.Errorf("%w: %s needs %s, which has no ticket", errRefused, t.readID(), need)
		}
	}
	if err := p.checkFeatureNamed(t); err != nil {
		return fmt.Errorf("%w: %w", errRefused, err)
	}
	if err := writeFile(filepath.Join(p.dir, t.readID()+".md"), frontmatter.Format(keys, t.Fields, t.Body)); err != nil {
		return err
	}
	p.tickets[t.readID()] = t
	return nil
}

// writeFile replaces file with text at once, so a reader never sees half of it.
func writeFile(file, text string) error {
	tmp, err := os.CreateTemp(filepath.Dir(file), ".write-*")
	if err != nil {
		return err
	}
	if _, err := tmp.WriteString(text); err != nil {
		return errors.Join(err, tmp.Close(), os.Remove(tmp.Name()))
	}
	if err := tmp.Close(); err != nil {
		return errors.Join(err, os.Remove(tmp.Name()))
	}
	if err := os.Rename(tmp.Name(), file); err != nil {
		return errors.Join(err, os.Remove(tmp.Name()))
	}
	return nil
}

// Sort returns the tickets keep keeps, in the plan's order: by rank, then id.
func (p *Plan) Sort(keep func(Ticket) bool) []Ticket {
	var list []Ticket
	for _, t := range p.tickets {
		if keep(t) {
			list = append(list, t)
		}
	}
	slices.SortFunc(list, func(a, b Ticket) int {
		return cmp.Or(cmp.Compare(a.readRank(), b.readRank()), strings.Compare(a.readID(), b.readID()))
	})
	return list
}

// IsReady reports whether t can start now: a ticket or gate still to do, each of whose needs is closed.
func (p *Plan) IsReady(t Ticket) bool {
	if t.Fields["kind"] == kindOwner || t.readStatus() != todo {
		return false
	}
	for _, need := range t.listNeeds() {
		if !p.tickets[need].isClosed() {
			return false
		}
	}
	return true
}

// FindNextID returns the id a new ticket in sprint takes, or a new owner step when owner is true: one past the highest
// so far.
func (p *Plan) FindNextID(sprint string, owner bool) string {
	highest := 0
	for id := range p.tickets {
		m := idPattern.FindStringSubmatch(id)
		n, _ := strconv.Atoi(cmp.Or(m[3], m[4]))
		if (owner && m[4] != "") || (!owner && m[2] == sprint) {
			highest = max(highest, n)
		}
	}
	if owner {
		return fmt.Sprintf("O-%d", highest+1)
	}
	return fmt.Sprintf("V%s-%02d", sprint, highest+1)
}

// FindLastRank returns the highest rank in the plan, so a ticket ranked after it comes last.
func (p *Plan) FindLastRank() int {
	highest := 0
	for _, t := range p.tickets {
		highest = max(highest, t.readRank())
	}
	return highest
}

func writeJSON(out io.Writer, v any) error {
	enc := json.NewEncoder(out)
	enc.SetIndent("", "  ")
	return enc.Encode(v)
}
