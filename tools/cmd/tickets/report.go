package main

import (
	"cmp"
	"fmt"
	"io"
	"slices"
	"strings"

	"telephone.computer/tools/internal/frontmatter"
)

// reportTable writes list as a Markdown table, the plan's old status table's columns, or as JSON: each ticket's fields.
func reportTable(out io.Writer, list []Ticket, asJSON bool) error {
	if asJSON {
		rows := make([]map[string]string, 0, len(list))
		for _, t := range list {
			rows = append(rows, t.Fields)
		}
		return writeJSON(out, rows)
	}
	reviews := slices.ContainsFunc(list, func(t Ticket) bool { _, ok := t.Fields["review"]; return ok })
	var b strings.Builder
	b.WriteString("| ID | Ticket | Role | Needs | Gate | Risk | Status | Branch |")
	if reviews {
		b.WriteString(" Review |")
	}
	b.WriteString("\n|" + strings.Repeat(" --- |", 8+rankBool(reviews)) + "\n")
	for _, t := range list {
		f := t.Fields
		role, gate := f["role"], f["gate"]
		if f["kind"] == kindOwner {
			role, gate = "owner", cmp.Or(f["needed-by"], f["when"])
		}
		cells := []string{f["id"], f["title"], role, cmp.Or(f["needs"], "—"), cmp.Or(gate, "—"), f["risk"], f["status"],
			f["branch"]}
		if reviews {
			cells = append(cells, cmp.Or(f["review"], "none: a green gate"))
		}
		b.WriteString("| " + strings.Join(cells, " | ") + " |\n")
	}
	_, err := io.WriteString(out, b.String())
	return err
}

// reportDrive writes the review queue, high-risk first and then in the plan's order, each ticket with its reviewer from
// its branch in the repository in root (reviewer), and what is in progress or blocked.
func reportDrive(out io.Writer, root string, p *Plan, asJSON bool) error {
	queue := p.Sort(func(t Ticket) bool { return t.readStatus() == reviewMe })
	slices.SortStableFunc(queue, func(a, b Ticket) int {
		return rankBool(b.Fields["risk"] == riskHigh) - rankBool(a.Fields["risk"] == riskHigh)
	})
	queue, err := addReview(root, queue)
	if err != nil {
		return err
	}
	parts := []struct {
		Name    string
		Tickets []Ticket
	}{
		{"Review queue", queue},
		{"In progress", p.Sort(func(t Ticket) bool { return t.readStatus() == inProgress })},
		{"Blocked", p.Sort(func(t Ticket) bool { return t.readStatus() == blocked })},
	}
	if asJSON {
		doc := map[string][]map[string]string{}
		for _, part := range parts {
			doc[part.Name] = []map[string]string{}
			for _, t := range part.Tickets {
				doc[part.Name] = append(doc[part.Name], t.Fields)
			}
		}
		return writeJSON(out, doc)
	}
	for _, part := range parts {
		if _, err := fmt.Fprintf(out, "## %s (%d)\n\n", part.Name, len(part.Tickets)); err != nil {
			return err
		}
		if err := reportTable(out, part.Tickets, false); err != nil {
			return err
		}
		if _, err := fmt.Fprintln(out); err != nil {
			return err
		}
	}
	return nil
}

func rankBool(b bool) int {
	if b {
		return 1
	}
	return 0
}

// tally counts a group's tickets by status. Dropped tickets are counted apart, outside Total.
type tally struct {
	Group                                                     string
	Total, Done, ReviewMe, InProgress, Blocked, Todo, Dropped int
	OpenedLater                                               int `json:",omitempty"`
}

func (c *tally) addTicket(t Ticket) {
	switch t.readStatus() {
	case dropped:
		c.Dropped++
		return
	case done:
		c.Done++
	case reviewMe:
		c.ReviewMe++
	case inProgress:
		c.InProgress++
	case blocked:
		c.Blocked++
	default:
		c.Todo++
	}
	c.Total++
}

// reportProgress writes, for each gate and then each sprint in the plan's order, how many tickets are done and how many
// are open by status; a sprint also counts the tickets opened after its first day, the scope it gained on the way.
func reportProgress(out io.Writer, p *Plan, asJSON bool) error {
	work := p.Sort(func(t Ticket) bool { return t.Fields["kind"] != kindOwner })
	var gates, sprints []*tally
	byName := func(list *[]*tally, name string) *tally {
		for _, c := range *list {
			if c.Group == name {
				return c
			}
		}
		*list = append(*list, &tally{Group: name})
		return (*list)[len(*list)-1]
	}
	first := map[string]string{}
	for _, t := range work {
		if s, o := t.Fields["sprint"], t.Fields["opened"]; o != "" && (first[s] == "" || o < first[s]) {
			first[s] = o
		}
	}
	for _, t := range work {
		for _, g := range t.listGates() {
			byName(&gates, g).addTicket(t)
		}
		c := byName(&sprints, "Sprint "+t.Fields["sprint"])
		c.addTicket(t)
		if o := t.Fields["opened"]; o > first[t.Fields["sprint"]] && t.readStatus() != dropped {
			c.OpenedLater++
		}
	}
	owners := len(p.Sort(func(t Ticket) bool { return t.Fields["kind"] == kindOwner && !t.isClosed() }))
	if asJSON {
		return writeJSON(out, map[string]any{"gates": gates, "sprints": sprints, "openOwnerSteps": owners})
	}
	var b strings.Builder
	write := func(head string, list []*tally, later bool) {
		b.WriteString("| " + head + " | Done | Review-me | In progress | Blocked | To do | Dropped |")
		if later {
			b.WriteString(" Opened after its first day |")
		}
		b.WriteString("\n|" + strings.Repeat(" --- |", 7+rankBool(later)) + "\n")
		for _, c := range list {
			fmt.Fprintf(&b, "| %s | %d of %d | %d | %d | %d | %d | %d |", c.Group, c.Done, c.Total, c.ReviewMe,
				c.InProgress, c.Blocked, c.Todo, c.Dropped)
			if later {
				fmt.Fprintf(&b, " %d |", c.OpenedLater)
			}
			b.WriteString("\n")
		}
		b.WriteString("\n")
	}
	write("Gate", gates, false)
	write("Sprint", sprints, true)
	fmt.Fprintf(&b, "Open owner steps: %d (`mise run t list -owner`)\n", owners)
	_, err := io.WriteString(out, b.String())
	return err
}

