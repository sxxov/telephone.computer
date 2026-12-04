package main

import (
	"errors"
	"fmt"
	"io"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"telephone.computer/tools/internal/frontmatter"
)

// FeaturesDir is the folder, under a checkout's root, that holds one file per feature, named by its id.
const FeaturesDir = "plan/features"

// rolesDir is the folder, under a checkout's root, whose files are the roles a feature's owner may be.
const rolesDir = ".claude/agents"

// featureKeys are a feature's frontmatter keys, in the order its file lists them.
var featureKeys = []string{"id", "kind", "owner", "status"}

// kindFeature is the kind of a feature file; no ticket has it.
const kindFeature = "feature"

// A feature's statuses: waiting for its owner's first session, which writes it, then being built, then closed on its
// Outcome.
const (
	featureDesign   = "design"
	featureBuilding = "building"
	featureClosed   = "closed"
)

var featureStatuses = []string{featureDesign, featureBuilding, featureClosed}

// featureSections are the headings a feature's body has once its status is past design.
var featureSections = []string{"Outcome", "Design", "What is wrong", "Slices"}

// featureSkeleton is the body of a new feature, for its owner's first session to fill in.
var featureSkeleton = "\n## " + strings.Join(featureSections, "\n\n## ") + "\n"

// featurePattern is a feature's id: lowercase words joined by hyphens, which no ticket id matches.
var featurePattern = regexp.MustCompile(`^[a-z][a-z0-9]*(-[a-z0-9]+)*$`)

// Feature is one file under FeaturesDir: its frontmatter fields by key, and the Markdown after them.
type Feature struct {
	Fields map[string]string
	Body   string
}

func (f Feature) readID() string     { return f.Fields["id"] }
func (f Feature) readOwner() string  { return f.Fields["owner"] }
func (f Feature) readStatus() string { return f.Fields["status"] }

// isClosed reports whether the feature has met its Outcome.
func (f Feature) isClosed() bool { return f.readStatus() == featureClosed }

// featureRow is a feature as -json gives it, with the ids of the tickets that name it, in the plan's order.
type featureRow struct {
	ID      string   `json:"id"`
	Kind    string   `json:"kind"`
	Owner   string   `json:"owner"`
	Status  string   `json:"status"`
	Tickets []string `json:"tickets"`
}

// loadFeatures reads every feature under p's root and checks each as checkFeature says. A plan with no feature files
// is valid.
func (p *Plan) loadFeatures() error {
	files, err := filepath.Glob(filepath.Join(p.root, FeaturesDir, "*.md"))
	if err != nil {
		return err
	}
	for _, file := range files {
		src, err := os.ReadFile(file)
		if err != nil {
			return err
		}
		name := strings.TrimSuffix(filepath.Base(file), ".md")
		f, err := parseFeature(string(src))
		if err != nil {
			return fmt.Errorf("%s: %w", file, err)
		}
		if err := p.checkFeature(f, name); err != nil {
			return fmt.Errorf("%s: %w", file, err)
		}
		p.features[f.readID()] = f
	}
	return nil
}

// parseFeature reads one feature's file as a feature, without the checks that need its name or the plan.
func parseFeature(src string) (Feature, error) {
	fields, body, ok := frontmatter.Parse(src)
	if !ok {
		return Feature{}, errors.New("does not start with --- frontmatter")
	}
	return Feature{Fields: fields, Body: body}, nil
}

// checkFeature checks a feature whose file is named name: known keys only, its id its file's name, the feature kind,
// a status, an owner that is a role, and once its status is past design, each of the four sections' headings.
func (p *Plan) checkFeature(f Feature, name string) error {
	for k := range f.Fields {
		if !slices.Contains(featureKeys, k) {
			return fmt.Errorf("unknown key %q; a feature's keys are %s", k, strings.Join(featureKeys, ", "))
		}
	}
	if f.readID() != name || !featurePattern.MatchString(f.readID()) {
		return fmt.Errorf("id %q is not its file's name %q, or not lowercase words joined by hyphens", f.readID(), name)
	}
	if f.Fields["kind"] != kindFeature {
		return fmt.Errorf("kind %q; a feature's is %q", f.Fields["kind"], kindFeature)
	}
	if !slices.Contains(featureStatuses, f.readStatus()) {
		return fmt.Errorf("status %q; a feature's are %s", f.readStatus(), strings.Join(featureStatuses, ", "))
	}
	if _, err := os.Stat(filepath.Join(p.root, rolesDir, f.readOwner()+".md")); f.readOwner() == "" || err != nil {
		return fmt.Errorf("owner %q is no role: it has no file in %s", f.readOwner(), rolesDir)
	}
	if f.readStatus() == featureDesign {
		return nil
	}
	lines := strings.Split(f.Body, "\n")
	for _, section := range featureSections {
		if !slices.ContainsFunc(lines, func(line string) bool { return isSectionHeading(line, section) }) {
			return fmt.Errorf("status %q, but no \"## %s\" heading: from design on, a feature's body has %s", f.readStatus(),
				section, strings.Join(featureSections, ", "))
		}
	}
	return nil
}

