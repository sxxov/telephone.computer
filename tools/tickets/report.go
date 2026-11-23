package main

import (
	"cmp"
	"encoding/json"
	"fmt"
	"io"
	"slices"
	"strings"
)

// table writes list as a Markdown table, the plan's old status table's columns, or as JSON: each ticket's fields.
func table(out io.Writer, list []Ticket, asJSON bool) error {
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
	b.WriteString("\n|" + strings.Repeat(" --- |", 8+boolRank(reviews)) + "\n")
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

// drive writes the review queue, high-risk first and then in the plan's order, each ticket with its reviewer from its
// branch in the repository in root (reviewer), and what is in progress or blocked.
func drive(out io.Writer, root string, p *Plan, asJSON bool) error {
	queue := p.Sorted(func(t Ticket) bool { return t.status() == reviewMe })
	slices.SortStableFunc(queue, func(a, b Ticket) int {
		return boolRank(b.Fields["risk"] == riskHigh) - boolRank(a.Fields["risk"] == riskHigh)
	})
	queue, err := withReviewers(root, queue)
	if err != nil {
		return err
	}
	parts := []struct {
		Name    string
		Tickets []Ticket
	}{
		{"Review queue", queue},
		{"In progress", p.Sorted(func(t Ticket) bool { return t.status() == inProgress })},
		{"Blocked", p.Sorted(func(t Ticket) bool { return t.status() == blocked })},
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
		if err := table(out, part.Tickets, false); err != nil {
			return err
		}
		if _, err := fmt.Fprintln(out); err != nil {
			return err
		}
	}
	return nil
}

func boolRank(b bool) int {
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

func (c *tally) add(t Ticket) {
	switch t.status() {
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

// progress writes, for each gate and then each sprint in the plan's order, how many tickets are done and how many
// are open by status; a sprint also counts the tickets opened after its first day, the scope it gained on the way.
func progress(out io.Writer, p *Plan, asJSON bool) error {
	work := p.Sorted(func(t Ticket) bool { return t.Fields["kind"] != kindOwner })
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
		for _, g := range t.gates() {
			byName(&gates, g).add(t)
		}
		c := byName(&sprints, "Sprint "+t.Fields["sprint"])
		c.add(t)
		if o := t.Fields["opened"]; o > first[t.Fields["sprint"]] && t.status() != dropped {
			c.OpenedLater++
		}
	}
	owners := len(p.Sorted(func(t Ticket) bool { return t.Fields["kind"] == kindOwner && !t.closed() }))
	if asJSON {
		return writeJSON(out, map[string]any{"gates": gates, "sprints": sprints, "openOwnerSteps": owners})
	}
	var b strings.Builder
	write := func(head string, list []*tally, later bool) {
		b.WriteString("| " + head + " | Done | Review-me | In progress | Blocked | To do | Dropped |")
		if later {
			b.WriteString(" Opened after its first day |")
		}
		b.WriteString("\n|" + strings.Repeat(" --- |", 7+boolRank(later)) + "\n")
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

func writeJSON(out io.Writer, v any) error {
	enc := json.NewEncoder(out)
	enc.SetIndent("", "  ")
	return enc.Encode(v)
}