// listRows are -json's rows for a listing: each feature as a featureRow, then each ticket's fields, in the order given.
func listRows(p *Plan, features []Feature, tickets []Ticket) []any {
	rows := make([]any, 0, len(features)+len(tickets))
	for _, f := range features {
		rows = append(rows, p.makeFeatureRow(f))
	}
	for _, t := range tickets {
		rows = append(rows, t.Fields)
	}
	return rows
}

// makeFeatureRow returns f as -json gives it.
func (p *Plan) makeFeatureRow(f Feature) featureRow {
	row := featureRow{ID: f.readID(), Kind: kindFeature, Owner: f.readOwner(), Status: f.readStatus(), Tickets: []string{}}
	for _, t := range p.listFeatureTickets(f.readID()) {
		row.Tickets = append(row.Tickets, t.readID())
	}
	return row
}

// reportFeatures writes features as a Markdown table, or as JSON rows.
func reportFeatures(out io.Writer, p *Plan, features []Feature, asJSON bool) error {
	if asJSON {
		return writeJSON(out, listRows(p, features, nil))
	}
	var b strings.Builder
	b.WriteString("| ID | Owner | Status | Tickets |\n| --- | --- | --- | --- |\n")
	for _, f := range features {
		all := p.listFeatureTickets(f.readID())
		finished := len(slices.DeleteFunc(slices.Clone(all), func(t Ticket) bool { return !t.isClosed() }))
		fmt.Fprintf(&b, "| %s | %s | %s | %d open of %d |\n", f.readID(), f.readOwner(), f.readStatus(), len(all)-finished,
			len(all))
	}
	_, err := io.WriteString(out, b.String())
	return err
}

// reportGrouped writes a listing: features first in the JSON, and in the table each of features with the tickets under
// it, then the tickets that name none. A plan that lists no feature is the plain table of its tickets.
func reportGrouped(out io.Writer, p *Plan, features []Feature, tickets []Ticket, asJSON bool) error {
	if asJSON {
		return writeJSON(out, listRows(p, features, tickets))
	}
	if len(features) == 0 {
		return reportTable(out, tickets, false)
	}
	section := func(head string, list []Ticket) error {
		if _, err := fmt.Fprintf(out, "## %s\n\n", head); err != nil {
			return err
		}
		if len(list) == 0 {
			_, err := fmt.Fprintf(out, "No tickets listed.\n\n")
			return err
		}
		if err := reportTable(out, list, false); err != nil {
			return err
		}
		_, err := fmt.Fprintln(out)
		return err
	}
	for _, f := range features {
		head := fmt.Sprintf("%s (owner %s, %s)", f.readID(), f.readOwner(), f.readStatus())
		own := slices.DeleteFunc(slices.Clone(tickets), func(t Ticket) bool { return t.Fields["feature"] != f.readID() })
		if err := section(head, own); err != nil {
			return err
		}
	}
	if rest := slices.DeleteFunc(slices.Clone(tickets), func(t Ticket) bool { return t.Fields["feature"] != "" }); len(rest) > 0 {
		return section("No feature", rest)
	}
	return nil
}

// reportReady writes what can start: the features waiting for their owner's first session, then the tickets. With no
// feature to design it is the plain table of tickets.
func reportReady(out io.Writer, p *Plan, features []Feature, tickets []Ticket, asJSON bool) error {
	if asJSON {
		return writeJSON(out, listRows(p, features, tickets))
	}
	if len(features) == 0 {
		return reportTable(out, tickets, false)
	}
	if _, err := fmt.Fprintf(out, "## Features to design (%d)\n\n", len(features)); err != nil {
		return err
	}
	if err := reportFeatures(out, p, features, false); err != nil {
		return err
	}
	if _, err := fmt.Fprintf(out, "\n## Tickets (%d)\n\n", len(tickets)); err != nil {
		return err
	}
	return reportTable(out, tickets, false)
}

// reportFeature writes one feature: its file's name and frontmatter, then its tickets under a heading for each status
// they have; the JSON is the feature's fields, its body and the ids of its tickets.
func reportFeature(out io.Writer, p *Plan, f Feature, asJSON bool) error {
	tickets := p.listFeatureTickets(f.readID())
	if asJSON {
		return writeJSON(out, map[string]any{"fields": f.Fields, "body": f.Body, "tickets": p.makeFeatureRow(f).Tickets})
	}
	if _, err := fmt.Fprintf(out, "%s/%s.md\n%s", FeaturesDir, f.readID(), frontmatter.Format(featureKeys, f.Fields, "")); err != nil {
		return err
	}
	for _, status := range statuses[kindTicket] {
		list := slices.DeleteFunc(slices.Clone(tickets), func(t Ticket) bool { return t.readStatus() != status })
		if len(list) == 0 {
			continue
		}
		if _, err := fmt.Fprintf(out, "\n## %s (%d)\n\n", status, len(list)); err != nil {
			return err
		}
		if err := reportTable(out, list, false); err != nil {
			return err
		}
	}
	return nil
}