// isSectionHeading reports whether line is section's "## " heading, which an owner may follow with a note: "## Design
// (as built on main)".
func isSectionHeading(line, section string) bool {
	rest, ok := strings.CutPrefix(line, "## "+section)
	return ok && (rest == "" || strings.HasPrefix(rest, " "))
}

// checkFeatureNamed checks that the feature t names, if any, has a file.
func (p *Plan) checkFeatureNamed(t Ticket) error {
	if name := t.Fields["feature"]; name != "" {
		if _, ok := p.features[name]; !ok {
			return fmt.Errorf("%s names feature %s, which has no file in %s", t.readID(), name, filepath.Join(p.root, FeaturesDir))
		}
	}
	return nil
}

// SaveFeature checks f and writes its file, replacing the old one at once.
func (p *Plan) SaveFeature(f Feature) error {
	if err := p.checkFeature(f, f.readID()); err != nil {
		return fmt.Errorf("%w: %s: %w", errRefused, f.readID(), err)
	}
	dir := filepath.Join(p.root, FeaturesDir)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	if err := writeFile(filepath.Join(dir, f.readID()+".md"), frontmatter.Format(featureKeys, f.Fields, f.Body)); err != nil {
		return err
	}
	p.features[f.readID()] = f
	return nil
}

// listFeatures returns the features keep keeps, by id.
func (p *Plan) listFeatures(keep func(Feature) bool) []Feature {
	var list []Feature
	for _, f := range p.features {
		if keep(f) {
			list = append(list, f)
		}
	}
	slices.SortFunc(list, func(a, b Feature) int { return strings.Compare(a.readID(), b.readID()) })
	return list
}

// listFeatureTickets returns the tickets that name feature, in the plan's order.
func (p *Plan) listFeatureTickets(feature string) []Ticket {
	return p.Sort(func(t Ticket) bool { return t.Fields["feature"] == feature })
}

// createFeature adds the feature args names, at status design with the four sections to fill in, owned by owner.
func createFeature(out io.Writer, p *Plan, args []string, owner string) error {
	if len(args) != 1 {
		return fmt.Errorf("%w: new feature needs one id", errRefused)
	}
	f := Feature{Fields: map[string]string{"id": args[0], "kind": kindFeature, "owner": owner, "status": featureDesign},
		Body: featureSkeleton}
	if _, ok := p.features[f.readID()]; ok {
		return fmt.Errorf("%w: feature %s exists", errRefused, f.readID())
	}
	if err := p.SaveFeature(f); err != nil {
		return err
	}
	_, err := fmt.Fprintf(out, "%s/%s.md\n", FeaturesDir, f.readID())
	return err
}

// runFeature carries out verb, with the arguments after the feature's id, on f. A feature is shown, and has its status
// and owner set; it is not started, reviewed or closed by a commit.
func runFeature(out io.Writer, p *Plan, f Feature, verb string, args []string, asJSON bool) error {
	switch verb {
	case "show":
		return reportFeature(out, p, f, asJSON)
	case "set":
		if err := setFeature(p, f, args); err != nil {
			return err
		}
		return reportFeatures(out, p, []Feature{p.features[f.readID()]}, asJSON)
	}
	return fmt.Errorf("%w: %s is a feature, and %s acts on a ticket; set its status instead", errRefused, f.readID(), verb)
}

// setFeature sets f's fields to args' key=value pairs, checked as a feature file is.
func setFeature(p *Plan, f Feature, args []string) error {
	f.Fields = maps.Clone(f.Fields)
	for _, kv := range args {
		k, v, err := parseAssignment(kv)
		if err != nil {
			return err
		}
		if k == "id" {
			return fmt.Errorf("%w: a feature's id is its file's name, so set can't change it", errRefused)
		}
		f.Fields[k] = v
	}
	return p.SaveFeature(f)
}
